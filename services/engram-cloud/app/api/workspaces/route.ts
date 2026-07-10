export const runtime = 'nodejs'

import { NextRequest, NextResponse } from 'next/server'
import { eq } from 'drizzle-orm'
import { requireUserJson } from '@/lib/auth/user'
import { getDb, workspaces, apiKeys, usage, currentPeriod } from '@/lib/db'

export async function GET(_req: NextRequest) {
  const user = await requireUserJson()
  if ('__unauthorized' in user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const db = getDb()

  // Get workspaces for this account
  const userWorkspaces = await db
    .select()
    .from(workspaces)
    .where(eq(workspaces.accountId, user.accountId))

  // For each workspace, get active key prefix and current period usage
  const period = currentPeriod()

  const enriched = await Promise.all(
    userWorkspaces.map(async (ws) => {
      const [activeKey] = await db
        .select({ prefix: apiKeys.prefix, createdAt: apiKeys.createdAt })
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
          ? {
              memoryOps: usageRow.memoryOps,
              storageBytes: usageRow.storageBytes,
              period: usageRow.period,
            }
          : { memoryOps: 0, storageBytes: 0, period },
      }
    })
  )

  return NextResponse.json({ workspaces: enriched })
}

// Method discovery (H7): explicit OPTIONS handler so 405 responses and CORS
// preflight requests carry an Allow header listing supported methods.
export async function OPTIONS() {
  return new Response(null, {
    status: 204,
    headers: { Allow: 'GET, OPTIONS' },
  })
}
