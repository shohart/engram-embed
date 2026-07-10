import { Hono } from 'hono'
import { eq, and } from 'drizzle-orm'
import { sql } from 'drizzle-orm'
import { authMiddleware } from '../middleware/auth.js'
import { db, workspaces, usage } from '../db.js'
import { PLAN_CAPS } from '../lib/plans.js'
import type { WorkspaceMe } from '../types.js'

const workspace = new Hono()

workspace.use('*', authMiddleware)

/**
 * GET /v1/workspaces/me
 * Returns the authenticated workspace with current usage.
 * Free — no op cost.
 */
workspace.get('/me', async (c) => {
  const auth = c.get('auth')

  const period = (() => {
    const now = new Date()
    return `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}`
  })()

  const wsRows = await db
    .select({
      id: workspaces.id,
      name: workspaces.name,
      slug: workspaces.slug,
      createdAt: workspaces.createdAt,
    })
    .from(workspaces)
    .where(eq(workspaces.id, auth.workspaceId))
    .limit(1)

  const ws = wsRows[0]
  if (!ws) {
    return c.json(
      { error: 'not_found', message: 'Workspace not found', statusCode: 404 },
      404,
    )
  }

  const usageRows = await db
    .select({ memoryOps: usage.memoryOps })
    .from(usage)
    .where(
      and(
        eq(usage.workspaceId, auth.workspaceId),
        eq(usage.period, period),
      ),
    )
    .limit(1)

  const ops = usageRows[0]?.memoryOps ?? 0
  const limit = PLAN_CAPS[auth.plan].memoryOpsPerMonth

  const response: WorkspaceMe = {
    id: ws.id,
    name: ws.name,
    slug: ws.slug,
    plan: auth.plan,
    usage: {
      ops,
      limit: limit === Infinity ? -1 : limit, // -1 signals unlimited to clients
      period,
    },
    createdAt: ws.createdAt?.toISOString() ?? null,
  }

  return c.json(response)
})

export { workspace as workspaceRoutes }
