import { describe, it, expect, beforeEach, vi } from 'vitest'

/**
 * Phase 6b — per-event diff endpoint + revert handlers.
 *
 * Same in-memory drizzle-fake harness as test/mutations.test.ts. The
 * routes under test live at:
 *   - GET  /api/inquiries/[id]/events/[eventId]/diff
 *   - POST /api/inquiries/[id]/events/[eventId]/revert
 * Helper logic in lib/revert-actions.ts is exercised end-to-end via the
 * route handlers.
 *
 * Coverage:
 *   - Diff returns the rich shape for each revertable action type.
 *   - Revert undoes claim_corrected: original re-active, corrected superseded.
 *   - Revert undoes truth_merged: originals + edges restored, merged + dupes superseded.
 *   - Revert undoes truth_split: original + edges restored, children + dupes superseded.
 *   - Revert undoes edge_rerouted: original active, new edge removed.
 *   - Revert refuses with 409 when a newer same-target mutation exists.
 *   - Revert refuses with 422 for non-revertable action types.
 *   - Permission rejection: editor cannot revert (only admin).
 */

const INQUIRY_ID = '11111111-1111-1111-1111-111111111111'
const WORKSPACE_ID = '22222222-2222-2222-2222-222222222222'
const ACCOUNT_ID = '33333333-3333-3333-3333-333333333333'
const NODE_ORIGINAL = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'
const NODE_CORRECTED = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'
const NODE_OTHER = 'cccccccc-cccc-cccc-cccc-cccccccccccc'
const NODE_MERGED = 'dddddddd-dddd-dddd-dddd-dddddddddddd'
const NODE_CHILD_1 = 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee'
const NODE_CHILD_2 = 'ffffffff-ffff-ffff-ffff-ffffffffffff'
const NODE_EVIDENCE = '01010101-0101-0101-0101-010101010101'

const EDGE_ORIG = '02020202-0202-0202-0202-020202020202'
const EDGE_DUP_A = '03030303-0303-0303-0303-030303030303'
const EDGE_DUP_B = '04040404-0404-0404-0404-040404040404'
const EDGE_REROUTED = '05050505-0505-0505-0505-050505050505'
const EVENT_ID = '06060606-0606-0606-0606-060606060606'

type Row = Record<string, any>

interface Store {
  graphNodes: Row[]
  graphEdges: Row[]
  graphEvents: Row[]
  accounts: Row[]
}

function emptyStore(): Store {
  return { graphNodes: [], graphEdges: [], graphEvents: [], accounts: [] }
}

let store: Store = emptyStore()
let allowedPermission: string | null = '*'

const PRED = Symbol('pred')
type Pred = { [PRED]: (row: Row) => boolean }

function tableName(table: any): keyof Store {
  if (table && typeof table === 'object' && table.__name) return table.__name
  throw new Error('unknown table in mocked drizzle')
}

// The fake supports SELECT MAX(version) via the column projection pattern
// used in revert-actions.nextEventVersion. We detect a {max: ...} shape
// in select() args and aggregate accordingly. All other select shapes
// return rows unchanged.
const fakeDb = {
  select(cols?: any) {
    const aggregateMax = cols && typeof cols === 'object' && 'max' in cols
    return {
      from(table: any) {
        const name = tableName(table)
        let rows = [...store[name]]
        const chain = {
          where(pred: Pred) {
            rows = rows.filter(pred[PRED])
            return chain
          },
          limit(_n: number) {
            return Promise.resolve(rows.slice(0, _n))
          },
          then(resolve: (val: Row[]) => any) {
            if (aggregateMax) {
              const max = rows.reduce(
                (m, r) => (typeof r.version === 'number' && r.version > m ? r.version : m),
                0,
              )
              return Promise.resolve([{ max }]).then(resolve)
            }
            return Promise.resolve(rows).then(resolve)
          },
        }
        return chain
      },
    }
  },
  insert(table: any) {
    const name = tableName(table)
    return {
      values(row: Row) {
        const id = row.id ?? nextUUID()
        const now = new Date()
        const full: Row = {
          status: 'active',
          metadata: {},
          createdAt: now,
          updatedAt: now,
          ...row,
          id,
        }
        store[name].push(full)
        return {
          returning() {
            return Promise.resolve([full])
          },
        }
      },
    }
  },
  update(table: any) {
    const name = tableName(table)
    return {
      set(patch: Row) {
        return {
          where(pred: Pred) {
            for (const row of store[name]) {
              if (pred[PRED](row)) Object.assign(row, patch)
            }
            return Promise.resolve(undefined)
          },
        }
      },
    }
  },
}

function nextUUID(): string {
  const n = (nextUUID as any)._n = ((nextUUID as any)._n ?? 0) + 1
  const hex = n.toString(16).padStart(8, '0')
  return `${hex}-9999-4000-8000-000000000000`
}

// ── Mocks ───────────────────────────────────────────────────────────────────

vi.mock('drizzle-orm', () => ({
  eq: (col: any, val: any) => ({ [PRED]: (r: Row) => r[col.__field] === val }),
  gt: (col: any, val: any) => ({ [PRED]: (r: Row) => r[col.__field] > val }),
  and: (...preds: Pred[]) => ({
    [PRED]: (r: Row) => preds.every((p) => p[PRED](r)),
  }),
  or: (...preds: Pred[]) => ({
    [PRED]: (r: Row) => preds.some((p) => p[PRED](r)),
  }),
  inArray: (col: any, vals: any[]) => ({
    [PRED]: (r: Row) => vals.includes(r[col.__field]),
  }),
  desc: () => undefined,
  sql: () => ({ [PRED]: () => true }),
}))

function col(name: string) {
  return { __field: name } as any
}

vi.mock('@/lib/db', () => {
  const graphNodes: any = {
    __name: 'graphNodes',
    id: col('id'),
    inquiryId: col('inquiryId'),
    type: col('type'),
    status: col('status'),
  }
  const graphEdges: any = {
    __name: 'graphEdges',
    id: col('id'),
    inquiryId: col('inquiryId'),
    sourceNodeId: col('sourceNodeId'),
    targetNodeId: col('targetNodeId'),
    status: col('status'),
  }
  const graphEvents: any = {
    __name: 'graphEvents',
    id: col('id'),
    inquiryId: col('inquiryId'),
    version: col('version'),
    action: col('action'),
    nodeId: col('nodeId'),
    edgeId: col('edgeId'),
    after: col('after'),
    before: col('before'),
    createdAt: col('createdAt'),
    actorType: col('actorType'),
    actorId: col('actorId'),
  }
  const accounts: any = {
    __name: 'accounts',
    id: col('id'),
    email: col('email'),
  }
  return {
    getDb: () => fakeDb,
    graphNodes,
    graphEdges,
    graphEvents,
    accounts,
  }
})

vi.mock('@/lib/auth/require-inquiry-owner', async () => {
  const { NextResponse } = await import('next/server')
  return {
    requireInquiryPermission: async (_inquiryId: string, permission: string) => {
      if (allowedPermission === '*' || allowedPermission === permission) {
        return { accountId: ACCOUNT_ID, inquiryId: INQUIRY_ID, workspaceId: WORKSPACE_ID }
      }
      return NextResponse.json({ error: 'forbidden' }, { status: 403 })
    },
    requireInquiryOwner: async () => ({
      accountId: ACCOUNT_ID,
      inquiryId: INQUIRY_ID,
      workspaceId: WORKSPACE_ID,
    }),
  }
})

// ── Helpers ─────────────────────────────────────────────────────────────────

function makeReq(body?: unknown): any {
  return { json: async () => body ?? {} }
}

async function loadDiffRoute() {
  return (
    await import('@/app/api/inquiries/[id]/events/[eventId]/diff/route')
  ).GET
}
async function loadRevertRoute() {
  return (
    await import('@/app/api/inquiries/[id]/events/[eventId]/revert/route')
  ).POST
}

function seedNode(overrides: Partial<Row>): Row {
  const node: Row = {
    inquiryId: INQUIRY_ID,
    type: 'truth',
    label: 'Claim',
    body: null,
    metadata: {},
    status: 'active',
    confidence: '0.7',
    supersededByNodeId: null,
    correctedFromNodeId: null,
    createdBy: ACCOUNT_ID,
    createdByType: 'user',
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  }
  store.graphNodes.push(node)
  return node
}

function seedEdge(overrides: Partial<Row>): Row {
  const edge: Row = {
    inquiryId: INQUIRY_ID,
    sourceNodeId: NODE_EVIDENCE,
    targetNodeId: NODE_ORIGINAL,
    type: 'supports',
    status: 'active',
    confidence: '0.9',
    metadata: {},
    createdBy: ACCOUNT_ID,
    createdByType: 'system',
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  }
  store.graphEdges.push(edge)
  return edge
}

function seedEvent(overrides: Partial<Row>): Row {
  const evt: Row = {
    id: EVENT_ID,
    inquiryId: INQUIRY_ID,
    actorId: ACCOUNT_ID,
    actorType: 'user',
    action: 'claim_corrected',
    nodeId: null,
    edgeId: null,
    before: {},
    after: {},
    reason: null,
    version: 1,
    createdAt: new Date(),
    ...overrides,
  }
  store.graphEvents.push(evt)
  return evt
}

beforeEach(() => {
  store = emptyStore()
  allowedPermission = '*'
  ;(nextUUID as any)._n = 0
  vi.resetModules()
})

// ── Tests ───────────────────────────────────────────────────────────────────

describe('diff endpoint', () => {
  it('returns rich diff payload for claim_corrected', async () => {
    seedNode({ id: NODE_ORIGINAL, label: 'Original', status: 'superseded', supersededByNodeId: NODE_CORRECTED })
    seedNode({ id: NODE_CORRECTED, label: 'Corrected', correctedFromNodeId: NODE_ORIGINAL })
    seedEvent({
      action: 'claim_corrected',
      nodeId: NODE_CORRECTED,
      before: { id: NODE_ORIGINAL, label: 'Original', body: null, status: 'active' },
      after: { id: NODE_CORRECTED, label: 'Corrected', body: null, correctedFromNodeId: NODE_ORIGINAL },
    })

    const GET = await loadDiffRoute()
    const res = await GET({} as any, { params: Promise.resolve({ id: INQUIRY_ID, eventId: EVENT_ID }) })
    expect(res.status).toBe(200)
    const payload = await res.json()
    expect(payload.event.action).toBe('claim_corrected')
    expect(payload.revertable).toBe(true)
    expect(payload.target?.kind).toBe('node')
    expect(payload.target?.id).toBe(NODE_CORRECTED)
    expect(payload.diff.length).toBeGreaterThan(0)
    expect(payload.diff.some((d: any) => d.key === 'label')).toBe(true)
    expect(payload.blockingEvents).toEqual([])
    expect(payload.revertImpact).toEqual(
      expect.objectContaining({ nodesAffected: expect.any(Number), edgesAffected: expect.any(Number) }),
    )
  })

  it('returns rich diff payload for truth_merged', async () => {
    seedNode({ id: NODE_ORIGINAL, status: 'superseded', supersededByNodeId: NODE_MERGED })
    seedNode({ id: NODE_OTHER, status: 'superseded', supersededByNodeId: NODE_MERGED })
    seedNode({ id: NODE_MERGED, label: 'Merged' })
    seedEvent({
      action: 'truth_merged',
      nodeId: NODE_MERGED,
      before: {
        originals: [
          { id: NODE_ORIGINAL, label: 'A' },
          { id: NODE_OTHER, label: 'B' },
        ],
      },
      after: { mergedId: NODE_MERGED, label: 'Merged', migratedEdgeIds: [] },
    })

    const GET = await loadDiffRoute()
    const res = await GET({} as any, { params: Promise.resolve({ id: INQUIRY_ID, eventId: EVENT_ID }) })
    expect(res.status).toBe(200)
    const payload = await res.json()
    expect(payload.event.action).toBe('truth_merged')
    expect(payload.revertable).toBe(true)
  })

  it('returns revertable=false with reason for layout_changed', async () => {
    seedEvent({ action: 'layout_changed', before: { positions: {} }, after: { positions: { x: 1 } } })

    const GET = await loadDiffRoute()
    const res = await GET({} as any, { params: Promise.resolve({ id: INQUIRY_ID, eventId: EVENT_ID }) })
    expect(res.status).toBe(200)
    const payload = await res.json()
    expect(payload.revertable).toBe(false)
    expect(payload.revertReason).toMatch(/not revertable/i)
  })

  it('returns 404 for missing event', async () => {
    const GET = await loadDiffRoute()
    const res = await GET({} as any, {
      params: Promise.resolve({ id: INQUIRY_ID, eventId: 'missing-event-id' }),
    })
    expect(res.status).toBe(404)
  })
})

describe('revert: claim_corrected', () => {
  it('reactivates original, supersedes corrected', async () => {
    seedNode({ id: NODE_ORIGINAL, status: 'superseded', supersededByNodeId: NODE_CORRECTED })
    seedNode({ id: NODE_CORRECTED, status: 'active', correctedFromNodeId: NODE_ORIGINAL })
    seedEvent({
      action: 'claim_corrected',
      nodeId: NODE_CORRECTED,
      before: { id: NODE_ORIGINAL, label: 'Original', body: null, status: 'active' },
      after: { id: NODE_CORRECTED, label: 'Corrected', body: null, correctedFromNodeId: NODE_ORIGINAL },
    })

    const POST = await loadRevertRoute()
    const res = await POST(
      makeReq({ reason: 'mistaken' }),
      { params: Promise.resolve({ id: INQUIRY_ID, eventId: EVENT_ID }) },
    )
    expect(res.status).toBe(200)

    const orig = store.graphNodes.find((n) => n.id === NODE_ORIGINAL)!
    const corrected = store.graphNodes.find((n) => n.id === NODE_CORRECTED)!
    expect(orig.status).toBe('active')
    expect(orig.supersededByNodeId).toBeNull()
    expect(corrected.status).toBe('superseded')
    expect(corrected.supersededByNodeId).toBeNull()

    // version_reverted event emitted, original event preserved.
    expect(store.graphEvents).toHaveLength(2)
    const newest = store.graphEvents.find((e) => e.action === 'version_reverted')!
    expect(newest.version).toBe(2)
    expect(newest.reason).toBe('mistaken')
  })
})

describe('revert: truth_merged', () => {
  it('reactivates originals + their edges, supersedes merged + duplicated edges', async () => {
    seedNode({ id: NODE_EVIDENCE, type: 'evidence_chunk' })
    seedNode({ id: NODE_ORIGINAL, status: 'superseded', supersededByNodeId: NODE_MERGED })
    seedNode({ id: NODE_OTHER, status: 'superseded', supersededByNodeId: NODE_MERGED })
    seedNode({ id: NODE_MERGED, status: 'active', label: 'Merged' })
    // Original supports edge from EVIDENCE → ORIGINAL (now superseded with merged_to_edge pointer).
    seedEdge({
      id: EDGE_ORIG,
      sourceNodeId: NODE_EVIDENCE,
      targetNodeId: NODE_ORIGINAL,
      status: 'superseded',
      metadata: { merged_to_edge: EDGE_DUP_A },
    })
    // Duplicated active edge on the merged node.
    seedEdge({
      id: EDGE_DUP_A,
      sourceNodeId: NODE_EVIDENCE,
      targetNodeId: NODE_MERGED,
      status: 'active',
      metadata: { merged_from_edge: EDGE_ORIG },
    })

    seedEvent({
      action: 'truth_merged',
      nodeId: NODE_MERGED,
      before: {
        originals: [
          { id: NODE_ORIGINAL, label: 'A' },
          { id: NODE_OTHER, label: 'B' },
        ],
      },
      after: { mergedId: NODE_MERGED, label: 'Merged', migratedEdgeIds: [EDGE_DUP_A] },
    })

    const POST = await loadRevertRoute()
    const res = await POST(
      makeReq({}),
      { params: Promise.resolve({ id: INQUIRY_ID, eventId: EVENT_ID }) },
    )
    expect(res.status).toBe(200)

    const orig = store.graphNodes.find((n) => n.id === NODE_ORIGINAL)!
    const other = store.graphNodes.find((n) => n.id === NODE_OTHER)!
    const merged = store.graphNodes.find((n) => n.id === NODE_MERGED)!
    expect(orig.status).toBe('active')
    expect(other.status).toBe('active')
    expect(merged.status).toBe('superseded')

    const origEdge = store.graphEdges.find((e) => e.id === EDGE_ORIG)!
    const dupEdge = store.graphEdges.find((e) => e.id === EDGE_DUP_A)!
    expect(origEdge.status).toBe('active')
    expect(dupEdge.status).toBe('superseded')

    expect(store.graphEvents.some((e) => e.action === 'version_reverted')).toBe(true)
  })
})

describe('revert: truth_split', () => {
  it('reactivates original + its edges, supersedes children + duplicated edges', async () => {
    seedNode({ id: NODE_EVIDENCE, type: 'evidence_chunk' })
    seedNode({ id: NODE_ORIGINAL, status: 'superseded', label: 'Original' })
    seedNode({ id: NODE_CHILD_1, status: 'active', label: 'Child 1' })
    seedNode({ id: NODE_CHILD_2, status: 'active', label: 'Child 2' })

    seedEdge({
      id: EDGE_ORIG,
      sourceNodeId: NODE_EVIDENCE,
      targetNodeId: NODE_ORIGINAL,
      status: 'superseded',
      metadata: { split_to_edges: [EDGE_DUP_A, EDGE_DUP_B] },
    })
    seedEdge({
      id: EDGE_DUP_A,
      sourceNodeId: NODE_EVIDENCE,
      targetNodeId: NODE_CHILD_1,
      status: 'active',
      metadata: { split_from_edge: EDGE_ORIG },
    })
    seedEdge({
      id: EDGE_DUP_B,
      sourceNodeId: NODE_EVIDENCE,
      targetNodeId: NODE_CHILD_2,
      status: 'active',
      metadata: { split_from_edge: EDGE_ORIG },
    })

    seedEvent({
      action: 'truth_split',
      nodeId: NODE_ORIGINAL,
      before: { original: { id: NODE_ORIGINAL, label: 'Original' } },
      after: {
        childIds: [NODE_CHILD_1, NODE_CHILD_2],
        labels: ['Child 1', 'Child 2'],
        migratedEdgeIds: [EDGE_DUP_A, EDGE_DUP_B],
      },
    })

    const POST = await loadRevertRoute()
    const res = await POST(
      makeReq({}),
      { params: Promise.resolve({ id: INQUIRY_ID, eventId: EVENT_ID }) },
    )
    expect(res.status).toBe(200)

    expect(store.graphNodes.find((n) => n.id === NODE_ORIGINAL)!.status).toBe('active')
    expect(store.graphNodes.find((n) => n.id === NODE_CHILD_1)!.status).toBe('superseded')
    expect(store.graphNodes.find((n) => n.id === NODE_CHILD_2)!.status).toBe('superseded')

    expect(store.graphEdges.find((e) => e.id === EDGE_ORIG)!.status).toBe('active')
    expect(store.graphEdges.find((e) => e.id === EDGE_DUP_A)!.status).toBe('superseded')
    expect(store.graphEdges.find((e) => e.id === EDGE_DUP_B)!.status).toBe('superseded')
  })
})

describe('revert: edge_rerouted', () => {
  it('reactivates original edge, removes rerouted edge', async () => {
    seedEdge({
      id: EDGE_ORIG,
      sourceNodeId: NODE_EVIDENCE,
      targetNodeId: NODE_ORIGINAL,
      status: 'removed',
      metadata: { rerouted_to_edge: EDGE_REROUTED },
    })
    seedEdge({
      id: EDGE_REROUTED,
      sourceNodeId: NODE_EVIDENCE,
      targetNodeId: NODE_OTHER,
      status: 'active',
      metadata: { rerouted_from_edge: EDGE_ORIG, rerouted_from_target: NODE_ORIGINAL },
    })
    seedEvent({
      action: 'edge_rerouted',
      edgeId: EDGE_REROUTED,
      before: { id: EDGE_ORIG, sourceNodeId: NODE_EVIDENCE, targetNodeId: NODE_ORIGINAL, type: 'supports' },
      after: { id: EDGE_REROUTED, sourceNodeId: NODE_EVIDENCE, targetNodeId: NODE_OTHER, type: 'supports' },
    })

    const POST = await loadRevertRoute()
    const res = await POST(
      makeReq({}),
      { params: Promise.resolve({ id: INQUIRY_ID, eventId: EVENT_ID }) },
    )
    expect(res.status).toBe(200)
    expect(store.graphEdges.find((e) => e.id === EDGE_ORIG)!.status).toBe('active')
    const newEdge = store.graphEdges.find((e) => e.id === EDGE_REROUTED)!
    expect(newEdge.status).toBe('removed')
    expect((newEdge.metadata as any).reverted_at).toBeTruthy()
  })
})

describe('revert conflicts and rejections', () => {
  it('returns 409 when a newer mutation on the same node exists', async () => {
    seedNode({ id: NODE_ORIGINAL, status: 'superseded', supersededByNodeId: NODE_CORRECTED })
    seedNode({ id: NODE_CORRECTED, status: 'active', correctedFromNodeId: NODE_ORIGINAL })

    seedEvent({
      action: 'claim_corrected',
      nodeId: NODE_CORRECTED,
      before: { id: NODE_ORIGINAL, label: 'Original', status: 'active' },
      after: { id: NODE_CORRECTED, label: 'Corrected', correctedFromNodeId: NODE_ORIGINAL },
      version: 1,
    })
    // Later mutation on the corrected node.
    seedEvent({
      id: 'newer-event-id',
      action: 'node_status_changed',
      nodeId: NODE_CORRECTED,
      before: { status: 'active' },
      after: { status: 'disputed' },
      version: 2,
    })

    const POST = await loadRevertRoute()
    const res = await POST(
      makeReq({}),
      { params: Promise.resolve({ id: INQUIRY_ID, eventId: EVENT_ID }) },
    )
    expect(res.status).toBe(409)
    const payload = await res.json()
    expect(payload.error).toBe('conflict')
    expect(payload.blockingEventIds).toContain('newer-event-id')
  })

  it('returns 422 for non-revertable action types', async () => {
    seedEvent({ action: 'layout_changed', before: {}, after: {} })
    const POST = await loadRevertRoute()
    const res = await POST(
      makeReq({}),
      { params: Promise.resolve({ id: INQUIRY_ID, eventId: EVENT_ID }) },
    )
    expect(res.status).toBe(422)
    const payload = await res.json()
    expect(payload.revertable).toBe(false)
  })

  it('returns 422 for version_reverted (no double-revert)', async () => {
    seedEvent({ action: 'version_reverted', before: {}, after: {} })
    const POST = await loadRevertRoute()
    const res = await POST(
      makeReq({}),
      { params: Promise.resolve({ id: INQUIRY_ID, eventId: EVENT_ID }) },
    )
    expect(res.status).toBe(422)
  })

  it('returns 404 for missing event', async () => {
    const POST = await loadRevertRoute()
    const res = await POST(
      makeReq({}),
      { params: Promise.resolve({ id: INQUIRY_ID, eventId: 'missing-event-id' }) },
    )
    expect(res.status).toBe(404)
  })

  it('returns 403 when caller lacks events.revert permission (editor role)', async () => {
    seedNode({ id: NODE_ORIGINAL, status: 'superseded', supersededByNodeId: NODE_CORRECTED })
    seedNode({ id: NODE_CORRECTED, status: 'active' })
    seedEvent({
      action: 'claim_corrected',
      nodeId: NODE_CORRECTED,
      before: { id: NODE_ORIGINAL, label: 'X' },
      after: { id: NODE_CORRECTED, label: 'Y' },
    })
    // Editor has claims.correct etc. but NOT events.revert.
    allowedPermission = 'claims.correct'
    const POST = await loadRevertRoute()
    const res = await POST(
      makeReq({}),
      { params: Promise.resolve({ id: INQUIRY_ID, eventId: EVENT_ID }) },
    )
    expect(res.status).toBe(403)
  })
})
