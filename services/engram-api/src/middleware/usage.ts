import type { Context, Next } from 'hono'
import { sql } from 'drizzle-orm'
import { db, usage } from '../db.js'
import { PLAN_CAPS } from '../lib/plans.js'

/** Returns the current billing period as 'YYYY-MM' */
function currentPeriod(): string {
  const now = new Date()
  const year = now.getUTCFullYear()
  const month = String(now.getUTCMonth() + 1).padStart(2, '0')
  return `${year}-${month}`
}

/**
 * Usage enforcement middleware factory.
 *
 * Usage: `app.use(trackUsage(1))` — default 1 op per request.
 *
 * The counter is atomically incremented via Postgres
 * `INSERT ... ON CONFLICT DO UPDATE SET memory_ops = usage.memory_ops + excluded.memory_ops`
 * to avoid race conditions under concurrent requests.
 */
export function trackUsage(ops = 1) {
  return async (c: Context, next: Next) => {
    const auth = c.get('auth')
    const period = currentPeriod()
    const cap = PLAN_CAPS[auth.plan].memoryOpsPerMonth

    // Atomically upsert usage and return the resulting count.
    // We increment BEFORE serving so we don't need a separate read step.
    const result = await db.execute(sql`
      INSERT INTO usage (id, workspace_id, period, memory_ops, storage_bytes, updated_at)
      VALUES (gen_random_uuid(), ${auth.workspaceId}, ${period}, ${ops}, 0, now())
      ON CONFLICT (workspace_id, period)
      DO UPDATE SET
        memory_ops = usage.memory_ops + ${ops},
        updated_at = now()
      RETURNING memory_ops
    `)

    const row = result[0] as { memory_ops: number } | undefined
    const currentOps = row?.memory_ops ?? ops

    if (cap !== Infinity && currentOps > cap) {
      // Roll back the increment so the user isn't charged for a rejected
      // request. Awaited: a fire-and-forget rollback that fails would leave
      // the rejected request counted against the cap. If the rollback itself
      // fails we log and still return 402 — over-counting by one is better
      // than turning a quota rejection into a 500.
      try {
        await db.execute(sql`
          UPDATE usage
          SET memory_ops = memory_ops - ${ops}, updated_at = now()
          WHERE workspace_id = ${auth.workspaceId} AND period = ${period}
        `)
      } catch (err: unknown) {
        console.error('[usage] Failed to roll back usage increment:', err)
      }

      return c.json(
        {
          error: 'usage_limit_exceeded',
          limit: cap,
          used: currentOps - ops, // pre-increment value
          plan: auth.plan,
          upgradeUrl: 'https://app.engram.dev/billing',
        },
        402,
      )
    }

    await next()
  }
}
