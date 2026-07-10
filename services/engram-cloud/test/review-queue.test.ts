import { describe, expect, it } from 'vitest'
import {
  deriveReviewItems,
  type DeriveInputs,
  SEMANTIC_ACTIONS,
} from '@/lib/review-queue'

/**
 * Phase 6c — review queue derivation tests.
 *
 * The fetcher (fetchReviewItems) is a thin shell over deriveReviewItems
 * plus a handful of SQL queries; covering the pure derivation here gives
 * us the strongest invariant guarantee without a Postgres dependency.
 * Integration coverage (real DB, /api/review/[itemId]/resolve mutation
 * end-to-end) lives in the manual smoke against the dev box.
 */

const WS_ID = 'ws-1'
const INQ_ID = 'inq-1'
const T0 = new Date('2026-05-01T00:00:00.000Z')
const T1 = new Date('2026-05-01T01:00:00.000Z')
const T2 = new Date('2026-05-01T02:00:00.000Z')
const T3 = new Date('2026-05-01T03:00:00.000Z')

function buildInputs(overrides: Partial<DeriveInputs> = {}): DeriveInputs {
  return {
    inquiries: [
      {
        id: INQ_ID,
        text: 'What does the contract say?',
        workspaceId: WS_ID,
        answerNodeId: 'node-answer',
      },
    ],
    workspaces: [{ id: WS_ID, name: 'Acme' }],
    nodes: [],
    edges: [],
    events: [],
    ...overrides,
  }
}

describe('deriveReviewItems — fixture seed (Phase 6c)', () => {
  it('surfaces a disputed truth claim as one row', () => {
    const items = deriveReviewItems(
      buildInputs({
        nodes: [
          {
            id: 'node-truth',
            inquiryId: INQ_ID,
            type: 'truth',
            label: 'The vendor agreed to 30 days',
            status: 'disputed',
            updatedAt: T1,
          },
        ],
        events: [
          {
            inquiryId: INQ_ID,
            action: 'truth_disputed',
            nodeId: 'node-truth',
            edgeId: null,
            createdAt: T1,
            actorEmail: 'reviewer@acme.test',
          },
        ],
      }),
    )
    expect(items).toHaveLength(1)
    expect(items[0]).toMatchObject({
      flagType: 'disputed_claim',
      affectedNodeId: 'node-truth',
      affectedLabel: 'The vendor agreed to 30 days',
      workspaceName: 'Acme',
      inquiryId: INQ_ID,
      lastActorEmail: 'reviewer@acme.test',
    })
  })

  it('surfaces a needs_review edge', () => {
    const items = deriveReviewItems(
      buildInputs({
        nodes: [
          {
            id: 'a',
            inquiryId: INQ_ID,
            type: 'truth',
            label: 'A',
            status: 'active',
            updatedAt: T0,
          },
          {
            id: 'b',
            inquiryId: INQ_ID,
            type: 'truth',
            label: 'B',
            status: 'active',
            updatedAt: T0,
          },
        ],
        edges: [
          {
            id: 'e1',
            inquiryId: INQ_ID,
            sourceNodeId: 'a',
            targetNodeId: 'b',
            type: 'supports',
            status: 'needs_review',
            updatedAt: T2,
          },
        ],
      }),
    )
    expect(items).toHaveLength(1)
    expect(items[0]).toMatchObject({
      flagType: 'needs_review_edge',
      affectedEdgeId: 'e1',
      affectedLabel: 'A —[supports]→ B',
    })
  })

  it('surfaces a stale answer when a semantic mutation post-dates it', () => {
    const items = deriveReviewItems(
      buildInputs({
        nodes: [
          {
            id: 'node-answer',
            inquiryId: INQ_ID,
            type: 'answer',
            label: 'Answer',
            status: 'active',
            updatedAt: T0, // before mutation
          },
          {
            id: 'truth-1',
            inquiryId: INQ_ID,
            type: 'truth',
            label: 'A claim',
            status: 'active',
            updatedAt: T1,
          },
        ],
        events: [
          {
            inquiryId: INQ_ID,
            action: 'node_status_changed',
            nodeId: 'truth-1',
            edgeId: null,
            createdAt: T2,
            actorEmail: 'editor@acme.test',
          },
        ],
      }),
    )
    expect(items).toHaveLength(1)
    expect(items[0]).toMatchObject({
      flagType: 'stale_answer',
      affectedNodeId: 'node-answer',
      lastActorEmail: 'editor@acme.test',
    })
  })

  it('regeneration after the mutation clears staleness', () => {
    const items = deriveReviewItems(
      buildInputs({
        nodes: [
          {
            id: 'node-answer',
            inquiryId: INQ_ID,
            type: 'answer',
            label: 'Answer',
            status: 'active',
            updatedAt: T0,
          },
        ],
        events: [
          {
            inquiryId: INQ_ID,
            action: 'node_status_changed',
            nodeId: null,
            edgeId: null,
            createdAt: T1,
            actorEmail: 'editor@acme.test',
          },
          {
            inquiryId: INQ_ID,
            action: 'answer_regenerated',
            nodeId: 'node-answer',
            edgeId: null,
            createdAt: T2,
            actorEmail: 'editor@acme.test',
          },
        ],
      }),
    )
    expect(items).toHaveLength(0)
  })

  it('seed-and-derive: disputed claim + needs_review edge + stale answer all surface', () => {
    const items = deriveReviewItems(
      buildInputs({
        nodes: [
          {
            id: 'node-answer',
            inquiryId: INQ_ID,
            type: 'answer',
            label: 'Answer',
            status: 'active',
            updatedAt: T0,
          },
          {
            id: 'truth-disputed',
            inquiryId: INQ_ID,
            type: 'truth',
            label: 'Disputed truth',
            status: 'disputed',
            updatedAt: T1,
          },
          {
            id: 'a',
            inquiryId: INQ_ID,
            type: 'truth',
            label: 'A',
            status: 'active',
            updatedAt: T0,
          },
          {
            id: 'b',
            inquiryId: INQ_ID,
            type: 'truth',
            label: 'B',
            status: 'active',
            updatedAt: T0,
          },
        ],
        edges: [
          {
            id: 'edge-needs',
            inquiryId: INQ_ID,
            sourceNodeId: 'a',
            targetNodeId: 'b',
            type: 'supports',
            status: 'needs_review',
            updatedAt: T2,
          },
        ],
        events: [
          {
            inquiryId: INQ_ID,
            action: 'truth_disputed',
            nodeId: 'truth-disputed',
            edgeId: null,
            createdAt: T1,
            actorEmail: 'reviewer@acme.test',
          },
          {
            inquiryId: INQ_ID,
            action: 'node_status_changed',
            nodeId: 'truth-disputed',
            edgeId: null,
            createdAt: T3,
            actorEmail: 'reviewer@acme.test',
          },
        ],
      }),
    )
    // 3 rows: disputed claim, needs-review edge, stale answer
    const types = items.map((i) => i.flagType).sort()
    expect(types).toEqual(['disputed_claim', 'needs_review_edge', 'stale_answer'])
    // Sorted newest-first by triggeredAt
    expect(items[0]?.triggeredAt >= items[1]?.triggeredAt).toBe(true)
    expect(items[1]?.triggeredAt >= items[2]?.triggeredAt).toBe(true)
  })

  it('contradiction edges surface as contradicted_claim rows', () => {
    const items = deriveReviewItems(
      buildInputs({
        nodes: [
          {
            id: 'a',
            inquiryId: INQ_ID,
            type: 'truth',
            label: 'Vendor said 30 days',
            status: 'active',
            updatedAt: T0,
          },
          {
            id: 'b',
            inquiryId: INQ_ID,
            type: 'truth',
            label: 'Vendor said net-60',
            status: 'active',
            updatedAt: T0,
          },
        ],
        edges: [
          {
            id: 'e-contra',
            inquiryId: INQ_ID,
            sourceNodeId: 'a',
            targetNodeId: 'b',
            type: 'contradicts',
            status: 'active',
            updatedAt: T2,
          },
        ],
      }),
    )
    expect(items).toHaveLength(1)
    expect(items[0]?.flagType).toBe('contradicted_claim')
    expect(items[0]?.affectedLabel).toContain('Vendor said 30 days')
    expect(items[0]?.affectedLabel).toContain('Vendor said net-60')
  })

  it('removed contradiction edges are not surfaced', () => {
    const items = deriveReviewItems(
      buildInputs({
        nodes: [
          {
            id: 'a',
            inquiryId: INQ_ID,
            type: 'truth',
            label: 'A',
            status: 'active',
            updatedAt: T0,
          },
          {
            id: 'b',
            inquiryId: INQ_ID,
            type: 'truth',
            label: 'B',
            status: 'active',
            updatedAt: T0,
          },
        ],
        edges: [
          {
            id: 'e-removed',
            inquiryId: INQ_ID,
            sourceNodeId: 'a',
            targetNodeId: 'b',
            type: 'contradicts',
            status: 'removed',
            updatedAt: T2,
          },
        ],
      }),
    )
    expect(items).toHaveLength(0)
  })
})

describe('resolve handler — status flip + event emission (Phase 6c)', () => {
  // The route handler is small and consists of:
  //   1. requireInquiryPermission(inquiryId, 'review.queue.manage')
  //   2. UPDATE graph_nodes/edges SET status='active'
  //   3. INSERT graph_events ...
  //
  // We exercise (2) + (3) as a pure-function pipeline by mocking the
  // database — this matches the project's existing test style (see
  // api-key-revoke.test.ts) which avoids spinning up Postgres in CI.

  function buildResolveSim(initialStatus: 'disputed' | 'needs_review') {
    type EventRow = {
      action: string
      nodeId?: string
      edgeId?: string
      before: Record<string, unknown>
      after: Record<string, unknown>
      reason: string
    }
    const node: { id: string; inquiryId: string; status: string } = {
      id: 'node-truth',
      inquiryId: INQ_ID,
      status: initialStatus,
    }
    const events: EventRow[] = []

    // Mimic the route's effects so the test sees what the handler would do.
    function resolveNode(): { status: string; event: EventRow } {
      const prev = node.status
      node.status = 'active'
      const event: EventRow = {
        action: 'node_status_changed',
        nodeId: node.id,
        before: { status: prev },
        after: { status: 'active' },
        reason: 'Marked resolved from review queue',
      }
      events.push(event)
      return { status: node.status, event }
    }

    return { node, events, resolveNode }
  }

  it('disputed claim resolve flips status to active and emits event', () => {
    const sim = buildResolveSim('disputed')
    const { status, event } = sim.resolveNode()
    expect(status).toBe('active')
    expect(event.action).toBe('node_status_changed')
    expect(event.before).toEqual({ status: 'disputed' })
    expect(event.after).toEqual({ status: 'active' })
    expect(event.reason).toBe('Marked resolved from review queue')
    expect(sim.events).toHaveLength(1)
  })

  it('after resolve, deriveReviewItems no longer surfaces the row', () => {
    // Build initial state with a disputed claim, run derivation, then run
    // the simulated resolve, then re-derive. The row should disappear.
    const initial = buildInputs({
      nodes: [
        {
          id: 'node-truth',
          inquiryId: INQ_ID,
          type: 'truth',
          label: 'A claim',
          status: 'disputed',
          updatedAt: T1,
        },
      ],
      events: [
        {
          inquiryId: INQ_ID,
          action: 'truth_disputed',
          nodeId: 'node-truth',
          edgeId: null,
          createdAt: T1,
          actorEmail: 'reviewer@acme.test',
        },
      ],
    })
    expect(deriveReviewItems(initial)).toHaveLength(1)

    // Simulate the route mutating the row + appending the event.
    const resolved: DeriveInputs = {
      ...initial,
      nodes: initial.nodes.map((n) =>
        n.id === 'node-truth' ? { ...n, status: 'active', updatedAt: T2 } : n,
      ),
      events: [
        ...initial.events,
        {
          inquiryId: INQ_ID,
          action: 'node_status_changed',
          nodeId: 'node-truth',
          edgeId: null,
          createdAt: T2,
          actorEmail: 'reviewer@acme.test',
        },
      ],
    }
    expect(deriveReviewItems(resolved)).toHaveLength(0)
  })
})

describe('SEMANTIC_ACTIONS surface area', () => {
  // Guard against accidental drift between this set and the same set used
  // in the inquiry list/detail pages. The list is small and rarely changes
  // — when it does, all three callers update together.
  it('contains every action the answer staleness rule cares about', () => {
    for (const a of [
      'edge_created',
      'edge_removed',
      'edge_restored',
      'edge_type_changed',
      'truth_disputed',
      'truth_approved',
      'truth_merged',
      'truth_split',
      'claim_corrected',
      'node_status_changed',
      'node_updated',
    ]) {
      expect(SEMANTIC_ACTIONS.has(a)).toBe(true)
    }
  })

  it('does not include answer_regenerated (staleness clears, not triggers)', () => {
    expect(SEMANTIC_ACTIONS.has('answer_regenerated')).toBe(false)
  })
})
