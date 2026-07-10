import type { Context, Next } from 'hono'
import { eq, and, isNull } from 'drizzle-orm'
import { db, apiKeys, workspaces, accounts, subscriptions } from '../db.js'
import { hashKey } from '../lib/keys.js'
import type { AuthContext } from '../types.js'
import { type Plan, normalizePlan } from '../lib/plans.js'

declare module 'hono' {
  interface ContextVariableMap {
    auth: AuthContext
  }
}

function errorJson(
  c: Context,
  status: 401 | 402 | 403,
  error: string,
  message: string,
  extra?: Record<string, unknown>
) {
  return c.json({ error, message, statusCode: status, ...extra }, status)
}

// T-P2-02: configurable grace window before past_due returns 402.
function pastDueGraceDays(): number {
  const raw = Number(process.env.STRIPE_PAST_DUE_GRACE_DAYS)
  if (!Number.isFinite(raw) || raw < 0) return 7
  return raw
}

export async function authMiddleware(c: Context, next: Next) {
  const authHeader = c.req.header('Authorization')
  if (!authHeader?.startsWith('Bearer ')) {
    return errorJson(c, 401, 'unauthorized', 'Missing or invalid Authorization header. Expected: Bearer ek_live_...')
  }

  const rawKey = authHeader.slice(7).trim()
  if (!rawKey.startsWith('ek_')) {
    return errorJson(c, 401, 'unauthorized', 'Invalid API key format.')
  }

  const keyHash = hashKey(rawKey)

  const rows = await db
    .select({
      apiKeyId: apiKeys.id,
      apiKeyStatus: apiKeys.status,
      revokedAt: apiKeys.revokedAt,
      workspaceId: workspaces.id,
      workspaceName: workspaces.name,
      workspaceSlug: workspaces.slug,
      workspaceStatus: workspaces.status,
      accountId: accounts.id,
      plan: subscriptions.plan,
      subStatus: subscriptions.status,
      trialEndsAt: subscriptions.trialEndsAt,
      pastDueSince: subscriptions.pastDueSince,
    })
    .from(apiKeys)
    .innerJoin(workspaces, eq(apiKeys.workspaceId, workspaces.id))
    .innerJoin(accounts, eq(workspaces.accountId, accounts.id))
    .innerJoin(subscriptions, eq(subscriptions.accountId, accounts.id))
    .where(
      and(
        eq(apiKeys.keyHash, keyHash),
        eq(apiKeys.status, 'active'),
        // AUTH2 — defense-in-depth. rotateApiKey now sets status='revoked' on
        // the prior key, but historic rows may have revoked_at set with
        // status still 'active'. Filtering here keeps the lookup return-zero
        // for any revoked key regardless of which column was updated.
        isNull(apiKeys.revokedAt),
      )
    )
    .limit(1)

  const row = rows[0]

  if (!row) {
    return errorJson(c, 401, 'unauthorized', 'API key not found or revoked.')
  }

  if (row.revokedAt !== null) {
    return errorJson(c, 401, 'unauthorized', 'API key has been revoked.')
  }

  if (row.workspaceStatus !== 'active') {
    return errorJson(c, 401, 'unauthorized', 'Workspace is not active.')
  }

  if (row.subStatus === 'canceled') {
    return errorJson(c, 401, 'unauthorized', 'Subscription has been canceled.')
  }

  if (row.subStatus === 'trialing' && row.trialEndsAt !== null && row.trialEndsAt < new Date()) {
    return errorJson(c, 402, 'trial_expired', 'Your trial has expired. Please upgrade at https://app.engram.dev/billing')
  }

  // T-P2-02 — past_due handling with grace window. The Stripe webhook is the
  // source of truth for `past_due_since`. We allow continued service inside
  // the grace window but tag the response so the client can warn the user,
  // and 402 once the grace window is exhausted.
  if (row.subStatus === 'past_due') {
    const since = row.pastDueSince
    if (since === null) {
      // status is past_due but we never recorded a transition timestamp;
      // be lenient — treat the request itself as the start of the grace
      // window. This row will be backfilled by the next webhook.
      console.warn(
        `[auth] past_due subscription without past_due_since (account=${row.accountId}); allowing during initial grace.`
      )
    } else {
      const graceMs = pastDueGraceDays() * 24 * 60 * 60 * 1000
      const expiresAt = new Date(since.getTime() + graceMs)
      if (Date.now() > expiresAt.getTime()) {
        return errorJson(
          c,
          402,
          'payment_past_due',
          'Your subscription payment is past due. Please update your billing details at https://app.cartisien.com/dashboard/billing',
          { pastDueSince: since.toISOString(), graceExpiredAt: expiresAt.toISOString() }
        )
      }
      // Hint downstream clients via response header that the account is degraded.
      c.header('X-Engram-Sub-Status', 'past_due')
      c.header('X-Engram-Past-Due-Since', since.toISOString())
    }
  }

  // Update last_used_at asynchronously — do not block the request
  void db
    .update(apiKeys)
    .set({ lastUsedAt: new Date() })
    .where(eq(apiKeys.id, row.apiKeyId))
    .catch((err: unknown) => {
      console.error('[auth] Failed to update last_used_at:', err)
    })

  c.set('auth', {
    workspaceId: row.workspaceId,
    accountId: row.accountId,
    // T-P2-01 — normalize legacy plan ids to canonical set.
    plan: normalizePlan(row.plan) as Plan,
    workspaceSlug: row.workspaceSlug,
    apiKeyId: row.apiKeyId,
  })

  await next()
}
