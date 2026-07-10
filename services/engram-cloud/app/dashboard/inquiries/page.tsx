import { eq, and, desc, count, inArray, sql } from 'drizzle-orm'
import { Search } from 'lucide-react'
import { requireUser } from '@/lib/auth/user'
import {
  getDb,
  accounts,
  workspaces,
  inquiries,
  graphNodes,
  graphEdges,
  graphEvents,
} from '@/lib/db'
import {
  buildInquiryWhere,
  combineConditions,
  VALID_FLAGS,
  VALID_CONFIDENCE,
  VALID_DATE_PRESETS,
} from '@/lib/inquiry-filters'
import type {
  FlagFilter,
  ConfidenceFilter,
  DatePreset,
} from '@/lib/inquiry-filters'
import {
  enrichInquiryRows,
  type InquiryEnrichmentInput,
} from '@/lib/inquiry-enrichment'
import { InquiryTable } from '@/components/inquiry-table'
import type { Metadata } from 'next'

export const metadata: Metadata = { title: 'Inquiries' }

interface Props {
  searchParams: Promise<{
    q?: string
    channel?: string
    status?: string
    flag?: string
    page?: string
    sourceApp?: string
    actorId?: string
    workspaceId?: string
    confidence?: string
    datePreset?: string
    dateFrom?: string
    dateTo?: string
    archived?: string
  }>
}

export default async function InquiriesPage({ searchParams }: Props) {
  const user = await requireUser()
  const sp = await searchParams
  const db = getDb()

  const [account] = await db
    .select()
    .from(accounts)
    .where(eq(accounts.email, user.email))
    .limit(1)

  if (!account) {
    return (
      <div className="border border-dashed border-border p-12 text-center">
        <p className="text-sm text-cream-gray">No account found.</p>
      </div>
    )
  }

  const userWorkspaces = await db
    .select({ id: workspaces.id, name: workspaces.name })
    .from(workspaces)
    .where(eq(workspaces.accountId, account.id))

  if (userWorkspaces.length === 0) {
    return (
      <div className="space-y-12">
        <header>
          <p className="font-mono text-[11px] uppercase tracking-[0.3em] text-cream-dim">Inquiries</p>
          <h1 className="mt-5 text-5xl font-bold tracking-[-0.03em] leading-[1.02] text-cream-bright">
            Inquiry history
          </h1>
        </header>
        <div className="border border-dashed border-border p-12 text-center">
          <Search className="mx-auto h-10 w-10 text-cream-dim" />
          <p className="mt-4 text-sm text-cream-gray">No workspaces yet.</p>
          <p className="mt-1 text-sm text-cream-dim">Create a workspace to start making inquiries.</p>
        </div>
      </div>
    )
  }

  const wsIds = userWorkspaces.map((w) => w.id)
  const limit = 50
  const page = Math.max(1, Number(sp.page ?? '1'))
  const offset = (page - 1) * limit
  const flag: FlagFilter | undefined = VALID_FLAGS.includes(sp.flag as FlagFilter)
    ? (sp.flag as FlagFilter)
    : undefined
  const confidence: ConfidenceFilter | undefined = VALID_CONFIDENCE.includes(sp.confidence as ConfidenceFilter)
    ? (sp.confidence as ConfidenceFilter)
    : undefined
  const datePreset: DatePreset | undefined = VALID_DATE_PRESETS.includes(sp.datePreset as DatePreset)
    ? (sp.datePreset as DatePreset)
    : undefined
  const includeArchived = sp.archived === 'true'

  const filterArgs = {
    workspaceIds: wsIds,
    workspaceId: sp.workspaceId,
    q: sp.q,
    channel: sp.channel,
    status: sp.status,
    flag,
    sourceApp: sp.sourceApp,
    actorId: sp.actorId,
    confidence,
    datePreset,
    dateFrom: sp.dateFrom,
    dateTo: sp.dateTo,
    includeArchived,
  }

  const conditions = buildInquiryWhere(filterArgs) ?? []
  const whereClause = combineConditions(conditions)

  const rows = await db
    .select()
    .from(inquiries)
    .where(whereClause)
    .orderBy(desc(inquiries.updatedAt))
    .limit(limit)
    .offset(offset)

  const [totalRow] = await db
    .select({ count: count() })
    .from(inquiries)
    .where(whereClause)

  // Workspace name lookup (cheap — at most a handful of rows).
  const workspaceNameMap = new Map<string, string>(
    userWorkspaces.map((w) => [w.id, w.name]),
  )

  // Distinct source_app values for the connector chip dropdown. Scoped to
  // reachable workspaces, archived rows excluded by default just like the
  // table.
  const sourceAppRows = await db
    .selectDistinct({ sourceApp: inquiries.sourceApp })
    .from(inquiries)
    .where(
      and(
        sql`${inquiries.workspaceId} IN (${sql.join(wsIds.map((id) => sql`${id}`), sql`, `)})`,
        sql`${inquiries.sourceApp} IS NOT NULL`,
      ),
    )
  const distinctSourceApps = sourceAppRows
    .map((r) => r.sourceApp)
    .filter((v): v is string => Boolean(v))
    .sort()

  // Distinct actors (resolve to email via accounts join). The dashboard
  // doesn't need a full audit-trail user list — only users who have
  // initiated inquiries appear in the dropdown.
  const actorRows = await db
    .select({
      actorId: inquiries.actorId,
      email: accounts.email,
    })
    .from(inquiries)
    .leftJoin(accounts, sql`${inquiries.actorId}::text = ${accounts.id}::text`)
    .where(
      and(
        sql`${inquiries.workspaceId} IN (${sql.join(wsIds.map((id) => sql`${id}`), sql`, `)})`,
        sql`${inquiries.actorId} IS NOT NULL`,
      ),
    )
  const actorMap = new Map<string, string>()
  for (const r of actorRows) {
    if (r.actorId) actorMap.set(r.actorId, r.email ?? r.actorId)
  }
  const distinctActors = Array.from(actorMap, ([id, label]) => ({ id, label })).sort((a, b) =>
    a.label.localeCompare(b.label),
  )

  // ── Enrichment ────────────────────────────────────────────────────────────
  //
  // Previously this was a Promise.all(rows.map(async row => ...)) that fired
  // ~10 sub-queries per row → 1 + 10×N round-trips. For a full page of 50
  // inquiries that was ~500 DB calls.
  //
  // The new shape: batch three queries scoped to the inquiry ids on this page
  // (nodes, edges, events), then derive every count/flag/timestamp in pure JS
  // via enrichInquiryRows. Total enrichment cost is exactly 3 queries
  // regardless of page size.
  const inquiryIds = rows.map((r) => r.id)

  let nodeRows: Array<{
    inquiryId: string
    type: string
    status: string
    updatedAt: Date | null
  }> = []
  let edgeRows: Array<{
    inquiryId: string
    type: string
    status: string
  }> = []
  let eventRows: Array<{
    inquiryId: string
    action: string
    actorId: string
    actorType: string
    actorEmail: string | null
    createdAt: Date | null
  }> = []

  if (inquiryIds.length > 0) {
    nodeRows = await db
      .select({
        inquiryId: graphNodes.inquiryId,
        type: graphNodes.type,
        status: graphNodes.status,
        updatedAt: graphNodes.updatedAt,
      })
      .from(graphNodes)
      .where(
        and(
          inArray(graphNodes.inquiryId, inquiryIds),
          sql`(${graphNodes.type} IN ('answer', 'evidence_chunk', 'truth') OR ${graphNodes.status} IN ('disputed', 'needs_review'))`,
        ),
      )

    edgeRows = await db
      .select({
        inquiryId: graphEdges.inquiryId,
        type: graphEdges.type,
        status: graphEdges.status,
      })
      .from(graphEdges)
      .where(
        and(
          inArray(graphEdges.inquiryId, inquiryIds),
          sql`(${graphEdges.status} IN ('disputed', 'needs_review') OR (${graphEdges.type} = 'contradicts' AND ${graphEdges.status} <> 'removed'))`,
        ),
      )

    eventRows = await db
      .select({
        inquiryId: graphEvents.inquiryId,
        action: graphEvents.action,
        actorId: graphEvents.actorId,
        actorType: graphEvents.actorType,
        actorEmail: accounts.email,
        createdAt: graphEvents.createdAt,
      })
      .from(graphEvents)
      .leftJoin(
        accounts,
        sql`${graphEvents.actorType} = 'user' AND ${graphEvents.actorId}::text = ${accounts.id}::text`,
      )
      .where(inArray(graphEvents.inquiryId, inquiryIds))
  }

  const enrichmentInputs: InquiryEnrichmentInput[] = rows.map((row) => ({
    id: row.id,
    updatedAt: row.updatedAt,
  }))

  const enrichmentMap = enrichInquiryRows({
    inquiries: enrichmentInputs,
    nodes: nodeRows,
    edges: edgeRows,
    events: eventRows,
  })

  const enriched = rows.map((row) => {
    const e = enrichmentMap.get(row.id)
    return {
      id: row.id,
      text: row.text,
      channel: row.channel,
      sourceApp: row.sourceApp,
      serviceAccountLabel: row.serviceAccountLabel,
      status: row.status,
      confidence: row.confidence ? Number(row.confidence) : null,
      workspaceId: row.workspaceId,
      workspaceName: workspaceNameMap.get(row.workspaceId) ?? null,
      evidenceCount: e?.evidenceCount ?? 0,
      truthCount: e?.truthCount ?? 0,
      manualEditCount: e?.manualEditCount ?? 0,
      hasDisputed: e?.hasDisputed ?? false,
      hasContradicted: e?.hasContradicted ?? false,
      hasNeedsReview: e?.hasNeedsReview ?? false,
      isAnswerStale: e?.isAnswerStale ?? false,
      lastModifiedAt: e?.lastModifiedAt ?? row.updatedAt?.toISOString() ?? null,
      lastModifiedByEmail: e?.lastModifiedByEmail ?? null,
      createdAt: row.createdAt?.toISOString() ?? null,
      updatedAt: row.updatedAt?.toISOString() ?? null,
    }
  })

  const filtered = flag === 'stale' ? enriched.filter((r) => r.isAnswerStale) : enriched
  const total = flag === 'stale' ? filtered.length : totalRow?.count ?? 0

  return (
    <div className="space-y-12">
      <header>
        <p className="font-mono text-[11px] uppercase tracking-[0.3em] text-cream-dim">Inquiries</p>
        <h1 className="mt-5 text-5xl font-bold tracking-[-0.03em] leading-[1.02] text-cream-bright">
          Inquiry history
        </h1>
        <p className="mt-4 text-sm text-cream-gray">
          Evidence-backed query history across API, MCP, SDK, and dashboard.
        </p>
      </header>

      <InquiryTable
        rows={filtered}
        total={total}
        page={page}
        limit={limit}
        filters={{
          q: sp.q,
          channel: sp.channel,
          status: sp.status,
          flag,
          sourceApp: sp.sourceApp,
          actorId: sp.actorId,
          workspaceId: sp.workspaceId,
          confidence,
          datePreset,
          dateFrom: sp.dateFrom,
          dateTo: sp.dateTo,
          archived: includeArchived,
        }}
        workspaces={userWorkspaces}
        distinctSourceApps={distinctSourceApps}
        distinctActors={distinctActors}
      />
    </div>
  )
}
