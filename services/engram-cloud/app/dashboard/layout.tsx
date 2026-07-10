import Link from 'next/link'
import { eq } from 'drizzle-orm'
import { requireUser } from '@/lib/auth/user'
import {
  accounts,
  accountWorkspaceRoles,
  getDb,
  workspaces,
} from '@/lib/db'
import { countReviewItems } from '@/lib/review-queue'
import DashboardNav from '@/components/dashboard-nav'

const NAV_LINKS = [
  { href: '/dashboard', label: 'Overview' },
  { href: '/dashboard/workspaces', label: 'Workspaces' },
  { href: '/dashboard/inquiries', label: 'Inquiries' },
  { href: '/dashboard/review', label: 'Review', badge: true },
  { href: '/dashboard/billing', label: 'Billing' },
] as const

export default async function DashboardLayout({
  children,
}: {
  children: React.ReactNode
}) {
  const user = await requireUser()

  // Compute the review-queue badge count once per render. This is the only
  // surface that needs it, so we do it here rather than in a shared hook
  // or context — keeps SSR layout pages dependency-free.
  const db = getDb()
  const [account] = await db
    .select()
    .from(accounts)
    .where(eq(accounts.email, user.email))
    .limit(1)

  let reviewCount = 0
  if (account) {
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
    reviewCount = await countReviewItems(db, wsIds)
  }

  return (
    <div className="min-h-screen bg-background text-cream">
      <nav className="sticky top-0 z-40 border-b border-border bg-background/95 backdrop-blur-sm">
        <div className="relative mx-auto flex max-w-6xl items-center justify-between px-4 py-4 sm:px-6 lg:px-8 lg:py-5">
          <Link
            href="/dashboard"
            className="font-display text-[18px] font-bold uppercase tracking-[0.4em] text-cream-bright transition-colors hover:text-mint sm:text-[22px] sm:tracking-[0.5em]"
          >
            CARTISIEN
          </Link>
          <DashboardNav
            links={[...NAV_LINKS]}
            reviewCount={reviewCount}
            userEmail={user.email}
          />
        </div>
      </nav>

      <main className="mx-auto max-w-6xl px-4 py-8 sm:px-6 sm:py-12 lg:px-8 lg:py-16">{children}</main>
    </div>
  )
}
