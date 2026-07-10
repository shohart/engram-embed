import { eq } from 'drizzle-orm'
import { Database } from 'lucide-react'
import { requireUser } from '@/lib/auth/user'
import { getDb, accounts, subscriptions, workspaces, apiKeys, usage } from '@/lib/db'
import { ensureDefaultWorkspace } from '@/lib/provisioning'
import { PLANS } from '@/lib/plans'
import { WorkspaceCard } from '@/components/workspace-card'
import { createDefaultWorkspaceAction } from './actions'
import type { Metadata } from 'next'

export const metadata: Metadata = { title: 'Workspaces' }

export default async function WorkspacesPage() {
  const user = await requireUser()
  const email = user.email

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

  // Auto-provision the default workspace for any account on first visit.
  // Previously gated on `subscription`, which left trial/invited accounts
  // (no subscription row) with zero workspaces and a no-op Create button.
  if (account) {
    await ensureDefaultWorkspace(account.id, email)
  }

  const userWorkspaces = account
    ? await db.select().from(workspaces).where(eq(workspaces.accountId, account.id))
    : []

  const now = new Date()
  const period = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`

  const enriched = await Promise.all(
    userWorkspaces.map(async (ws) => {
      const [activeKey] = await db
        .select({ prefix: apiKeys.prefix })
        .from(apiKeys)
        .where(eq(apiKeys.workspaceId, ws.id))
        .limit(1)

      const [usageRow] = await db
        .select()
        .from(usage)
        .where(eq(usage.workspaceId, ws.id))
        .limit(1)

      return {
        ...ws,
        keyPrefix: activeKey?.prefix ?? null,
        usage: usageRow
          ? { memoryOps: usageRow.memoryOps, storageBytes: usageRow.storageBytes, period: usageRow.period }
          : { memoryOps: 0, storageBytes: 0, period },
      }
    })
  )

  return (
    <div className="space-y-12">
      <header>
        <p className="font-mono text-[11px] uppercase tracking-[0.3em] text-cream-dim">Workspaces</p>
        <h1 className="mt-5 text-5xl font-bold tracking-[-0.03em] leading-[1.02] text-cream-bright">
          All workspaces
        </h1>
        <p className="mt-4 text-sm text-cream-gray">
          {userWorkspaces.length} / {planConfig.workspaces === Infinity ? '∞' : planConfig.workspaces} used
        </p>
      </header>

      {enriched.length === 0 ? (
        <div className="border border-dashed border-border p-12 text-center">
          <Database className="mx-auto h-10 w-10 text-cream-dim" />
          <p className="mt-4 text-sm text-cream-gray">No workspaces yet.</p>
          <p className="mt-1 text-sm text-cream-dim">
            Your {planConfig.name} plan includes{' '}
            {planConfig.workspaces === Infinity ? 'unlimited' : planConfig.workspaces} workspace
            {planConfig.workspaces !== 1 ? 's' : ''}.
          </p>
          <form action={createDefaultWorkspaceAction} className="mt-6">
            <button
              type="submit"
              className="inline-flex items-center gap-2 bg-mint px-7 py-3 font-mono text-[11px] font-semibold uppercase tracking-[0.1em] text-background transition-colors hover:bg-mint-bright"
            >
              Create workspace
            </button>
          </form>
        </div>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2">
          {enriched.map((ws) => (
            <WorkspaceCard
              key={ws.id}
              id={ws.id}
              name={ws.name}
              slug={ws.slug}
              keyPrefix={ws.keyPrefix}
              usage={ws.usage}
              opsLimit={planConfig.memoryOps}
              createdAt={ws.createdAt}
            />
          ))}
        </div>
      )}
    </div>
  )
}
