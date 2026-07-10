import { describe, it, expect, beforeEach, vi } from 'vitest'

/**
 * Phase 6a — merge/split/reroute mutation routes.
 *
 * These tests mock both the permission helper and the drizzle `getDb`
 * accessor with in-memory stand-ins. That keeps them runnable without a
 * Postgres connection (the existing test harness has no DB at all — see
 * test/api-key-revoke.test.ts for the pattern of asserting on source
 * shape rather than live behaviour).
 *
 * Coverage:
 *   - Merge: originals → superseded, merged node carries
 *     metadata.merged_from, attached edges duplicate onto the merged node
 *     and the originals get status='superseded' with metadata.merged_to_edge,
 *     event emitted with monotonic version.
 *   - Split: children carry metadata.split_from, original superseded
 *     without supersededByNodeId, edges duplicated to every child.
 *   - Reroute: original edge → removed with rerouted_to_edge metadata,
 *     new edge keeps source, has new target, carries audit metadata.
 *   - Permission rejection: viewer (no claims.merge / claims.split /
 *     edges.reroute) → 403.
 *   - Error cases: merging a superseded node → 409; <2 children → 400.
 */

const INQUIRY_ID = '11111111-1111-1111-1111-111111111111'
const WORKSPACE_ID = '22222222-2222-2222-2222-222222222222'
const ACCOUNT_ID = '33333333-3333-3333-3333-333333333333'
const NODE_A = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'
const NODE_B = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'
const NODE_C = 'cccccccc-cccc-cccc-cccc-cccccccccccc'
const EDGE_1 = 'dddddddd-dddd-dddd-dddd-dddddddddddd'
const EDGE_2 = 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee'

// ── In-memory store ─────────────────────────────────────────────────────────

type Row = Record<string, any>

interface Store {
  graphNodes: Row[]
  graphEdges: Row[]
  graphEvents: Row[]
}

function freshStore(): Store {
  return {
    graphNodes: [
      {
        id: NODE_A,
        inquiryId: INQUIRY_ID,
        type: 'truth',
        label: 'Claim A',
        body: null,
        metadata: {},
        status: 'active',
        confidence: '0.6',
        supersededByNodeId: null,
        correctedFromNodeId: null,
        createdBy: ACCOUNT_ID,
        createdByType: 'user',
        createdAt: new Date(),
        updatedAt: new Date(),
      },
      {
        id: NODE_B,
        inquiryId: INQUIRY_ID,
        type: 'truth',
        label: 'Claim B',
        body: null,
        metadata: {},
        status: 'active',
        confidence: '0.8',
        supersededByNodeId: null,
        correctedFromNodeId: null,
        createdBy: ACCOUNT_ID,
        createdByType: 'user',
        createdAt: new Date(),
        updatedAt: new Date(),
      },
      {
        id: NODE_C,
        inquiryId: INQUIRY_ID,
        type: 'evidence_chunk',
        label: 'Evidence C',
        body: null,
        metadata: {},
        status: 'active',
        confidence: '0.7',
        supersededByNodeId: null,
        correctedFromNodeId: null,
        createdBy: ACCOUNT_ID,
        createdByType: 'system',
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    ],
    graphEdges: [
      {
        id: EDGE_1,
        inquiryId: INQUIRY_ID,
        sourceNodeId: NODE_C,
        targetNodeId: NODE_A,
        type: 'supports',
        status: 'active',
        confidence: '0.9',
        metadata: {},
        createdBy: ACCOUNT_ID,
        createdByType: 'system',
        createdAt: new Date(),
        updatedAt: new Date(),
      },
      {
        id: EDGE_2,
        inquiryId: INQUIRY_ID,
        sourceNodeId: NODE_C,
        targetNodeId: NODE_B,
        type: 'supports',
        status: 'active',
        confidence: '0.9',
        metadata: {},
        createdBy: ACCOUNT_ID,
        createdByType: 'system',
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    ],
    graphEvents: [],
  }
}

let store: Store = freshStore()
let allowedPermission: string | null = '*' // '*' = allow everything; null = deny

// ── Drizzle in-memory fake ──────────────────────────────────────────────────
//
// We don't try to emulate full drizzle semantics. We just intercept the four
// chain shapes the routes use:
//   db.select().from(table).where(...).limit?
//   db.insert(table).values(row).returning()
//   db.update(table).set(patch).where(predicate)
//
// Predicates carry their match function via a Symbol so the .where() handler
// can re-apply it to the array of rows. The drizzle eq/and/or/inArray imports
// are mocked below to return those predicate objects.

const PRED = Symbol('pred')

type Pred = { [PRED]: (row: Row) => boolean }

function tableName(table: any): 'graphNodes' | 'graphEdges' | 'graphEvents' {
  if (table && typeof table === 'object' && table.__name) return table.__name
  throw new Error('unknown table in mocked drizzle')
}

const fakeDb = {
  select(_cols?: any) {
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
        const id = row.id ?? cryptoRandomUUID()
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

function cryptoRandomUUID(): string {
  // Stable counter so test assertions can rely on order; not real UUIDs but
  // shaped like one.
  const n = (cryptoRandomUUID as any)._n = ((cryptoRandomUUID as any)._n ?? 0) + 1
  const hex = n.toString(16).padStart(8, '0')
  return `${hex}-0000-4000-8000-000000000000`
}

// ── Mocks ───────────────────────────────────────────────────────────────────

vi.mock('drizzle-orm', () => ({
  eq: (col: any, val: any) => ({ [PRED]: (r: Row) => r[col.__field] === val }),
  and: (...preds: Pred[]) => ({
    [PRED]: (r: Row) => preds.every((p) => p[PRED](r)),
  }),
  or: (...preds: Pred[]) => ({
    [PRED]: (r: Row) => preds.some((p) => p[PRED](r)),
  }),
  inArray: (col: any, vals: any[]) => ({
    [PRED]: (r: Row) => vals.includes(r[col.__field]),
  }),
  sql: () => ({ [PRED]: () => true }),
}))

// Replace the drizzle-side column refs with simple field accessors so the
// `eq` mock above can look up the right property.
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
  }
  return {
    getDb: () => fakeDb,
    graphNodes,
    graphEdges,
    graphEvents,
  }
})

// requireInquiryPermission gate. allowedPermission='*' means "any
// permission passes". Otherwise, route's permission must match. Anything
// else → 403 NextResponse-shaped object.
vi.mock('@/lib/auth/require-inquiry-owner', async () => {
  const { NextResponse } = await import('next/server')
  return {
    requireInquiryPermission: async (
      _inquiryId: string,
      permission: string,
    ) => {
      if (allowedPermission === '*' || allowedPermission === permission) {
        return {
          accountId: ACCOUNT_ID,
          inquiryId: INQUIRY_ID,
          workspaceId: WORKSPACE_ID,
        }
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

function makeReq(body: unknown): any {
  return { json: async () => body }
}

async function loadMergeRoute() {
  return (
    await import('@/app/api/inquiries/[id]/graph/nodes/[nodeId]/merge/route')
  ).POST
}
async function loadSplitRoute() {
  return (
    await import('@/app/api/inquiries/[id]/graph/nodes/[nodeId]/split/route')
  ).POST
}
async function loadRerouteRoute() {
  return (
    await import('@/app/api/inquiries/[id]/graph/edges/[edgeId]/reroute/route')
  ).POST
}

beforeEach(() => {
  store = freshStore()
  allowedPermission = '*'
  ;(cryptoRandomUUID as any)._n = 0
  vi.resetModules()
})

// ── Tests ───────────────────────────────────────────────────────────────────

describe('merge route', () => {
  it('merges two active truth claims and preserves originals', async () => {
    const POST = await loadMergeRoute()
    const res = await POST(
      makeReq({
        otherNodeId: NODE_B,
        label: 'Merged claim',
        body: 'Merged body',
        reason: 'Two duplicates',
      }),
      { params: Promise.resolve({ id: INQUIRY_ID, nodeId: NODE_A }) },
    )
    expect(res.status).toBe(201)
    const payload = await res.json()
    expect(payload.merged.label).toBe('Merged claim')
    // Confidence averaged (0.6 + 0.8) / 2 = 0.7
    expect(payload.merged.confidence).toBeCloseTo(0.7, 5)
    expect(payload.merged.metadata.merged_from).toEqual(
      expect.arrayContaining([NODE_A, NODE_B]),
    )

    const a = store.graphNodes.find((n) => n.id === NODE_A)
    const b = store.graphNodes.find((n) => n.id === NODE_B)
    expect(a?.status).toBe('superseded')
    expect(b?.status).toBe('superseded')
    expect(a?.supersededByNodeId).toBe(payload.merged.id)
    expect(b?.supersededByNodeId).toBe(payload.merged.id)

    // Edges attached to either original migrated to merged node.
    const migrated = store.graphEdges.filter(
      (e) =>
        e.targetNodeId === payload.merged.id &&
        e.metadata?.merged_from_edge != null,
    )
    expect(migrated).toHaveLength(2)
    expect(migrated.every((e) => e.status === 'active')).toBe(true)

    // Originals marked superseded.
    const e1 = store.graphEdges.find((e) => e.id === EDGE_1)
    const e2 = store.graphEdges.find((e) => e.id === EDGE_2)
    expect(e1?.status).toBe('superseded')
    expect(e2?.status).toBe('superseded')

    // Event emitted.
    const events = store.graphEvents
    expect(events).toHaveLength(1)
    expect(events[0]!.action).toBe('truth_merged')
    expect(events[0]!.version).toBe(1)
    expect(events[0]!.reason).toBe('Two duplicates')
  })

  it('rejects merging a superseded node with 409', async () => {
    store.graphNodes.find((n) => n.id === NODE_A)!.status = 'superseded'
    const POST = await loadMergeRoute()
    const res = await POST(
      makeReq({ otherNodeId: NODE_B, label: 'X' }),
      { params: Promise.resolve({ id: INQUIRY_ID, nodeId: NODE_A }) },
    )
    expect(res.status).toBe(409)
  })

  it('rejects merging non-truth node with 400', async () => {
    const POST = await loadMergeRoute()
    const res = await POST(
      makeReq({ otherNodeId: NODE_C, label: 'X' }),
      { params: Promise.resolve({ id: INQUIRY_ID, nodeId: NODE_A }) },
    )
    expect(res.status).toBe(400)
  })

  it('returns 403 when caller lacks claims.merge permission', async () => {
    allowedPermission = 'claims.view' // not the merge permission
    const POST = await loadMergeRoute()
    const res = await POST(
      makeReq({ otherNodeId: NODE_B, label: 'X' }),
      { params: Promise.resolve({ id: INQUIRY_ID, nodeId: NODE_A }) },
    )
    expect(res.status).toBe(403)
  })
})

describe('split route', () => {
  it('splits a claim into children and preserves the original', async () => {
    const POST = await loadSplitRoute()
    const res = await POST(
      makeReq({
        children: [
          { label: 'Child 1' },
          { label: 'Child 2', body: 'detail' },
        ],
        reason: 'too broad',
      }),
      { params: Promise.resolve({ id: INQUIRY_ID, nodeId: NODE_A }) },
    )
    expect(res.status).toBe(201)
    const payload = await res.json()
    expect(payload.children).toHaveLength(2)
    expect(payload.children.every((c: any) => c.metadata.split_from === NODE_A)).toBe(
      true,
    )

    // Original superseded with NO supersededByNodeId.
    const orig = store.graphNodes.find((n) => n.id === NODE_A)
    expect(orig?.status).toBe('superseded')
    expect(orig?.supersededByNodeId).toBeFalsy()

    // The incoming edge (EDGE_1: C → A) should now have two children
    // versions (one per child) and the original should be superseded.
    const e1 = store.graphEdges.find((e) => e.id === EDGE_1)
    expect(e1?.status).toBe('superseded')
    const dupes = store.graphEdges.filter(
      (e) => e.metadata?.split_from_edge === EDGE_1,
    )
    expect(dupes).toHaveLength(2)
    expect(new Set(dupes.map((e) => e.targetNodeId))).toEqual(
      new Set(payload.children.map((c: any) => c.id)),
    )

    // Event emitted with monotonic version.
    expect(store.graphEvents).toHaveLength(1)
    expect(store.graphEvents[0]!.action).toBe('truth_split')
    expect(store.graphEvents[0]!.version).toBe(1)
  })

  it('rejects fewer than 2 children with 400', async () => {
    const POST = await loadSplitRoute()
    const res = await POST(
      makeReq({ children: [{ label: 'only one' }] }),
      { params: Promise.resolve({ id: INQUIRY_ID, nodeId: NODE_A }) },
    )
    expect(res.status).toBe(400)
  })

  it('rejects empty-label children with 400', async () => {
    const POST = await loadSplitRoute()
    const res = await POST(
      makeReq({ children: [{ label: 'ok' }, { label: '' }] }),
      { params: Promise.resolve({ id: INQUIRY_ID, nodeId: NODE_A }) },
    )
    expect(res.status).toBe(400)
  })

  it('returns 403 when caller lacks claims.split permission', async () => {
    allowedPermission = 'claims.view'
    const POST = await loadSplitRoute()
    const res = await POST(
      makeReq({ children: [{ label: 'a' }, { label: 'b' }] }),
      { params: Promise.resolve({ id: INQUIRY_ID, nodeId: NODE_A }) },
    )
    expect(res.status).toBe(403)
  })
})

describe('reroute route', () => {
  it('reroutes an active edge to a new target and preserves the original', async () => {
    const POST = await loadRerouteRoute()
    const res = await POST(
      makeReq({ newTargetNodeId: NODE_B, reason: 'wrong target' }),
      { params: Promise.resolve({ id: INQUIRY_ID, edgeId: EDGE_1 }) },
    )
    expect(res.status).toBe(201)
    const payload = await res.json()
    expect(payload.created.sourceNodeId).toBe(NODE_C) // source unchanged
    expect(payload.created.targetNodeId).toBe(NODE_B) // new target
    expect(payload.created.metadata.rerouted_from_edge).toBe(EDGE_1)
    expect(payload.created.metadata.rerouted_from_target).toBe(NODE_A)

    const orig = store.graphEdges.find((e) => e.id === EDGE_1)
    expect(orig?.status).toBe('removed')
    expect(orig?.metadata?.rerouted_to_edge).toBe(payload.created.id)
    expect(orig?.metadata?.rerouted_at).toBeTruthy()

    expect(store.graphEvents).toHaveLength(1)
    expect(store.graphEvents[0]!.action).toBe('edge_rerouted')
  })

  it('rejects rerouting to same target with 400', async () => {
    const POST = await loadRerouteRoute()
    const res = await POST(
      makeReq({ newTargetNodeId: NODE_A }), // EDGE_1 already targets NODE_A
      { params: Promise.resolve({ id: INQUIRY_ID, edgeId: EDGE_1 }) },
    )
    expect(res.status).toBe(400)
  })

  it('rejects rerouting a removed edge with 409', async () => {
    store.graphEdges.find((e) => e.id === EDGE_1)!.status = 'removed'
    const POST = await loadRerouteRoute()
    const res = await POST(
      makeReq({ newTargetNodeId: NODE_B }),
      { params: Promise.resolve({ id: INQUIRY_ID, edgeId: EDGE_1 }) },
    )
    expect(res.status).toBe(409)
  })

  it('returns 403 when caller lacks edges.reroute permission', async () => {
    allowedPermission = 'claims.view'
    const POST = await loadRerouteRoute()
    const res = await POST(
      makeReq({ newTargetNodeId: NODE_B }),
      { params: Promise.resolve({ id: INQUIRY_ID, edgeId: EDGE_1 }) },
    )
    expect(res.status).toBe(403)
  })
})
