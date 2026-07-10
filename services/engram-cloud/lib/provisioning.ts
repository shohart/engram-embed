import { eq, and, isNull } from 'drizzle-orm'
import { getDb, accounts, subscriptions, workspaces, apiKeys } from './db'
import { generateApiKey } from './keys'
import type { Plan } from './plans'

export type Account = typeof accounts.$inferSelect
export type Workspace = typeof workspaces.$inferSelect
export type Subscription = typeof subscriptions.$inferSelect

export interface ProvisionOpts {
  email: string
  stripeCustomerId: string
  stripeSubscriptionId: string
  stripePriceId: string
  plan: Plan
  trialEnd?: Date
  currentPeriodStart?: Date
  currentPeriodEnd?: Date
}

export interface ProvisionResult {
  account: Account
  workspace: Workspace
  subscription: Subscription
  /** Raw API key — available ONCE. Must be surfaced to user immediately. */
  apiKey: string
  isNew: boolean
}

/**
 * Provision (or re-provision) an account after Stripe checkout completes.
 *
 * Idempotent: safe to call multiple times for the same checkout.
 * On conflict, existing records are updated rather than duplicated.
 */
export async function provisionAccount(opts: ProvisionOpts): Promise<ProvisionResult> {
  const db = getDb()

  // 1. Upsert account by email
  const [account] = await db
    .insert(accounts)
    .values({
      email: opts.email,
      stripeCustomerId: opts.stripeCustomerId,
    })
    .onConflictDoUpdate({
      target: accounts.email,
      set: {
        stripeCustomerId: opts.stripeCustomerId,
        updatedAt: new Date(),
      },
    })
    .returning()

  // 2. Upsert subscription
  const [subscription] = await db
    .insert(subscriptions)
    .values({
      accountId: account.id,
      stripeSubscriptionId: opts.stripeSubscriptionId,
      stripePriceId: opts.stripePriceId,
      plan: opts.plan,
      status: opts.trialEnd ? 'trialing' : 'active',
      trialEnd: opts.trialEnd ?? null,
      currentPeriodStart: opts.currentPeriodStart ?? new Date(),
      currentPeriodEnd: opts.currentPeriodEnd ?? null,
    })
    .onConflictDoUpdate({
      target: subscriptions.stripeSubscriptionId,
      set: {
        stripePriceId: opts.stripePriceId,
        plan: opts.plan,
        status: opts.trialEnd ? 'trialing' : 'active',
        trialEnd: opts.trialEnd ?? null,
        currentPeriodStart: opts.currentPeriodStart ?? undefined,
        currentPeriodEnd: opts.currentPeriodEnd ?? undefined,
        updatedAt: new Date(),
      },
    })
    .returning()

  // 3. Check if a default workspace already exists
  const existingWorkspaces = await db
    .select()
    .from(workspaces)
    .where(eq(workspaces.accountId, account.id))
    .limit(1)

  let workspace: Workspace
  let isNew = false

  if (existingWorkspaces.length > 0) {
    workspace = existingWorkspaces[0]
  } else {
    isNew = true
    const slug = generateWorkspaceSlug(opts.email)
    const qdrantCollection = `ws_${account.id.replace(/-/g, '')}`

    const [created] = await db
      .insert(workspaces)
      .values({
        accountId: account.id,
        name: 'Default',
        slug,
        qdrantCollection,
      })
      .onConflictDoUpdate({
        target: workspaces.slug,
        set: {
          accountId: account.id,
          updatedAt: new Date(),
        },
      })
      .returning()

    workspace = created
  }

  // 4. Generate API key (always create a fresh key on provisioning)
  const { key, hash, prefix } = generateApiKey('live')

  await db.insert(apiKeys).values({
    workspaceId: workspace.id,
    prefix,
    hash,
    name: 'Default',
  })

  // 5. Return — raw key is returned here ONCE, then discarded
  return { account, workspace, subscription, apiKey: key, isNew }
}

/**
 * Ensure a default workspace exists for this account. Idempotent.
 *
 * Trial/invite accounts are created without going through Stripe checkout, so
 * `provisionAccount` never runs for them. Call this on first dashboard visit
 * to lazily create their allocated workspace + API key.
 */
export async function ensureDefaultWorkspace(
  accountId: string,
  email: string
): Promise<Workspace> {
  const db = getDb()

  const existing = await db
    .select()
    .from(workspaces)
    .where(eq(workspaces.accountId, accountId))
    .limit(1)
  if (existing.length > 0) return existing[0]

  const slug = generateWorkspaceSlug(email)
  const qdrantCollection = `ws_${accountId.replace(/-/g, '')}`

  const [created] = await db
    .insert(workspaces)
    .values({ accountId, name: 'Default', slug, qdrantCollection })
    .onConflictDoUpdate({
      target: workspaces.slug,
      set: { accountId, updatedAt: new Date() },
    })
    .returning()

  const { hash, prefix } = generateApiKey('live')
  await db.insert(apiKeys).values({
    workspaceId: created.id,
    prefix,
    hash,
    name: 'Default',
  })

  return created
}

/**
 * Rotate an API key for a workspace.
 * Revokes the old key and generates a new one.
 * Returns the new raw key — must be surfaced to user immediately.
 */
export async function rotateApiKey(
  workspaceId: string
): Promise<{ apiKey: string; prefix: string }> {
  const db = getDb()

  // Revoke all existing active keys for this workspace.
  // AUTH2 — set BOTH revoked_at AND status='revoked'. The auth lookup in
  // services/engram-api filters on `status = 'active'`, so setting only
  // revoked_at would still leave the row matched at the SQL level (it'd be
  // caught by a post-check, but defense-in-depth wants a clean filter).
  await db
    .update(apiKeys)
    .set({ revokedAt: new Date(), status: 'revoked' })
    .where(and(eq(apiKeys.workspaceId, workspaceId), isNull(apiKeys.revokedAt)))

  // Generate new key
  const { key, hash, prefix } = generateApiKey('live')

  await db.insert(apiKeys).values({
    workspaceId,
    prefix,
    hash,
    name: 'Default',
  })

  return { apiKey: key, prefix }
}

/**
 * Update subscription status from Stripe webhook events.
 */
export async function updateSubscriptionStatus(
  stripeSubscriptionId: string,
  updates: Partial<{
    plan: Plan
    status: string
    stripePriceId: string
    trialEnd: Date | null
    currentPeriodStart: Date
    currentPeriodEnd: Date
    canceledAt: Date | null
    /** T-P2-02 — set on past_due transitions; NULL to clear. */
    pastDueSince: Date | null
  }>
): Promise<void> {
  const db = getDb()

  await db
    .update(subscriptions)
    .set({ ...updates, updatedAt: new Date() })
    .where(eq(subscriptions.stripeSubscriptionId, stripeSubscriptionId))
}

// ── Internal helpers ──────────────────────────────────────────────────────────

function generateWorkspaceSlug(email: string): string {
  const base = email
    .split('@')[0]
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 40)

  const suffix = Math.random().toString(36).slice(2, 6)
  return `${base}-${suffix}`
}
