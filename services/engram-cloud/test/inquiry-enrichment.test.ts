import { describe, it, expect } from 'vitest'
import {
  enrichInquiryRows,
  SEMANTIC_ACTIONS,
  type InquiryEdgeRow,
  type InquiryEnrichmentInput,
  type InquiryEventRow,
  type InquiryNodeRow,
} from '@/lib/inquiry-enrichment'

const INQ_A = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa1'
const INQ_B = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbb2'
const INQ_C = 'cccccccc-cccc-cccc-cccc-ccccccccccc3'

function inq(id: string, updatedAt: Date | null = new Date('2026-05-01T00:00:00Z')): InquiryEnrichmentInput {
  return { id, updatedAt }
}

function node(
  inquiryId: string,
  type: string,
  status = 'active',
  updatedAt: Date | null = null,
): InquiryNodeRow {
  return { inquiryId, type, status, updatedAt }
}

function edge(inquiryId: string, type: string, status = 'active'): InquiryEdgeRow {
  return { inquiryId, type, status }
}

function event(
  inquiryId: string,
  action: string,
  createdAt: Date,
  opts: Partial<Pick<InquiryEventRow, 'actorType' | 'actorEmail' | 'actorId'>> = {},
): InquiryEventRow {
  return {
    inquiryId,
    action,
    actorId: opts.actorId ?? 'actor',
    actorType: opts.actorType ?? 'user',
    actorEmail: opts.actorEmail ?? null,
    createdAt,
  }
}

describe('enrichInquiryRows', () => {
  it('returns zeroed enrichment for inquiries with no related rows', () => {
    const out = enrichInquiryRows({
      inquiries: [inq(INQ_A)],
      nodes: [],
      edges: [],
      events: [],
    })
    const e = out.get(INQ_A)!
    expect(e).toBeDefined()
    expect(e.evidenceCount).toBe(0)
    expect(e.truthCount).toBe(0)
    expect(e.manualEditCount).toBe(0)
    expect(e.hasDisputed).toBe(false)
    expect(e.hasContradicted).toBe(false)
    expect(e.hasNeedsReview).toBe(false)
    expect(e.isAnswerStale).toBe(false)
    expect(e.lastModifiedByEmail).toBe(null)
  })

  it('counts evidence_chunk and truth nodes per inquiry', () => {
    const out = enrichInquiryRows({
      inquiries: [inq(INQ_A), inq(INQ_B)],
      nodes: [
        node(INQ_A, 'evidence_chunk'),
        node(INQ_A, 'evidence_chunk'),
        node(INQ_A, 'truth'),
        node(INQ_A, 'source'), // unrelated type — must NOT be counted
        node(INQ_B, 'truth'),
        node(INQ_B, 'truth'),
      ],
      edges: [],
      events: [],
    })
    expect(out.get(INQ_A)?.evidenceCount).toBe(2)
    expect(out.get(INQ_A)?.truthCount).toBe(1)
    expect(out.get(INQ_B)?.evidenceCount).toBe(0)
    expect(out.get(INQ_B)?.truthCount).toBe(2)
  })

  it('counts user-actor events as manual edits and ignores system/service events', () => {
    const out = enrichInquiryRows({
      inquiries: [inq(INQ_A)],
      nodes: [],
      edges: [],
      events: [
        event(INQ_A, 'node_updated', new Date('2026-05-01T01:00:00Z'), { actorType: 'user' }),
        event(INQ_A, 'node_updated', new Date('2026-05-01T02:00:00Z'), { actorType: 'user' }),
        event(INQ_A, 'node_created', new Date('2026-05-01T03:00:00Z'), { actorType: 'service_account' }),
        event(INQ_A, 'node_created', new Date('2026-05-01T04:00:00Z'), { actorType: 'system' }),
      ],
    })
    expect(out.get(INQ_A)?.manualEditCount).toBe(2)
  })

  it('flags hasDisputed when either a node or an edge is disputed', () => {
    const onlyNode = enrichInquiryRows({
      inquiries: [inq(INQ_A)],
      nodes: [node(INQ_A, 'truth', 'disputed')],
      edges: [],
      events: [],
    })
    expect(onlyNode.get(INQ_A)?.hasDisputed).toBe(true)

    const onlyEdge = enrichInquiryRows({
      inquiries: [inq(INQ_B)],
      nodes: [],
      edges: [edge(INQ_B, 'supports', 'disputed')],
      events: [],
    })
    expect(onlyEdge.get(INQ_B)?.hasDisputed).toBe(true)
  })

  it('flags hasContradicted only when a non-removed contradicts edge exists', () => {
    const out = enrichInquiryRows({
      inquiries: [inq(INQ_A), inq(INQ_B), inq(INQ_C)],
      nodes: [],
      edges: [
        edge(INQ_A, 'contradicts', 'active'),
        edge(INQ_B, 'contradicts', 'removed'),
        edge(INQ_C, 'supports', 'active'),
      ],
      events: [],
    })
    expect(out.get(INQ_A)?.hasContradicted).toBe(true)
    expect(out.get(INQ_B)?.hasContradicted).toBe(false)
    expect(out.get(INQ_C)?.hasContradicted).toBe(false)
  })

  it('flags hasNeedsReview from either nodes or edges', () => {
    const out = enrichInquiryRows({
      inquiries: [inq(INQ_A), inq(INQ_B)],
      nodes: [node(INQ_A, 'truth', 'needs_review')],
      edges: [edge(INQ_B, 'supports', 'needs_review')],
      events: [],
    })
    expect(out.get(INQ_A)?.hasNeedsReview).toBe(true)
    expect(out.get(INQ_B)?.hasNeedsReview).toBe(true)
  })

  it('staleness: false when there is no answer node', () => {
    const out = enrichInquiryRows({
      inquiries: [inq(INQ_A)],
      nodes: [node(INQ_A, 'truth')],
      edges: [],
      events: [
        // Even with a semantic action present, no answer → not stale.
        event(INQ_A, 'node_updated', new Date('2027-01-01T00:00:00Z')),
      ],
    })
    expect(out.get(INQ_A)?.isAnswerStale).toBe(false)
  })

  it('staleness: true when a semantic event happens after the answer baseline', () => {
    const out = enrichInquiryRows({
      inquiries: [inq(INQ_A)],
      nodes: [node(INQ_A, 'answer', 'active', new Date('2026-05-01T00:00:00Z'))],
      edges: [],
      events: [
        event(INQ_A, 'node_updated', new Date('2026-05-02T00:00:00Z'), { actorType: 'user' }),
      ],
    })
    expect(out.get(INQ_A)?.isAnswerStale).toBe(true)
  })

  it('staleness: latest answer_regenerated lifts the baseline above semantic events', () => {
    const out = enrichInquiryRows({
      inquiries: [inq(INQ_A)],
      nodes: [node(INQ_A, 'answer', 'active', new Date('2026-05-01T00:00:00Z'))],
      edges: [],
      events: [
        event(INQ_A, 'node_updated', new Date('2026-05-02T00:00:00Z'), { actorType: 'user' }),
        // Regeneration ran AFTER the semantic event → answer is fresh again.
        event(INQ_A, 'answer_regenerated', new Date('2026-05-03T00:00:00Z'), { actorType: 'system' }),
      ],
    })
    expect(out.get(INQ_A)?.isAnswerStale).toBe(false)
  })

  it('staleness: non-semantic events never make an answer stale', () => {
    const out = enrichInquiryRows({
      inquiries: [inq(INQ_A)],
      nodes: [node(INQ_A, 'answer', 'active', new Date('2026-05-01T00:00:00Z'))],
      edges: [],
      events: [
        // 'node_created' is NOT in SEMANTIC_ACTIONS.
        event(INQ_A, 'node_created', new Date('2026-05-02T00:00:00Z')),
      ],
    })
    expect(out.get(INQ_A)?.isAnswerStale).toBe(false)
  })

  it('SEMANTIC_ACTIONS list matches the page contract', () => {
    // Sanity check that the canonical set we ship hasn't drifted.
    expect(SEMANTIC_ACTIONS.has('edge_created')).toBe(true)
    expect(SEMANTIC_ACTIONS.has('truth_disputed')).toBe(true)
    expect(SEMANTIC_ACTIONS.has('node_updated')).toBe(true)
    expect(SEMANTIC_ACTIONS.has('answer_regenerated')).toBe(false)
    expect(SEMANTIC_ACTIONS.has('node_created')).toBe(false)
  })

  it('lastModifiedByEmail prefers the joined account email for user events', () => {
    const out = enrichInquiryRows({
      inquiries: [inq(INQ_A)],
      nodes: [],
      edges: [],
      events: [
        event(INQ_A, 'node_updated', new Date('2026-05-02T00:00:00Z'), {
          actorType: 'user',
          actorEmail: 'alice@example.com',
        }),
      ],
    })
    expect(out.get(INQ_A)?.lastModifiedByEmail).toBe('alice@example.com')
  })

  it('lastModifiedByEmail falls back to "service account" / "system" labels', () => {
    const svc = enrichInquiryRows({
      inquiries: [inq(INQ_A)],
      nodes: [],
      edges: [],
      events: [
        event(INQ_A, 'node_created', new Date('2026-05-02T00:00:00Z'), {
          actorType: 'service_account',
          actorEmail: null,
        }),
      ],
    })
    expect(svc.get(INQ_A)?.lastModifiedByEmail).toBe('service account')

    const sys = enrichInquiryRows({
      inquiries: [inq(INQ_B)],
      nodes: [],
      edges: [],
      events: [
        event(INQ_B, 'node_created', new Date('2026-05-02T00:00:00Z'), {
          actorType: 'system',
          actorEmail: null,
        }),
      ],
    })
    expect(sys.get(INQ_B)?.lastModifiedByEmail).toBe('system')
  })

  it('lastModifiedAt = latest event timestamp; falls back to inquiry.updatedAt with no events', () => {
    const out = enrichInquiryRows({
      inquiries: [
        inq(INQ_A, new Date('2026-04-15T00:00:00Z')),
        inq(INQ_B, new Date('2026-04-10T00:00:00Z')),
      ],
      nodes: [],
      edges: [],
      events: [
        event(INQ_A, 'node_updated', new Date('2026-04-12T00:00:00Z')),
        event(INQ_A, 'node_updated', new Date('2026-04-20T00:00:00Z')),
      ],
    })
    expect(out.get(INQ_A)?.lastModifiedAt).toBe('2026-04-20T00:00:00.000Z')
    // No events for INQ_B → falls back to inquiry.updatedAt.
    expect(out.get(INQ_B)?.lastModifiedAt).toBe('2026-04-10T00:00:00.000Z')
  })

  it('partitions rows correctly when many inquiries share the same buckets', () => {
    // Regression guard against the obvious bug where groupBy might cross
    // inquiry ids. Each inquiry must only see its own nodes/edges/events.
    const out = enrichInquiryRows({
      inquiries: [inq(INQ_A), inq(INQ_B), inq(INQ_C)],
      nodes: [
        node(INQ_A, 'evidence_chunk'),
        node(INQ_B, 'evidence_chunk'),
        node(INQ_B, 'evidence_chunk'),
        node(INQ_C, 'truth'),
      ],
      edges: [edge(INQ_A, 'contradicts', 'active')],
      events: [
        event(INQ_C, 'node_updated', new Date('2026-05-01T00:00:00Z'), { actorType: 'user' }),
      ],
    })
    expect(out.get(INQ_A)?.evidenceCount).toBe(1)
    expect(out.get(INQ_B)?.evidenceCount).toBe(2)
    expect(out.get(INQ_C)?.evidenceCount).toBe(0)
    expect(out.get(INQ_A)?.hasContradicted).toBe(true)
    expect(out.get(INQ_B)?.hasContradicted).toBe(false)
    expect(out.get(INQ_C)?.manualEditCount).toBe(1)
    expect(out.get(INQ_A)?.manualEditCount).toBe(0)
  })
})
