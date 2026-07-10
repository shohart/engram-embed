// Per-event-action reverse handlers. Each handler accepts a snapshot of
// the original event (with before/after payloads) and the inquiry context,
// then issues the minimum set of writes needed to put the graph back into
// the pre-event state. Every handler returns the {nodesAffected,
// edgesAffected} so the caller can build the audit `after` payload.
//
// We deliberately keep these handlers self-contained rather than re-using
// the original mutation routes. The forward routes do work that doesn't
// apply on revert (LLM calls, new id generation, etc.); reusing them
// would be misleading. The handlers below operate purely on the rows
// already in the database.

import { and, eq, inArray, gt, sql } from 'drizzle-orm'
import { getDb, graphNodes, graphEdges, graphEvents } from '@/lib/db'

export type RevertableAction =
  | 'claim_corrected'
  | 'truth_merged'
  | 'truth_split'
  | 'edge_rerouted'
  | 'edge_removed'
  | 'node_status_changed'
  | 'answer_regenerated'

export const REVERTABLE_ACTIONS: ReadonlySet<string> = new Set<string>([
  'claim_corrected',
  'truth_merged',
  'truth_split',
  'edge_rerouted',
  'edge_removed',
  'node_status_changed',
  'answer_regenerated',
])

// Actions we deliberately cannot revert. The reason for each:
// - node_created / edge_created: there's no "uncreate" — removal is its
//   own mutation (status='removed') with its own event you can revert.
// - layout_changed: cosmetic; revert is "redrag", not a server action.
// - version_reverted: reverting a revert is itself a new forward mutation,
//   not a backward step. We refuse to chain to avoid infinite loops.
// - source_resynced: we don't persist the previous source snapshot, so we
//   have nothing to restore to.
// - node_updated / edge_updated / edge_type_changed / edge_restored / truth_disputed /
//   truth_approved: not in this phase's scope. We can add them when the
//   product teams ask for it.
export const NON_REVERTABLE_ACTIONS: ReadonlySet<string> = new Set<string>([
  'node_created',
  'edge_created',
  'layout_changed',
  'version_reverted',
  'source_resynced',
])

export function isRevertable(action: string): boolean {
  return REVERTABLE_ACTIONS.has(action)
}

// "Newer mutation present" check. We look for ANY mutating event of a
// REVERTABLE_ACTIONS type that landed AFTER this one and touches the
// same node or edge (or, for the multi-target actions, any of the
// related ids). Caller surfaces these as `conflictingEvents` in 409.
export async function findBlockingEvents(
  inquiryId: string,
  event: {
    id: string
    action: string
    nodeId: string | null
    edgeId: string | null
    version: number
    after: any
    before: any
  },
): Promise<Array<{ id: string; action: string; version: number; createdAt: string | null }>> {
  const db = getDb()
  const relatedNodeIds = collectRelatedNodeIds(event)
  const relatedEdgeIds = collectRelatedEdgeIds(event)

  if (relatedNodeIds.length === 0 && relatedEdgeIds.length === 0) return []

  // Pull every newer mutating event in this inquiry, then filter to those
  // that touch any of our related ids. Doing the filter in JS keeps the
  // query simple — the event tables are small per-inquiry and this is an
  // admin path.
  const candidates = await db
    .select({
      id: graphEvents.id,
      action: graphEvents.action,
      version: graphEvents.version,
      nodeId: graphEvents.nodeId,
      edgeId: graphEvents.edgeId,
      after: graphEvents.after,
      before: graphEvents.before,
      createdAt: graphEvents.createdAt,
    })
    .from(graphEvents)
    .where(
      and(
        eq(graphEvents.inquiryId, inquiryId),
        gt(graphEvents.version, event.version),
      ),
    )

  const blocking: Array<{ id: string; action: string; version: number; createdAt: string | null }> = []
  for (const c of candidates) {
    // version_reverted events that already reverted THIS exact event are
    // not blockers — they're the record of a prior revert which we'd
    // duplicate, but they don't represent a fresh mutation on the target.
    // Still, treat them as blockers to be safe; reverting twice is
    // semantically a no-op and most callers should hit "no event to
    // revert" first. We err on the side of refusing.
    if (!REVERTABLE_ACTIONS.has(c.action) && c.action !== 'version_reverted') continue
    const cNodes = collectRelatedNodeIds(c)
    const cEdges = collectRelatedEdgeIds(c)
    const touchesNode = cNodes.some((n) => relatedNodeIds.includes(n))
    const touchesEdge = cEdges.some((e) => relatedEdgeIds.includes(e))
    if (touchesNode || touchesEdge) {
      blocking.push({
        id: c.id,
        action: c.action,
        version: c.version,
        createdAt:
          c.createdAt instanceof Date
            ? c.createdAt.toISOString()
            : typeof c.createdAt === 'string'
              ? c.createdAt
              : null,
      })
    }
  }
  return blocking
}

// Collect every node id referenced by an event — both the top-level nodeId
// column AND ids buried in before/after payloads (originals on merge,
// childIds on split, etc.). The blocking check uses this to spot newer
// events that touch any of the same targets.
export function collectRelatedNodeIds(event: {
  nodeId: string | null
  before: unknown
  after: unknown
}): string[] {
  const ids = new Set<string>()
  if (event.nodeId) ids.add(event.nodeId)
  const b = (event.before ?? {}) as Record<string, unknown>
  const a = (event.after ?? {}) as Record<string, unknown>
  // claim_corrected before: { id: original }, after: { id: corrected, correctedFromNodeId }
  if (typeof b.id === 'string') ids.add(b.id)
  if (typeof a.id === 'string') ids.add(a.id)
  if (typeof a.correctedFromNodeId === 'string') ids.add(a.correctedFromNodeId)
  // truth_merged before: { originals: [{id}, {id}] }, after: { mergedId }
  if (Array.isArray(b.originals)) {
    for (const o of b.originals as Array<Record<string, unknown>>) {
      if (o && typeof o.id === 'string') ids.add(o.id)
    }
  }
  if (typeof a.mergedId === 'string') ids.add(a.mergedId)
  // truth_split before: { original: {id} }, after: { childIds: [...] }
  const original = b.original as Record<string, unknown> | undefined
  if (original && typeof original.id === 'string') ids.add(original.id)
  if (Array.isArray(a.childIds)) {
    for (const id of a.childIds) if (typeof id === 'string') ids.add(id)
  }
  return Array.from(ids)
}

export function collectRelatedEdgeIds(event: {
  edgeId: string | null
  before: unknown
  after: unknown
}): string[] {
  const ids = new Set<string>()
  if (event.edgeId) ids.add(event.edgeId)
  const b = (event.before ?? {}) as Record<string, unknown>
  const a = (event.after ?? {}) as Record<string, unknown>
  if (typeof b.id === 'string' && !b.originals && !b.original) ids.add(b.id)
  if (typeof a.id === 'string' && !a.mergedId) ids.add(a.id)
  if (Array.isArray(a.migratedEdgeIds)) {
    for (const id of a.migratedEdgeIds) if (typeof id === 'string') ids.add(id)
  }
  return Array.from(ids)
}

// Impact preview (no writes). Returns the size of what a revert would
// touch so the UI can warn before the user clicks the button. Counts are
// best-effort: nodes/edges come from the event payload (matches the
// reverse handler's domain), downstream events is the count of strictly
// newer events on this inquiry.
export async function planRevertImpact(
  inquiryId: string,
  event: { action: string; nodeId: string | null; edgeId: string | null; before: any; after: any; version: number },
): Promise<{ nodesAffected: number; edgesAffected: number; downstreamEvents: number }> {
  const db = getDb()
  const nodeIds = collectRelatedNodeIds(event)
  const edgeIds = collectRelatedEdgeIds(event)
  const newerRows = await db
    .select({ id: graphEvents.id })
    .from(graphEvents)
    .where(
      and(
        eq(graphEvents.inquiryId, inquiryId),
        gt(graphEvents.version, event.version),
      ),
    )
  return {
    nodesAffected: nodeIds.length,
    edgesAffected: edgeIds.length,
    downstreamEvents: newerRows.length,
  }
}

// ── Revert handlers ──────────────────────────────────────────────────────
//
// Each returns the "after" payload to record on the new version_reverted
// event so audit consumers can see exactly which rows were touched.

export interface RevertContext {
  inquiryId: string
}

export async function revertClaimCorrected(
  ctx: RevertContext,
  event: { before: any; after: any },
): Promise<{ restored: any; superseded: any }> {
  const db = getDb()
  const originalId: string | undefined = event.before?.id
  const correctedId: string | undefined = event.after?.id
  if (!originalId || !correctedId) {
    throw new Error('claim_corrected event missing original or corrected node id')
  }
  // Demote the corrected node, reactivate the original.
  await db
    .update(graphNodes)
    .set({ status: 'superseded', supersededByNodeId: null, updatedAt: new Date() })
    .where(eq(graphNodes.id, correctedId))
  await db
    .update(graphNodes)
    .set({ status: 'active', supersededByNodeId: null, updatedAt: new Date() })
    .where(eq(graphNodes.id, originalId))
  return { restored: { id: originalId, status: 'active' }, superseded: { id: correctedId, status: 'superseded' } }
}

export async function revertTruthMerged(
  ctx: RevertContext,
  event: { before: any; after: any },
): Promise<{ restored: any[]; superseded: any; edgesRestored: string[]; edgesSuperseded: string[] }> {
  const db = getDb()
  const originals: Array<{ id: string }> = event.before?.originals ?? []
  const mergedId: string | undefined = event.after?.mergedId
  const migratedEdgeIds: string[] = Array.isArray(event.after?.migratedEdgeIds)
    ? event.after.migratedEdgeIds
    : []
  if (!mergedId || originals.length === 0) {
    throw new Error('truth_merged event missing mergedId or originals')
  }
  const originalIds = originals.map((o) => o.id)
  // Reactivate originals, supersede the merged node.
  await db
    .update(graphNodes)
    .set({ status: 'active', supersededByNodeId: null, updatedAt: new Date() })
    .where(inArray(graphNodes.id, originalIds))
  await db
    .update(graphNodes)
    .set({ status: 'superseded', supersededByNodeId: null, updatedAt: new Date() })
    .where(eq(graphNodes.id, mergedId))
  // Restore edges that were superseded BECAUSE OF the merge (their metadata
  // carries merged_to_edge). Mark the duplicated migrated edges as superseded.
  const edgesRestored: string[] = []
  if (originalIds.length > 0) {
    const candidates = await db
      .select()
      .from(graphEdges)
      .where(eq(graphEdges.inquiryId, ctx.inquiryId))
    // First pass: identify edges to restore. Second pass: one bulk UPDATE
    // instead of N per-row updates (was an N+1 against graphEdges).
    for (const e of candidates) {
      const meta = (e.metadata ?? {}) as Record<string, unknown>
      if (e.status === 'superseded' && migratedEdgeIds.includes(meta.merged_to_edge as string)) {
        edgesRestored.push(e.id)
      }
    }
    if (edgesRestored.length > 0) {
      await db
        .update(graphEdges)
        .set({ status: 'active', updatedAt: new Date() })
        .where(inArray(graphEdges.id, edgesRestored))
    }
  }
  if (migratedEdgeIds.length > 0) {
    await db
      .update(graphEdges)
      .set({ status: 'superseded', updatedAt: new Date() })
      .where(inArray(graphEdges.id, migratedEdgeIds))
  }
  return {
    restored: originalIds.map((id) => ({ id, status: 'active' })),
    superseded: { id: mergedId, status: 'superseded' },
    edgesRestored,
    edgesSuperseded: migratedEdgeIds,
  }
}

export async function revertTruthSplit(
  ctx: RevertContext,
  event: { before: any; after: any },
): Promise<{ restored: any; superseded: any[]; edgesRestored: string[]; edgesSuperseded: string[] }> {
  const db = getDb()
  const originalId: string | undefined = event.before?.original?.id
  const childIds: string[] = Array.isArray(event.after?.childIds) ? event.after.childIds : []
  const migratedEdgeIds: string[] = Array.isArray(event.after?.migratedEdgeIds)
    ? event.after.migratedEdgeIds
    : []
  if (!originalId || childIds.length === 0) {
    throw new Error('truth_split event missing original or childIds')
  }
  await db
    .update(graphNodes)
    .set({ status: 'superseded', updatedAt: new Date() })
    .where(inArray(graphNodes.id, childIds))
  await db
    .update(graphNodes)
    .set({ status: 'active', updatedAt: new Date() })
    .where(eq(graphNodes.id, originalId))
  // Restore the parent edges. They were marked superseded with
  // metadata.split_to_edges pointing at the duplicated child edges. We
  // pick out edges that have any of `migratedEdgeIds` in their split_to_edges.
  const edgesRestored: string[] = []
  const allEdges = await db
    .select()
    .from(graphEdges)
    .where(eq(graphEdges.inquiryId, ctx.inquiryId))
  // First pass: identify edges to restore. Second pass: one bulk UPDATE
  // instead of N per-row updates (was an N+1 against graphEdges).
  for (const e of allEdges) {
    const meta = (e.metadata ?? {}) as Record<string, unknown>
    const splitTo = Array.isArray(meta.split_to_edges) ? (meta.split_to_edges as string[]) : []
    if (e.status === 'superseded' && splitTo.some((id) => migratedEdgeIds.includes(id))) {
      edgesRestored.push(e.id)
    }
  }
  if (edgesRestored.length > 0) {
    await db
      .update(graphEdges)
      .set({ status: 'active', updatedAt: new Date() })
      .where(inArray(graphEdges.id, edgesRestored))
  }
  if (migratedEdgeIds.length > 0) {
    await db
      .update(graphEdges)
      .set({ status: 'superseded', updatedAt: new Date() })
      .where(inArray(graphEdges.id, migratedEdgeIds))
  }
  return {
    restored: { id: originalId, status: 'active' },
    superseded: childIds.map((id) => ({ id, status: 'superseded' })),
    edgesRestored,
    edgesSuperseded: migratedEdgeIds,
  }
}

export async function revertEdgeRerouted(
  ctx: RevertContext,
  event: { before: any; after: any },
): Promise<{ restored: any; removed: any }> {
  const db = getDb()
  const originalEdgeId: string | undefined = event.before?.id
  const newEdgeId: string | undefined = event.after?.id
  if (!originalEdgeId || !newEdgeId) {
    throw new Error('edge_rerouted event missing original or new edge id')
  }
  // Pull current new-edge metadata so we can stamp it with reverted_at.
  const [newEdge] = await db
    .select()
    .from(graphEdges)
    .where(eq(graphEdges.id, newEdgeId))
    .limit(1)
  const newMeta = ((newEdge?.metadata ?? {}) as Record<string, unknown>)
  await db
    .update(graphEdges)
    .set({
      status: 'removed',
      metadata: { ...newMeta, reverted_at: new Date().toISOString() },
      updatedAt: new Date(),
    })
    .where(eq(graphEdges.id, newEdgeId))
  await db
    .update(graphEdges)
    .set({ status: 'active', updatedAt: new Date() })
    .where(eq(graphEdges.id, originalEdgeId))
  return { restored: { id: originalEdgeId, status: 'active' }, removed: { id: newEdgeId, status: 'removed' } }
}

export async function revertEdgeRemoved(
  ctx: RevertContext,
  event: { edgeId: string | null; before: any },
): Promise<{ restored: any }> {
  const db = getDb()
  const edgeId = event.edgeId
  if (!edgeId) throw new Error('edge_removed event missing edgeId')
  const prevStatus = (event.before?.status as string | undefined) ?? 'active'
  await db
    .update(graphEdges)
    .set({ status: prevStatus, updatedAt: new Date() })
    .where(eq(graphEdges.id, edgeId))
  return { restored: { id: edgeId, status: prevStatus } }
}

export async function revertNodeStatusChanged(
  ctx: RevertContext,
  event: { nodeId: string | null; before: any },
): Promise<{ restored: any }> {
  const db = getDb()
  const nodeId = event.nodeId
  if (!nodeId) throw new Error('node_status_changed event missing nodeId')
  const prevStatus = event.before?.status
  if (typeof prevStatus !== 'string') {
    throw new Error('node_status_changed event before.status is missing')
  }
  await db
    .update(graphNodes)
    .set({ status: prevStatus, updatedAt: new Date() })
    .where(eq(graphNodes.id, nodeId))
  return { restored: { id: nodeId, status: prevStatus } }
}

export async function revertAnswerRegenerated(
  ctx: RevertContext,
  event: { nodeId: string | null; before: any },
): Promise<{ restored: any }> {
  const db = getDb()
  const nodeId = event.nodeId
  if (!nodeId) throw new Error('answer_regenerated event missing nodeId')
  const prevBody = (event.before?.body as string | null | undefined) ?? null
  await db
    .update(graphNodes)
    .set({ body: prevBody, updatedAt: new Date() })
    .where(eq(graphNodes.id, nodeId))
  return { restored: { id: nodeId, body: prevBody } }
}

// Dispatch table. Returns the audit `after` payload (best-effort summary
// of what changed) so the caller can attach it to the new version_reverted
// event row.
export async function dispatchRevert(
  ctx: RevertContext,
  event: {
    id: string
    action: string
    nodeId: string | null
    edgeId: string | null
    before: any
    after: any
  },
): Promise<Record<string, unknown>> {
  switch (event.action) {
    case 'claim_corrected':
      return await revertClaimCorrected(ctx, event) as any
    case 'truth_merged':
      return await revertTruthMerged(ctx, event) as any
    case 'truth_split':
      return await revertTruthSplit(ctx, event) as any
    case 'edge_rerouted':
      return await revertEdgeRerouted(ctx, event) as any
    case 'edge_removed':
      return await revertEdgeRemoved(ctx, event) as any
    case 'node_status_changed':
      return await revertNodeStatusChanged(ctx, event) as any
    case 'answer_regenerated':
      return await revertAnswerRegenerated(ctx, event) as any
    default:
      throw new Error(`No revert handler for action '${event.action}'`)
  }
}

// Pull the row representing the target (node or edge) of an event. Used
// by the diff endpoint to show the current state next to the recorded
// before/after. Returns null if neither id matched.
export async function loadEventTarget(event: {
  nodeId: string | null
  edgeId: string | null
}): Promise<
  | { kind: 'node'; id: string; row: any }
  | { kind: 'edge'; id: string; row: any }
  | null
> {
  const db = getDb()
  if (event.nodeId) {
    const [row] = await db
      .select()
      .from(graphNodes)
      .where(eq(graphNodes.id, event.nodeId))
      .limit(1)
    if (row) return { kind: 'node', id: event.nodeId, row }
  }
  if (event.edgeId) {
    const [row] = await db
      .select()
      .from(graphEdges)
      .where(eq(graphEdges.id, event.edgeId))
      .limit(1)
    if (row) return { kind: 'edge', id: event.edgeId, row }
  }
  return null
}

// Build the per-key diff array consumers will render. Same shape the
// inquiry-detail history table currently computes inline, but moved
// server-side so it's consistent across UI surfaces.
export function buildDiffRows(
  before: Record<string, unknown> | null,
  after: Record<string, unknown> | null,
): Array<{ key: string; before: unknown; after: unknown }> {
  const keys = new Set<string>([
    ...Object.keys(before ?? {}),
    ...Object.keys(after ?? {}),
  ])
  const rows: Array<{ key: string; before: unknown; after: unknown }> = []
  for (const k of keys) {
    const b = (before ?? {})[k]
    const a = (after ?? {})[k]
    if (JSON.stringify(b) === JSON.stringify(a)) continue
    rows.push({ key: k, before: b, after: a })
  }
  return rows
}

export async function nextEventVersion(inquiryId: string): Promise<number> {
  const db = getDb()
  const rows = await db
    .select({ max: sql<number>`COALESCE(MAX(${graphEvents.version}), 0)` })
    .from(graphEvents)
    .where(eq(graphEvents.inquiryId, inquiryId))
  return ((rows[0]?.max as number | undefined) ?? 0) + 1
}
