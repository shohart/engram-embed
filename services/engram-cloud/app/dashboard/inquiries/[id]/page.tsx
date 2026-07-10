import { eq, desc, sql } from 'drizzle-orm'
import { notFound } from 'next/navigation'
import Link from 'next/link'
import { ArrowLeft } from 'lucide-react'
import { requireUser } from '@/lib/auth/user'
import { getWorkspaceRole } from '@/lib/auth/permissions'
import {
  getDb,
  accounts,
  workspaces,
  inquiries,
  graphNodes,
  graphEdges,
  graphEvents,
  graphLayouts,
  accountWorkspaceRoles,
} from '@/lib/db'
import { InquiryDetail } from './inquiry-detail'
import type { Metadata } from 'next'

export const metadata: Metadata = { title: 'Inquiry Detail' }

// RFC 4122 UUID shape check. Postgres rejects malformed UUIDs at the query
// layer (22P02), which would otherwise surface as an empty page body. Bail
// to notFound() before we hit the DB.
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

interface Props {
  params: Promise<{ id: string }>
}

export default async function InquiryDetailPage({ params }: Props) {
  const { id } = await params
  if (!UUID_RE.test(id)) notFound()
  const user = await requireUser()
  const db = getDb()

  const [account] = await db
    .select()
    .from(accounts)
    .where(eq(accounts.email, user.email))
    .limit(1)

  if (!account) notFound()

  // Workspaces the user can reach: ones they own + ones they have a role
  // membership row for. Same union as requireInquiryOwner — keeps page-view
  // reachability consistent with API authorization.
  const ownedWsIds = (
    await db.select({ id: workspaces.id }).from(workspaces).where(eq(workspaces.accountId, account.id))
  ).map((w) => w.id)
  const memberWsIds = (
    await db
      .select({ id: accountWorkspaceRoles.workspaceId })
      .from(accountWorkspaceRoles)
      .where(eq(accountWorkspaceRoles.accountId, account.id))
  ).map((r) => r.id)
  const userWsIds = Array.from(new Set([...ownedWsIds, ...memberWsIds]))

  const [inquiry] = await db
    .select()
    .from(inquiries)
    .where(eq(inquiries.id, id))
    .limit(1)

  if (!inquiry || !userWsIds.includes(inquiry.workspaceId)) notFound()

  // The viewer's role on this inquiry's workspace. Defaults to 'viewer' if
  // somehow nullable (shouldn't be reachable: the membership check above
  // would have already 404'd). Owners get 'admin' via the compat path.
  const viewerRole = (await getWorkspaceRole(account.id, inquiry.workspaceId)) ?? 'viewer'

  const nodes = await db.select().from(graphNodes).where(eq(graphNodes.inquiryId, id))
  const edges = await db.select().from(graphEdges).where(eq(graphEdges.inquiryId, id))
  const events = await db
    .select({
      id: graphEvents.id,
      inquiryId: graphEvents.inquiryId,
      actorId: graphEvents.actorId,
      actorType: graphEvents.actorType,
      action: graphEvents.action,
      nodeId: graphEvents.nodeId,
      edgeId: graphEvents.edgeId,
      before: graphEvents.before,
      after: graphEvents.after,
      reason: graphEvents.reason,
      version: graphEvents.version,
      createdAt: graphEvents.createdAt,
      actorEmail: accounts.email,
    })
    .from(graphEvents)
    .leftJoin(
      accounts,
      sql`${graphEvents.actorType} = 'user' AND ${graphEvents.actorId}::text = ${accounts.id}::text`,
    )
    .where(eq(graphEvents.inquiryId, id))
    .orderBy(desc(graphEvents.createdAt))
    .limit(50)
  const [layout] = await db.select().from(graphLayouts).where(eq(graphLayouts.inquiryId, id)).limit(1)

  const serializedInquiry = {
    ...inquiry,
    confidence: inquiry.confidence ? Number(inquiry.confidence) : null,
    createdAt: inquiry.createdAt?.toISOString() ?? null,
    updatedAt: inquiry.updatedAt?.toISOString() ?? null,
  }

  const serializedNodes = nodes.map((n) => ({
    ...n,
    confidence: n.confidence ? Number(n.confidence) : null,
    metadata: (n.metadata ?? {}) as Record<string, unknown>,
    createdAt: n.createdAt?.toISOString() ?? null,
    updatedAt: n.updatedAt?.toISOString() ?? null,
  }))

  const serializedEdges = edges.map((e) => ({
    ...e,
    confidence: e.confidence ? Number(e.confidence) : null,
    metadata: (e.metadata ?? {}) as Record<string, unknown>,
    createdAt: e.createdAt?.toISOString() ?? null,
    updatedAt: e.updatedAt?.toISOString() ?? null,
  }))

  const serializedEvents = events.map((e) => ({
    ...e,
    before: (e.before ?? null) as Record<string, unknown> | null,
    after: (e.after ?? null) as Record<string, unknown> | null,
    createdAt: e.createdAt?.toISOString() ?? null,
  }))

  // Derive answer staleness: an answer is stale if any semantic mutation
  // occurred after the answer node's updatedAt (or the most recent
  // answer_regenerated event, whichever is later). Layout changes don't
  // count. Per PRD addendum §2.
  const SEMANTIC_ACTIONS = new Set([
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
  ])
  const answerNode = nodes.find((n) => n.type === 'answer')
  let isAnswerStale = false
  if (answerNode) {
    const answerEvents = events.filter((e) => e.action === 'answer_regenerated')
    const latestRegenerationAt =
      answerEvents.length > 0
        ? Math.max(...answerEvents.map((e) => e.createdAt?.getTime() ?? 0))
        : 0
    const answerBaselineAt = Math.max(
      answerNode.updatedAt?.getTime() ?? 0,
      latestRegenerationAt,
    )
    isAnswerStale = events.some(
      (e) =>
        SEMANTIC_ACTIONS.has(e.action) &&
        (e.createdAt?.getTime() ?? 0) > answerBaselineAt,
    )
  }

  const serializedLayout = layout
    ? {
        nodePositions: (layout.nodePositions ?? {}) as Record<string, { x: number; y: number }>,
        zoom: layout.zoom ? Number(layout.zoom) : 1,
        panX: layout.panX ? Number(layout.panX) : 0,
        panY: layout.panY ? Number(layout.panY) : 0,
      }
    : null

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-background">
      <div className="flex shrink-0 items-center gap-3 border-b border-border px-6 py-3">
        <Link
          href="/dashboard/inquiries"
          className="flex h-8 w-8 items-center justify-center border border-border text-cream-dim transition-colors hover:border-mint/40 hover:text-mint"
        >
          <ArrowLeft className="h-4 w-4" />
        </Link>
        <div>
          <p className="font-mono text-[11px] uppercase tracking-[0.3em] text-cream-dim">Inquiry</p>
          <p className="mt-0.5 font-mono text-[11px] text-cream-dim">{id.slice(0, 8)}</p>
        </div>
      </div>

      <div className="flex-1 min-h-0">
        <InquiryDetail
          inquiry={serializedInquiry}
          nodes={serializedNodes}
          edges={serializedEdges}
          events={serializedEvents}
          layout={serializedLayout}
          isAnswerStale={isAnswerStale}
          viewerRole={viewerRole}
        />
      </div>
    </div>
  )
}
