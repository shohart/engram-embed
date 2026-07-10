import { eq } from 'drizzle-orm'
import { ShieldAlert } from 'lucide-react'
import { requireUser } from '@/lib/auth/user'
import {
  accounts,
  accountWorkspaceRoles,
  getDb,
  workspaces,
} from '@/lib/db'
import { fetchReviewItems, type FlagType } from '@/lib/review-queue'
import { can } from '@/lib/auth/permissions'
import { ReviewQueue } from '@/components/review-queue'
import type { Metadata } from 'next'

export const metadata: Metadata = { title: 'Review queue' }

const VALID_FLAG_FILTERS: FlagType[] = [
  'disputed_claim',
  'disputed_edge',
  'needs_review_edge',
  'stale_answer',
  'contradicted_claim',
]

interface Props {
  searchParams: Promise<{ flag?: string; page?: string }>
}

export default async function ReviewQueuePage({ searchParams }: Props) {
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

  // Reachable workspace set = owned workspaces ∪ explicit memberships. The
  // existing inquiry-list page only checks ownership; for the review queue
  // we include memberships per the Phase 6c spec.
  const ownedRows = await db
    .select({ id: workspaces.id })
    .from(workspaces)
    .where(eq(workspaces.accountId, account.id))
  const memberRows = await db
    .select({ id: accountWorkspaceRoles.workspaceId })
    .from(accountWorkspaceRoles)
    .where(eq(accountWorkspaceRoles.accountId, account.id))
  const wsIds = Array.from(
    new Set<string>([
      ...ownedRows.map((r) => r.id),
      ...memberRows.map((r) => r.id),
    ]),
  )

  if (wsIds.length === 0) {
    return (
      <div className="space-y-12">
        <header>
          <p className="font-mono text-[11px] uppercase tracking-[0.3em] text-cream-dim">
            Review queue
          </p>
          <h1 className="mt-5 text-5xl font-bold tracking-[-0.03em] leading-[1.02] text-cream-bright">
            Flagged items
          </h1>
        </header>
        <div className="border border-dashed border-border p-12 text-center">
          <ShieldAlert className="mx-auto h-10 w-10 text-cream-dim" />
          <p className="mt-4 text-sm text-cream-gray">No workspaces yet.</p>
          <p className="mt-1 text-sm text-cream-dim">
            Once you own or join a workspace, items needing review will land here.
          </p>
        </div>
      </div>
    )
  }

  const flagFilter = VALID_FLAG_FILTERS.includes(sp.flag as FlagType)
    ? (sp.flag as FlagType)
    : null

  const allItems = await fetchReviewItems(db, wsIds)
  const filtered = flagFilter
    ? allItems.filter((i) => i.flagType === flagFilter)
    : allItems

  const limit = 50
  const page = Math.max(1, Number(sp.page ?? '1'))
  const offset = (page - 1) * limit
  const pageItems = filtered.slice(offset, offset + limit)

  // Resolve permission per workspace — pre-compute so the client can hide
  // "Mark resolved" for rows the user can't act on. Cheap: typically a
  // handful of workspaces per user.
  const canResolveByWorkspace: Record<string, boolean> = {}
  for (const id of wsIds) {
    canResolveByWorkspace[id] = await can(
      account.id,
      id,
      'review.queue.manage',
    )
  }

  // Counts per flag type for the filter chip badges. Computed off the
  // unfiltered list so chips always reflect the full queue, not the
  // current view.
  const counts: Record<FlagType | 'all', number> = {
    all: allItems.length,
    disputed_claim: 0,
    disputed_edge: 0,
    needs_review_edge: 0,
    stale_answer: 0,
    contradicted_claim: 0,
  }
  for (const i of allItems) counts[i.flagType] += 1

  return (
    <div className="space-y-12">
      <header>
        <p className="font-mono text-[11px] uppercase tracking-[0.3em] text-cream-dim">
          Review queue
        </p>
        <h1 className="mt-5 text-5xl font-bold tracking-[-0.03em] leading-[1.02] text-cream-bright">
          Flagged items
        </h1>
        <p className="mt-4 text-sm text-cream-gray">
          Disputed claims, contradicted edges, items needing review, and stale
          answers across every workspace you can reach.
        </p>
      </header>

      <ReviewQueue
        items={pageItems}
        total={filtered.length}
        page={page}
        limit={limit}
        flagFilter={flagFilter}
        counts={counts}
        canResolveByWorkspace={canResolveByWorkspace}
      />
    </div>
  )
}
