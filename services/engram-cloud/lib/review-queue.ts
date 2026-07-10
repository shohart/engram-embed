// Review queue derivation. Given a set of workspace ids the user can reach,
// produce a flat list of "flagged" items across all their inquiries.
//
// A row in the queue is one of these:
//   1. disputed_claim     — graph_nodes type=truth, status=disputed
//   2. disputed_edge      — graph_edges status=disputed
//   3. needs_review_edge  — graph_edges status=needs_review
//   4. stale_answer       — answer node whose updated_at predates a later
//                           semantic mutation event (same logic as the
//                           inquiry list/detail pages, extracted here).
//   5. contradicted_claim — graph_edges type=contradicts, status<>removed.
//                           Each contradiction surfaces one row keyed off
//                           the edge (both endpoints are implied).
//
// The function is exported separately from the page so the test can call
// it directly and so future surfaces (slackbot, MCP) can reuse the same
// derivation without round-tripping the DB twice.

import { and, desc, inArray, sql } from 'drizzle-orm'
import {
  accounts,
  graphEdges,
  graphEvents,
  graphNodes,
  inquiries,
  workspaces,
  type getDb,
} from './db'

// Semantic mutation actions for staleness. Layout-only events don't count.
// This is the same set the inquiry list and detail pages use; extracted
// here so all three surfaces stay in lockstep.
export const SEMANTIC_ACTIONS = new Set<string>([
  'edge_created',
  'edge_removed',
  'edge_restored',
  'edge_type_changed',
  'edge_updated',
  'truth_disputed',
  'truth_approved',
  'truth_merged',
  'truth_split',
  'claim_corrected',
  'node_status_changed',
  'node_updated',
])

export type FlagType =
  | 'disputed_claim'
  | 'disputed_edge'
  | 'needs_review_edge'
  | 'stale_answer'
  | 'contradicted_claim'

export interface ReviewQueueItem {
  // Composite key — flag type + the affected entity id is what makes a row
  // unique across the table. We don't generate UUIDs here; the React key
  // is built client-side from these fields.
  flagType: FlagType
  inquiryId: string
  inquiryText: string
  workspaceId: string
  workspaceName: string
  affectedNodeId: string | null
  affectedEdgeId: string | null
  affectedLabel: string
  triggeredAt: string // ISO
  lastActorEmail: string | null
}

/**
 * Pure-function variant for tests. Takes raw rows already fetched by the
 * caller (or by a test fixture) and produces the flagged-item list.
 *
 * Inputs are intentionally permissive shapes so the test can hand in
 * lightweight POJOs without reconstructing drizzle row types.
 */
export interface DeriveInputs {
  inquiries: Array<{
    id: string
    text: string
    workspaceId: string
    answerNodeId: string | null
  }>
  workspaces: Array<{ id: string; name: string }>
  nodes: Array<{
    id: string
    inquiryId: string
    type: string
    label: string
    status: string
    updatedAt: Date | null
  }>
  edges: Array<{
    id: string
    inquiryId: string
    sourceNodeId: string
    targetNodeId: string
    type: string
    status: string
    updatedAt: Date | null
  }>
  events: Array<{
    inquiryId: string
    action: string
    nodeId: string | null
    edgeId: string | null
    createdAt: Date | null
    actorEmail: string | null
  }>
}

export function deriveReviewItems(input: DeriveInputs): ReviewQueueItem[] {
  const wsName = new Map(input.workspaces.map((w) => [w.id, w.name]))
  const inquiryById = new Map(input.inquiries.map((i) => [i.id, i]))
  const nodeById = new Map(input.nodes.map((n) => [n.id, n]))

  function latestActorForNode(nodeId: string): {
    at: Date | null
    email: string | null
  } {
    let best: { at: Date | null; email: string | null } = {
      at: null,
      email: null,
    }
    for (const e of input.events) {
      if (e.nodeId !== nodeId) continue
      const t = e.createdAt?.getTime() ?? 0
      const bt = best.at?.getTime() ?? 0
      if (t >= bt) best = { at: e.createdAt, email: e.actorEmail }
    }
    return best
  }
  function latestActorForEdge(edgeId: string): {
    at: Date | null
    email: string | null
  } {
    let best: { at: Date | null; email: string | null } = {
      at: null,
      email: null,
    }
    for (const e of input.events) {
      if (e.edgeId !== edgeId) continue
      const t = e.createdAt?.getTime() ?? 0
      const bt = best.at?.getTime() ?? 0
      if (t >= bt) best = { at: e.createdAt, email: e.actorEmail }
    }
    return best
  }

  const out: ReviewQueueItem[] = []

  // 1 — disputed truth claims
  for (const n of input.nodes) {
    if (n.type !== 'truth' || n.status !== 'disputed') continue
    const inquiry = inquiryById.get(n.inquiryId)
    if (!inquiry) continue
    const actor = latestActorForNode(n.id)
    out.push({
      flagType: 'disputed_claim',
      inquiryId: inquiry.id,
      inquiryText: inquiry.text,
      workspaceId: inquiry.workspaceId,
      workspaceName: wsName.get(inquiry.workspaceId) ?? '—',
      affectedNodeId: n.id,
      affectedEdgeId: null,
      affectedLabel: n.label,
      triggeredAt: (actor.at ?? n.updatedAt ?? new Date(0)).toISOString(),
      lastActorEmail: actor.email,
    })
  }

  // 2 + 3 — disputed and needs_review edges
  for (const e of input.edges) {
    const matchType: FlagType | null =
      e.status === 'disputed'
        ? 'disputed_edge'
        : e.status === 'needs_review'
        ? 'needs_review_edge'
        : null
    if (!matchType) continue
    const inquiry = inquiryById.get(e.inquiryId)
    if (!inquiry) continue
    const src = nodeById.get(e.sourceNodeId)
    const tgt = nodeById.get(e.targetNodeId)
    const actor = latestActorForEdge(e.id)
    out.push({
      flagType: matchType,
      inquiryId: inquiry.id,
      inquiryText: inquiry.text,
      workspaceId: inquiry.workspaceId,
      workspaceName: wsName.get(inquiry.workspaceId) ?? '—',
      affectedNodeId: null,
      affectedEdgeId: e.id,
      affectedLabel: `${src?.label ?? '?'} —[${e.type}]→ ${tgt?.label ?? '?'}`,
      triggeredAt: (actor.at ?? e.updatedAt ?? new Date(0)).toISOString(),
      lastActorEmail: actor.email,
    })
  }

  // 5 — contradiction edges (type=contradicts, status<>removed)
  for (const e of input.edges) {
    if (e.type !== 'contradicts' || e.status === 'removed') continue
    const inquiry = inquiryById.get(e.inquiryId)
    if (!inquiry) continue
    const src = nodeById.get(e.sourceNodeId)
    const tgt = nodeById.get(e.targetNodeId)
    const actor = latestActorForEdge(e.id)
    out.push({
      flagType: 'contradicted_claim',
      inquiryId: inquiry.id,
      inquiryText: inquiry.text,
      workspaceId: inquiry.workspaceId,
      workspaceName: wsName.get(inquiry.workspaceId) ?? '—',
      affectedNodeId: null,
      affectedEdgeId: e.id,
      affectedLabel: `${src?.label ?? '?'} ⇄ ${tgt?.label ?? '?'}`,
      triggeredAt: (actor.at ?? e.updatedAt ?? new Date(0)).toISOString(),
      lastActorEmail: actor.email,
    })
  }

  // 4 — stale answers. Same rule as the detail page: an answer is stale if
  // any SEMANTIC_ACTIONS event occurred after max(answer.updatedAt,
  // latest answer_regenerated event).
  for (const inquiry of input.inquiries) {
    const answerNode = input.nodes.find(
      (n) => n.inquiryId === inquiry.id && n.type === 'answer',
    )
    if (!answerNode) continue
    const inquiryEvents = input.events.filter(
      (e) => e.inquiryId === inquiry.id,
    )
    const latestRegenAt = inquiryEvents
      .filter((e) => e.action === 'answer_regenerated')
      .reduce((m, e) => Math.max(m, e.createdAt?.getTime() ?? 0), 0)
    const baseline = Math.max(
      answerNode.updatedAt?.getTime() ?? 0,
      latestRegenAt,
    )
    const triggeringEvent = inquiryEvents
      .filter(
        (e) =>
          SEMANTIC_ACTIONS.has(e.action) &&
          (e.createdAt?.getTime() ?? 0) > baseline,
      )
      .sort(
        (a, b) =>
          (b.createdAt?.getTime() ?? 0) - (a.createdAt?.getTime() ?? 0),
      )[0]
    if (!triggeringEvent) continue
    out.push({
      flagType: 'stale_answer',
      inquiryId: inquiry.id,
      inquiryText: inquiry.text,
      workspaceId: inquiry.workspaceId,
      workspaceName: wsName.get(inquiry.workspaceId) ?? '—',
      affectedNodeId: answerNode.id,
      affectedEdgeId: null,
      affectedLabel: answerNode.label || 'Answer',
      triggeredAt: (triggeringEvent.createdAt ?? new Date(0)).toISOString(),
      lastActorEmail: triggeringEvent.actorEmail,
    })
  }

  out.sort((a, b) => b.triggeredAt.localeCompare(a.triggeredAt))
  return out
}

/**
 * Server-side fetcher. Pulls every row needed by deriveReviewItems for the
 * given workspace ids, then runs the pure derivation. Returns the full
 * list and lets the caller paginate.
 */
export async function fetchReviewItems(
  db: ReturnType<typeof getDb>,
  workspaceIds: string[],
): Promise<ReviewQueueItem[]> {
  if (workspaceIds.length === 0) return []

  const wsRows = await db
    .select({ id: workspaces.id, name: workspaces.name })
    .from(workspaces)
    .where(inArray(workspaces.id, workspaceIds))

  const inquiryRows = await db
    .select({
      id: inquiries.id,
      text: inquiries.text,
      workspaceId: inquiries.workspaceId,
      answerNodeId: inquiries.answerNodeId,
    })
    .from(inquiries)
    .where(inArray(inquiries.workspaceId, workspaceIds))

  if (inquiryRows.length === 0) return []
  const inquiryIds = inquiryRows.map((r) => r.id)

  // Pull nodes that could surface a row: every answer (for staleness) plus
  // any node with disputed/needs_review status. Endpoint nodes for edge
  // rows are fetched in a second pass once we know which edges qualify.
  const nodeRows = await db
    .select({
      id: graphNodes.id,
      inquiryId: graphNodes.inquiryId,
      type: graphNodes.type,
      label: graphNodes.label,
      status: graphNodes.status,
      updatedAt: graphNodes.updatedAt,
    })
    .from(graphNodes)
    .where(
      and(
        inArray(graphNodes.inquiryId, inquiryIds),
        sql`(${graphNodes.type} = 'answer' OR ${graphNodes.status} IN ('disputed', 'needs_review'))`,
      ),
    )

  const edgeRows = await db
    .select({
      id: graphEdges.id,
      inquiryId: graphEdges.inquiryId,
      sourceNodeId: graphEdges.sourceNodeId,
      targetNodeId: graphEdges.targetNodeId,
      type: graphEdges.type,
      status: graphEdges.status,
      updatedAt: graphEdges.updatedAt,
    })
    .from(graphEdges)
    .where(
      and(
        inArray(graphEdges.inquiryId, inquiryIds),
        sql`(${graphEdges.status} IN ('disputed', 'needs_review') OR (${graphEdges.type} = 'contradicts' AND ${graphEdges.status} <> 'removed'))`,
      ),
    )

  // Pull endpoint node labels for any edges we surfaced. Skip the round
  // trip if there are none.
  const endpointIds = Array.from(
    new Set(edgeRows.flatMap((e) => [e.sourceNodeId, e.targetNodeId])),
  )
  const endpointNodes =
    endpointIds.length > 0
      ? await db
          .select({
            id: graphNodes.id,
            inquiryId: graphNodes.inquiryId,
            type: graphNodes.type,
            label: graphNodes.label,
            status: graphNodes.status,
            updatedAt: graphNodes.updatedAt,
          })
          .from(graphNodes)
          .where(inArray(graphNodes.id, endpointIds))
      : []

  // Dedup nodes by id — the answer/status fetch above may already have them.
  const nodeMap = new Map(nodeRows.map((n) => [n.id, n]))
  for (const n of endpointNodes) if (!nodeMap.has(n.id)) nodeMap.set(n.id, n)

  // Events: only those that might bear on staleness or last-actor lookup.
  // Filtering to SEMANTIC_ACTIONS + answer_regenerated + status_changed
  // covers every code path the deriver reads.
  const relevantActions = [
    ...Array.from(SEMANTIC_ACTIONS),
    'answer_regenerated',
    'status_changed',
    'version_reverted',
  ]
  const eventRows = await db
    .select({
      inquiryId: graphEvents.inquiryId,
      action: graphEvents.action,
      nodeId: graphEvents.nodeId,
      edgeId: graphEvents.edgeId,
      createdAt: graphEvents.createdAt,
      actorEmail: accounts.email,
      actorType: graphEvents.actorType,
    })
    .from(graphEvents)
    .leftJoin(
      accounts,
      sql`${graphEvents.actorType} = 'user' AND ${graphEvents.actorId}::text = ${accounts.id}::text`,
    )
    .where(
      and(
        inArray(graphEvents.inquiryId, inquiryIds),
        inArray(graphEvents.action, relevantActions),
      ),
    )
    .orderBy(desc(graphEvents.createdAt))

  return deriveReviewItems({
    inquiries: inquiryRows.map((r) => ({
      id: r.id,
      text: r.text,
      workspaceId: r.workspaceId,
      answerNodeId: r.answerNodeId,
    })),
    workspaces: wsRows,
    nodes: Array.from(nodeMap.values()),
    edges: edgeRows,
    events: eventRows.map((e) => ({
      inquiryId: e.inquiryId,
      action: e.action,
      nodeId: e.nodeId,
      edgeId: e.edgeId,
      createdAt: e.createdAt,
      actorEmail:
        e.actorEmail ??
        (e.actorType === 'service_account'
          ? 'service account'
          : e.actorType === 'system'
          ? 'system'
          : null),
    })),
  })
}

/**
 * Count-only variant for the nav badge. Returns the number of flagged
 * items across the user's reachable workspaces. Shares the same query
 * path as fetchReviewItems; cheap enough to recompute per page load.
 */
export async function countReviewItems(
  db: ReturnType<typeof getDb>,
  workspaceIds: string[],
): Promise<number> {
  if (workspaceIds.length === 0) return 0
  const items = await fetchReviewItems(db, workspaceIds)
  return items.length
}

