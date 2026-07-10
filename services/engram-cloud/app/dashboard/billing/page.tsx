import { eq } from 'drizzle-orm'
import { CreditCard, Check } from 'lucide-react'
import { requireUser } from '@/lib/auth/user'
import { getDb, accounts, subscriptions, workspaces, usage } from '@/lib/db'
import { PLANS, formatOps, type Plan } from '@/lib/plans'
import { UsageBar } from '@/components/usage-bar'
import { ManageBillingButton } from './manage-billing-button'
import { UpgradePlanButton } from './upgrade-plan-button'
import type { Metadata } from 'next'

export const metadata: Metadata = { title: 'Billing' }

// T-P2-03 — accept `?plan=<id>` from the marketing CTA round-trip and use it
// to highlight the matching tier card. Auto-trigger Stripe checkout is left
// to a small client-side effect inside UpgradePlanButton so the user still
// sees the comparison grid first.
function pickRequestedPlan(raw: string | string[] | undefined): Plan | null {
  if (typeof raw !== 'string') return null
  if (raw === 'trial' || raw === 'personal' || raw === 'business' || raw === 'custom') return raw
  return null
}

export default async function BillingPage({
  searchParams,
}: {
  searchParams: Promise<{ plan?: string }>
}) {
  const params = await searchParams
  const requestedPlan = pickRequestedPlan(params.plan)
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

  const plan = (subscription?.plan ?? 'trial') as Plan
  const planConfig = PLANS[plan]

  const userWorkspaces = account
    ? await db.select().from(workspaces).where(eq(workspaces.accountId, account.id))
    : []

  let totalOps = 0
  for (const ws of userWorkspaces) {
    const [usageRow] = await db
      .select()
      .from(usage)
      .where(eq(usage.workspaceId, ws.id))
      .limit(1)
    if (usageRow) totalOps += usageRow.memoryOps
  }

  const statusStyles: Record<string, string> = {
    active: 'bg-mint/15 text-mint',
    trialing: 'bg-mint/15 text-mint',
    past_due: 'bg-c-red/15 text-c-red',
    canceled: 'bg-overlay-1/[0.05] text-cream-dim',
  }
  const statusLabel: Record<string, string> = {
    active: 'Active',
    trialing: 'Trial',
    past_due: 'Payment issue',
    canceled: 'Canceled',
  }

  const subStatus = subscription?.status ?? 'trialing'
  const hasStripeAccount = !!account?.stripeCustomerId

  const PLAN_ORDER: Plan[] = ['trial', 'personal', 'business', 'custom']

  return (
    <div className="space-y-16">
      <header>
        <p className="font-mono text-[11px] uppercase tracking-[0.3em] text-cream-dim">Billing</p>
        <h1 className="mt-5 text-5xl font-bold tracking-[-0.03em] leading-[1.02] text-cream-bright">
          Plan &amp; usage
        </h1>
        <p className="mt-4 text-sm text-cream-gray">
          Manage your plan, view usage, and update payment methods.
        </p>
      </header>

      <section>
        <div className="border border-border bg-overlay-1/[0.03] p-6">
          <div className="flex flex-col gap-6 sm:flex-row sm:items-start sm:justify-between">
            <div>
              <div className="flex items-center gap-3 font-mono text-[11px] uppercase tracking-[0.2em] text-cream-dim">
                <CreditCard className="h-3.5 w-3.5" />
                Current plan
              </div>
              <div className="mt-4 flex items-center gap-3">
                <span className="text-3xl font-bold tracking-[-0.02em] text-cream-bright">
                  {planConfig.name}
                </span>
                <span
                  className={`inline-flex items-center px-3 py-1 font-mono text-[11px] font-semibold uppercase tracking-[0.12em] ${
                    statusStyles[subStatus] ?? statusStyles.canceled
                  }`}
                >
                  {statusLabel[subStatus] ?? subStatus}
                </span>
              </div>
              <p className="mt-2 text-sm text-cream-gray">
                {planConfig.price === null
                  ? 'Custom pricing'
                  : planConfig.price === 0
                  ? 'Free'
                  : `$${planConfig.price} / month`}
              </p>
              {subscription?.trialEnd && (
                <p className="mt-2 font-mono text-[11px] font-semibold uppercase tracking-[0.15em] text-c-red">
                  Trial ends{' '}
                  {new Date(subscription.trialEnd).toLocaleDateString('en-US', {
                    month: 'long',
                    day: 'numeric',
                    year: 'numeric',
                  })}
                </p>
              )}
            </div>

            {hasStripeAccount && <ManageBillingButton />}
          </div>
        </div>
      </section>

      <section>
        <h2 className="mb-6 text-2xl font-bold tracking-[-0.02em] text-cream-bright">Usage this month</h2>
        <div className="border border-border bg-overlay-1/[0.03] p-6">
          <UsageBar label="Memory operations" used={totalOps} limit={planConfig.memoryOps} />
          <div className="mt-6 grid gap-6 border-t border-border pt-6 text-sm sm:grid-cols-3">
            <div>
              <p className="font-mono text-[11px] uppercase tracking-[0.2em] text-cream-dim">Workspaces</p>
              <p className="mt-2 text-2xl font-bold tracking-[-0.02em] text-cream-bright">
                {userWorkspaces.length}
                <span className="ml-1 text-base font-normal text-cream-dim">
                  / {planConfig.workspaces === Infinity ? '∞' : planConfig.workspaces}
                </span>
              </p>
            </div>
            <div>
              <p className="font-mono text-[11px] uppercase tracking-[0.2em] text-cream-dim">Ops limit</p>
              <p className="mt-2 text-2xl font-bold tracking-[-0.02em] text-cream-bright">
                {formatOps(planConfig.memoryOps)}
              </p>
            </div>
            <div>
              <p className="font-mono text-[11px] uppercase tracking-[0.2em] text-cream-dim">Seats</p>
              <p className="mt-2 text-2xl font-bold tracking-[-0.02em] text-cream-bright">
                {planConfig.seats === Infinity ? '∞' : planConfig.seats}
              </p>
            </div>
          </div>
        </div>
      </section>

      <section>
        <h2 className="mb-6 text-2xl font-bold tracking-[-0.02em] text-cream-bright">Compare plans</h2>
        <div className="overflow-x-auto border border-border bg-overlay-1/[0.03]">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-border">
                <th className="px-5 py-4 text-left font-mono text-[11px] font-medium uppercase tracking-[0.2em] text-cream-dim">
                  Plan
                </th>
                <th className="px-5 py-4 text-right font-mono text-[11px] font-medium uppercase tracking-[0.2em] text-cream-dim">
                  Price
                </th>
                <th className="px-5 py-4 text-right font-mono text-[11px] font-medium uppercase tracking-[0.2em] text-cream-dim">
                  Workspaces
                </th>
                <th className="px-5 py-4 text-right font-mono text-[11px] font-medium uppercase tracking-[0.2em] text-cream-dim">
                  Ops / mo
                </th>
                <th className="px-5 py-4 text-right"></th>
              </tr>
            </thead>
            <tbody>
              {PLAN_ORDER.map((p) => {
                const config = PLANS[p]
                const isCurrent = p === plan
                // T-P2-03 — highlight the tier the user came from on the
                // marketing landing so they know we caught their click.
                const isRequested = !isCurrent && p === requestedPlan
                const rowClasses = [
                  'border-b border-border last:border-0',
                  isCurrent ? 'bg-mint/5' : '',
                  isRequested ? 'bg-mint/[0.08] outline outline-1 outline-mint/40' : '',
                ].filter(Boolean).join(' ')
                return (
                  <tr key={p} className={rowClasses}>
                    <td className="px-5 py-4">
                      <div className="flex items-center gap-3">
                        <span className="text-base font-semibold tracking-[-0.01em] text-cream-bright">
                          {config.name}
                        </span>
                        {isCurrent && (
                          <span className="inline-flex items-center bg-mint/15 px-2.5 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-[0.12em] text-mint">
                            Current
                          </span>
                        )}
                        {isRequested && (
                          <span className="inline-flex items-center bg-mint/15 px-2.5 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-[0.12em] text-mint">
                            Selected
                          </span>
                        )}
                        {config.popular && !isCurrent && !isRequested && (
                          <span className="inline-flex items-center bg-overlay-1/[0.05] px-2.5 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-[0.12em] text-cream-gray">
                            Popular
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="px-5 py-4 text-right text-cream-bright">
                      {config.price === null
                        ? 'Custom'
                        : config.price === 0
                        ? 'Free'
                        : `$${config.price}/mo`}
                    </td>
                    <td className="px-5 py-4 text-right text-cream-bright">
                      {config.workspaces === Infinity ? '∞' : config.workspaces}
                    </td>
                    <td className="px-5 py-4 text-right text-cream-bright">
                      {formatOps(config.memoryOps)}
                    </td>
                    <td className="px-5 py-4 text-right">
                      {isCurrent ? (
                        <Check className="ml-auto h-4 w-4 text-mint" />
                      ) : p === 'custom' ? (
                        <a
                          href="mailto:hello@cartisien.com?subject=Engram Custom plan"
                          className="font-mono text-[11px] font-semibold uppercase tracking-[0.12em] text-mint transition-colors hover:text-mint-bright"
                        >
                          Contact →
                        </a>
                      ) : config.stripePriceId ? (
                        <UpgradePlanButton plan={p} autoTrigger={p === requestedPlan} />
                      ) : null}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  )
}
