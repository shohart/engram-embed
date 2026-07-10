import { and, eq, sql, type SQL } from 'drizzle-orm'
import { inquiries } from './db'

export const VALID_FLAGS = [
  'disputed',
  'contradicted',
  'needs_review',
  'stale',
  'manual',
] as const
export type FlagFilter = (typeof VALID_FLAGS)[number]

export const VALID_CONFIDENCE = ['low', 'med', 'high'] as const
export type ConfidenceFilter = (typeof VALID_CONFIDENCE)[number]

export const VALID_DATE_PRESETS = ['7d', '30d', '90d', 'all'] as const
export type DatePreset = (typeof VALID_DATE_PRESETS)[number]

export interface InquiryFilters {
  workspaceIds: string[]
  workspaceId?: string
  q?: string
  channel?: string
  status?: string
  flag?: FlagFilter
  sourceApp?: string
  actorId?: string
  confidence?: ConfidenceFilter
  datePreset?: DatePreset
  dateFrom?: string
  dateTo?: string
  includeArchived?: boolean
}

/**
 * Build the WHERE conditions for the inquiries list query.
 *
 * Extracted as a pure function so the filter logic can be unit-tested
 * without spinning up postgres. The page component composes the returned
 * conditions with and(...) and applies per-row enrichment (graph counts,
 * latest event, stale check) on top of the filtered rowset.
 *
 * Returns null if the user has no reachable workspaces — caller should
 * short-circuit to the empty state rather than running the query.
 */
export function buildInquiryWhere(filters: InquiryFilters): SQL[] | null {
  if (filters.workspaceIds.length === 0) return null

  const conditions: SQL[] = []

  if (filters.workspaceId && filters.workspaceIds.includes(filters.workspaceId)) {
    conditions.push(eq(inquiries.workspaceId, filters.workspaceId))
  } else {
    conditions.push(
      sql`${inquiries.workspaceId} IN (${sql.join(
        filters.workspaceIds.map((id) => sql`${id}`),
        sql`, `,
      )})`,
    )
  }

  if (filters.channel) conditions.push(eq(inquiries.channel, filters.channel))

  if (filters.status) {
    conditions.push(eq(inquiries.status, filters.status))
  } else if (!filters.includeArchived) {
    conditions.push(sql`${inquiries.status} <> 'archived'`)
  }

  if (filters.sourceApp) conditions.push(eq(inquiries.sourceApp, filters.sourceApp))

  if (filters.actorId) {
    conditions.push(sql`${inquiries.actorId}::text = ${filters.actorId}`)
  }

  if (filters.q) {
    const like = `%${filters.q}%`
    conditions.push(sql`(${inquiries.text} ILIKE ${like} OR EXISTS (SELECT 1 FROM graph_nodes WHERE graph_nodes.inquiry_id = ${inquiries.id} AND (COALESCE(graph_nodes.label, '') ILIKE ${like} OR COALESCE(graph_nodes.body, '') ILIKE ${like})))`)
  }

  if (filters.confidence === 'low') {
    conditions.push(sql`${inquiries.confidence} IS NOT NULL AND ${inquiries.confidence}::numeric < 0.5`)
  } else if (filters.confidence === 'med') {
    conditions.push(sql`${inquiries.confidence} IS NOT NULL AND ${inquiries.confidence}::numeric >= 0.5 AND ${inquiries.confidence}::numeric < 0.8`)
  } else if (filters.confidence === 'high') {
    conditions.push(sql`${inquiries.confidence} IS NOT NULL AND ${inquiries.confidence}::numeric >= 0.8`)
  }

  if (filters.dateFrom) {
    conditions.push(sql`${inquiries.createdAt} >= ${filters.dateFrom}::timestamptz`)
  }

  if (filters.dateTo) {
    conditions.push(sql`${inquiries.createdAt} < (${filters.dateTo}::date + INTERVAL '1 day')`)
  }


  const hasCustomDate = Boolean(filters.dateFrom) || Boolean(filters.dateTo)
  const presetIsActive = !hasCustomDate && filters.datePreset !== undefined && filters.datePreset !== 'all'
  if (presetIsActive) {
    // Keyed by the actual preset values; exhaustive over the non-'all'
    // presets so adding a new VALID_DATE_PRESETS entry is a type error
    // here instead of silently falling back to 90 days.
    const presetDayMap: Record<Exclude<DatePreset, 'all'>, number> = { '7d': 7, '30d': 30, '90d': 90 }
    const presetDays = presetDayMap[filters.datePreset as Exclude<DatePreset, 'all'>]
    const since = new Date(Date.now() - presetDays * 86400000).toISOString()
    conditions.push(sql`${inquiries.createdAt} >= ${since}`)
  }

  if (filters.flag === 'disputed') {
    conditions.push(sql`EXISTS (
      SELECT 1 FROM graph_nodes WHERE inquiry_id = ${inquiries.id} AND status = 'disputed'
      UNION ALL
      SELECT 1 FROM graph_edges WHERE inquiry_id = ${inquiries.id} AND status = 'disputed'
      LIMIT 1
    )`)
  } else if (filters.flag === 'contradicted') {
    conditions.push(sql`EXISTS (
      SELECT 1 FROM graph_edges
      WHERE inquiry_id = ${inquiries.id} AND type = 'contradicts' AND status <> 'removed'
    )`)
  } else if (filters.flag === 'needs_review') {
    conditions.push(sql`EXISTS (
      SELECT 1 FROM graph_nodes WHERE inquiry_id = ${inquiries.id} AND status = 'needs_review'
      UNION ALL
      SELECT 1 FROM graph_edges WHERE inquiry_id = ${inquiries.id} AND status = 'needs_review'
      LIMIT 1
    )`)
  } else if (filters.flag === 'manual') {
    conditions.push(sql`EXISTS (
      SELECT 1 FROM graph_events WHERE inquiry_id = ${inquiries.id} AND actor_type = 'user'
    )`)
  }

  return conditions
}

export function combineConditions(conditions: SQL[]): SQL | undefined {
  return and(...conditions)
}
