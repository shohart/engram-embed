/**
 * Pure enrichment for the inquiry list page.
 *
 * Given a page of inquiry rows plus three pre-fetched, batched buckets
 * (nodes, edges, events) covering only the inquiry ids on the page, derive
 * the per-row counts, flags, and last-modified-by fields the table needs.
 *
 * No DB access. No async. All filtering is in-memory so we can unit test
 * the semantic-staleness and last-modified-by rules without spinning up
 * Postgres.
 *
 * Previously these derivations lived inline in
 * `app/dashboard/inquiries/page.tsx` inside a `Promise.all(rows.map(async
 * row => ...))` block that issued ~10 SQL round-trips per row (≈500 for a
 * full page of 50). Moving to batched fetch + pure derive keeps the
 * semantics identical while taking the DB cost to a fixed 3 queries.
 */

export const SEMANTIC_ACTIONS = new Set([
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

export interface InquiryEnrichmentInput {
  id: string
  updatedAt: Date | null
}

export interface InquiryNodeRow {
  inquiryId: string
  type: string
  status: string
  updatedAt: Date | null
}

export interface InquiryEdgeRow {
  inquiryId: string
  type: string
  status: string
}

export interface InquiryEventRow {
  inquiryId: string
  action: string
  actorId: string
  actorType: string
  actorEmail: string | null
  createdAt: Date | null
}

export interface InquiryEnrichment {
  evidenceCount: number
  truthCount: number
  manualEditCount: number
  hasDisputed: boolean
  hasContradicted: boolean
  hasNeedsReview: boolean
  isAnswerStale: boolean
  lastModifiedAt: string | null
  lastModifiedByEmail: string | null
}

export interface EnrichInquiryRowsArgs {
  inquiries: InquiryEnrichmentInput[]
  nodes: InquiryNodeRow[]
  edges: InquiryEdgeRow[]
  events: InquiryEventRow[]
}

/**
 * Returns a Map keyed by inquiry id with the enrichment fields. Inquiries
 * with no matching rows still get a zeroed entry so the page never has to
 * `?? defaultValue` per row.
 */
export function enrichInquiryRows({
  inquiries,
  nodes,
  edges,
  events,
}: EnrichInquiryRowsArgs): Map<string, InquiryEnrichment> {
  // Group inputs by inquiry id once. O(N + M) instead of N × M scans.
  const nodesByInquiry = groupBy(nodes, (n) => n.inquiryId)
  const edgesByInquiry = groupBy(edges, (e) => e.inquiryId)
  const eventsByInquiry = groupBy(events, (e) => e.inquiryId)

  const result = new Map<string, InquiryEnrichment>()

  for (const inq of inquiries) {
    const inqNodes = nodesByInquiry.get(inq.id) ?? []
    const inqEdges = edgesByInquiry.get(inq.id) ?? []
    const inqEvents = eventsByInquiry.get(inq.id) ?? []

    let evidenceCount = 0
    let truthCount = 0
    let hasDisputedNode = false
    let hasNeedsReviewNode = false
    let answerUpdatedAt: Date | null = null
    for (const n of inqNodes) {
      if (n.type === 'evidence_chunk') evidenceCount += 1
      if (n.type === 'truth') truthCount += 1
      if (n.status === 'disputed') hasDisputedNode = true
      if (n.status === 'needs_review') hasNeedsReviewNode = true
      if (n.type === 'answer' && (answerUpdatedAt === null || (n.updatedAt && n.updatedAt > answerUpdatedAt))) {
        answerUpdatedAt = n.updatedAt
      }
    }

    let hasDisputedEdge = false
    let hasNeedsReviewEdge = false
    let hasContradicted = false
    for (const e of inqEdges) {
      if (e.status === 'disputed') hasDisputedEdge = true
      if (e.status === 'needs_review') hasNeedsReviewEdge = true
      if (e.type === 'contradicts' && e.status !== 'removed') hasContradicted = true
    }

    let manualEditCount = 0
    let latestRegenAt: Date | null = null
    let latestEvent: InquiryEventRow | null = null
    for (const ev of inqEvents) {
      if (ev.actorType === 'user') manualEditCount += 1
      if (
        ev.action === 'answer_regenerated' &&
        ev.createdAt &&
        (latestRegenAt === null || ev.createdAt > latestRegenAt)
      ) {
        latestRegenAt = ev.createdAt
      }
      if (
        ev.createdAt &&
        (latestEvent === null ||
          (latestEvent.createdAt && ev.createdAt > latestEvent.createdAt))
      ) {
        latestEvent = ev
      }
    }

    // Staleness mirrors the prior inline logic exactly:
    //   1. There must be at least one `answer` node.
    //   2. Baseline = max(answer.updatedAt, latest answer_regenerated event).
    //   3. Stale iff any event with action ∈ SEMANTIC_ACTIONS has
    //      createdAt strictly greater than the baseline.
    let isAnswerStale = false
    if (answerUpdatedAt !== null) {
      const baseline = Math.max(
        answerUpdatedAt.getTime(),
        latestRegenAt?.getTime() ?? 0,
      )
      for (const ev of inqEvents) {
        if (!ev.createdAt) continue
        if (!SEMANTIC_ACTIONS.has(ev.action)) continue
        if (ev.createdAt.getTime() > baseline) {
          isAnswerStale = true
          break
        }
      }
    }

    const lastModifiedAt =
      latestEvent?.createdAt?.toISOString() ?? inq.updatedAt?.toISOString() ?? null
    const lastModifiedByEmail =
      latestEvent?.actorEmail ??
      (latestEvent?.actorType === 'service_account'
        ? 'service account'
        : latestEvent?.actorType === 'system'
        ? 'system'
        : null)

    result.set(inq.id, {
      evidenceCount,
      truthCount,
      manualEditCount,
      hasDisputed: hasDisputedNode || hasDisputedEdge,
      hasContradicted,
      hasNeedsReview: hasNeedsReviewNode || hasNeedsReviewEdge,
      isAnswerStale,
      lastModifiedAt,
      lastModifiedByEmail,
    })
  }

  return result
}

function groupBy<T, K>(items: T[], keyFn: (item: T) => K): Map<K, T[]> {
  const map = new Map<K, T[]>()
  for (const item of items) {
    const key = keyFn(item)
    const bucket = map.get(key)
    if (bucket) {
      bucket.push(item)
    } else {
      map.set(key, [item])
    }
  }
  return map
}
