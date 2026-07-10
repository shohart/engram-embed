import { eq, and, isNull, desc, inArray } from 'drizzle-orm'
import Link from 'next/link'
import { requireUser } from '@/lib/auth/user'
import { ArrowRight, Database, Zap, FileText, Server, PartyPopper } from 'lucide-react'
import { getDb, accounts, subscriptions, workspaces, apiKeys, usage } from '@/lib/db'
import { ensureDefaultWorkspace } from '@/lib/provisioning'
import { PLANS } from '@/lib/plans'
import { WorkspaceCard } from '@/components/workspace-card'
import { UsageBar } from '@/components/usage-bar'

interface DashboardPageProps {
  searchParams: Promise<{ checkout?: string }>
}

export default async function DashboardPage({ searchParams }: DashboardPageProps) {
  const user = await requireUser()
  const email = user.email
  const sp = await searchParams

  const db = getDb()

  const [account] = await db
    .select()
    .from(accounts)
    .where(eq(accounts.email, email))
    .limit(1)

  const subscription = account
    ? await db
        .select()
        .from(subscriptions)
        .where(eq(subscriptions.accountId, account.id))
        .limit(1)
        .then((r) => r[0] ?? null)
    : null

  const plan = (subscription?.plan ?? 'trial') as keyof typeof PLANS
  const planConfig = PLANS[plan]

  if (account && subscription) {
    await ensureDefaultWorkspace(account.id, email)
  }

  const userWorkspaces = account
    ? await db.select().from(workspaces).where(eq(workspaces.accountId, account.id))
    : []

  const now = new Date()
  const period = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`

  const usageByWorkspace: Record<string, { memoryOps: number; storageBytes: number; period: string }> = {}
  for (const ws of userWorkspaces) {
    const [usageRow] = await db
      .select()
      .from(usage)
      .where(eq(usage.workspaceId, ws.id))
      .limit(1)
    usageByWorkspace[ws.id] = usageRow
      ? { memoryOps: usageRow.memoryOps, storageBytes: usageRow.storageBytes, period: usageRow.period }
      : { memoryOps: 0, storageBytes: 0, period }
  }

  const totalOps = Object.values(usageByWorkspace).reduce((sum, u) => sum + u.memoryOps, 0)

  const keyPrefixByWorkspace: Record<string, string | null> = {}
  if (userWorkspaces.length > 0) {
    const wsIds = userWorkspaces.map((ws) => ws.id)
    const keyRows = await db
      .select({ workspaceId: apiKeys.workspaceId, prefix: apiKeys.prefix })
      .from(apiKeys)
      .where(and(inArray(apiKeys.workspaceId, wsIds), isNull(apiKeys.revokedAt)))
      .orderBy(desc(apiKeys.createdAt))
    for (const row of keyRows) {
      if (!keyPrefixByWorkspace[row.workspaceId]) {
        keyPrefixByWorkspace[row.workspaceId] = row.prefix
      }
    }
  }

  const checkoutSuccess = sp.checkout === 'success'
  const isTrialing = subscription?.status === 'trialing'
  const trialDaysLeft = subscription?.trialEnd
    ? Math.max(0, Math.ceil((new Date(subscription.trialEnd).getTime() - Date.now()) / (1000 * 60 * 60 * 24)))
    : null

  return (
    <div className="space-y-20">
      {isTrialing && trialDaysLeft !== null && !checkoutSuccess && (
        <div className="flex items-center justify-between gap-4 border border-c-red/30 bg-c-red/5 p-4">
          <p className="text-sm text-cream">
            <span className="font-mono text-[11px] font-semibold uppercase tracking-[0.2em] text-c-red">
              {trialDaysLeft === 0 ? 'Trial ends today' : `${trialDaysLeft} day${trialDaysLeft !== 1 ? 's' : ''} left in trial`}
            </span>
            <span className="ml-3 text-cream-gray">— upgrade to keep your workspace.</span>
          </p>
          <Link
            href="/dashboard/billing"
            className="shrink-0 border border-c-red px-4 py-2 font-mono text-[11px] font-semibold uppercase tracking-[0.1em] text-c-red transition-colors hover:bg-c-red hover:text-background"
          >
            Upgrade
          </Link>
        </div>
      )}

      {checkoutSuccess && (
        <div className="flex items-start gap-3 border border-mint/30 bg-mint/5 p-4">
          <PartyPopper className="mt-0.5 h-5 w-5 shrink-0 text-mint" />
          <div>
            <p className="text-base font-semibold text-cream-bright">Account ready</p>
            <p className="mt-1 text-sm text-cream-gray">
              API key sent to <span className="text-cream-bright">{email}</span> — shown only once in that email.
            </p>
          </div>
        </div>
      )}

      <header>
        <p className="font-mono text-[11px] uppercase tracking-[0.3em] text-cream-dim">Welcome back</p>
        <h1 className="mt-5 text-6xl font-bold tracking-[-0.03em] leading-[1.02] text-cream-bright">
          {email.split('@')[0]}
        </h1>
        <p className="mt-5 text-sm text-cream-gray">
          {userWorkspaces.length} workspace{userWorkspaces.length !== 1 ? 's' : ''}
          {' · '}
          <span className="text-mint">{planConfig.name}</span> plan
        </p>
      </header>

      <section className="grid gap-0 border border-border sm:grid-cols-3">
        <div className="border-b border-border p-6 sm:border-b-0 sm:border-r">
          <div className="flex items-center gap-2 font-mono text-[11px] uppercase tracking-[0.2em] text-cream-dim">
            <Database className="h-3.5 w-3.5" />
            Workspaces
          </div>
          <div className="mt-4 flex items-baseline gap-2 text-cream-bright">
            <span className="text-4xl font-bold tracking-[-0.02em]">{userWorkspaces.length}</span>
            <span className="text-lg text-cream-dim">
              / {planConfig.workspaces === Infinity ? '∞' : planConfig.workspaces}
            </span>
          </div>
        </div>

        <div className="border-b border-border p-6 sm:border-b-0 sm:border-r">
          <div className="flex items-center gap-2 font-mono text-[11px] uppercase tracking-[0.2em] text-cream-dim">
            <Zap className="h-3.5 w-3.5" />
            Memory ops · this month
          </div>
          <div className="mt-4 text-4xl font-bold tracking-[-0.02em] text-cream-bright">
            {totalOps.toLocaleString()}
          </div>
          <div className="mt-4">
            <UsageBar used={totalOps} limit={planConfig.memoryOps} />
          </div>
        </div>

        <div className="p-6">
          <div className="flex items-center gap-2 font-mono text-[11px] uppercase tracking-[0.2em] text-cream-dim">
            <Server className="h-3.5 w-3.5" />
            Plan
          </div>
          <div className="mt-4">
            <span className="inline-flex items-center bg-mint/15 px-3 py-1 font-mono text-[11px] font-semibold uppercase tracking-[0.12em] text-mint">
              {planConfig.name}
            </span>
          </div>
          <Link
            href="/dashboard/billing"
            className="mt-5 inline-flex items-center gap-1.5 text-sm text-cream-gray transition-colors hover:text-mint"
          >
            Manage plan <ArrowRight className="h-3.5 w-3.5" />
          </Link>
        </div>
      </section>

      <section>
        <div className="mb-8 flex items-baseline justify-between gap-4">
          <div>
            <p className="font-mono text-[11px] uppercase tracking-[0.3em] text-cream-dim">Workspaces</p>
            <h2 className="mt-3 text-3xl font-bold tracking-[-0.02em] text-cream-bright">
              Your workspaces
            </h2>
          </div>
          {userWorkspaces.length > 0 && (
            <Link
              href="/dashboard/workspaces"
              className="whitespace-nowrap font-mono text-[11px] uppercase tracking-[0.2em] text-cream-gray transition-colors hover:text-mint"
            >
              View all →
            </Link>
          )}
        </div>

        {userWorkspaces.length === 0 ? (
          <div className="border border-dashed border-border p-12 text-center">
            <Database className="mx-auto h-8 w-8 text-cream-dim" />
            <p className="mt-4 text-sm text-cream-gray">No workspaces yet.</p>
            <p className="mt-1 text-sm text-cream-dim">Complete a checkout to provision your first workspace.</p>
            <Link
              href="/dashboard/billing"
              className="mt-6 inline-flex items-center gap-2 bg-mint px-7 py-3 font-mono text-[11px] font-semibold uppercase tracking-[0.1em] text-background transition-colors hover:bg-mint-bright"
            >
              Choose a plan <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </div>
        ) : (
          <div className="grid gap-4 sm:grid-cols-2">
            {userWorkspaces.slice(0, 4).map((ws) => (
              <WorkspaceCard
                key={ws.id}
                id={ws.id}
                name={ws.name}
                slug={ws.slug}
                keyPrefix={keyPrefixByWorkspace[ws.id] ?? null}
                usage={usageByWorkspace[ws.id]}
                opsLimit={planConfig.memoryOps}
                createdAt={ws.createdAt}
              />
            ))}
          </div>
        )}
      </section>

      <section>
        <p className="font-mono text-[11px] uppercase tracking-[0.3em] text-cream-dim">Quick links</p>
        <div className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {[
            {
              href: "https://docs.cartisien.com",
              label: 'API reference',
              description: 'REST API docs, auth, endpoints',
              icon: FileText,
              external: true,
            },
            {
              href: '/dashboard/workspaces',
              label: 'MCP config',
              description: 'Connect Claude or Cursor to your workspace',
              icon: Server,
              external: false,
            },
            {
              href: '/dashboard/billing',
              label: 'Upgrade plan',
              description: 'More ops, workspaces, and seats',
              icon: Zap,
              external: false,
            },
          ].map(({ href, label, description, icon: Icon, external }) => (
            <Link
              key={href}
              href={href}
              target={external ? '_blank' : undefined}
              rel={external ? 'noopener noreferrer' : undefined}
              className="group flex items-start gap-4 border border-border bg-overlay-1/[0.03] p-5 transition-all hover:border-mint/40 hover:bg-overlay-1/[0.06]"
            >
              <div className="flex h-10 w-10 shrink-0 items-center justify-center border border-border bg-background group-hover:border-mint/40">
                <Icon className="h-4 w-4 text-cream-gray group-hover:text-mint" />
              </div>
              <div className="min-w-0">
                <p className="text-sm font-semibold text-cream-bright">{label}</p>
                <p className="mt-1 text-sm text-cream-gray">{description}</p>
              </div>
            </Link>
          ))}
        </div>
      </section>
    </div>
  )
}
