export const runtime = 'nodejs'

import { NextRequest, NextResponse } from 'next/server'
import { eq, and } from 'drizzle-orm'
import { requireUserJson } from '@/lib/auth/user'
import { getDb, workspaces } from '@/lib/db'
import { rotateApiKey } from '@/lib/provisioning'

export async function POST(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const user = await requireUserJson()
  if ('__unauthorized' in user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const { id } = await params
  const db = getDb()

  const [workspace] = await db
    .select()
    .from(workspaces)
    .where(
      and(
        eq(workspaces.id, id),
        eq(workspaces.accountId, user.accountId)
      )
    )
    .limit(1)

  if (!workspace) {
    return NextResponse.json({ error: 'Workspace not found' }, { status: 404 })
  }

  const { apiKey, prefix } = await rotateApiKey(id)

  // Return the full key ONCE — this is the only time it's available
  return NextResponse.json({ key: apiKey, prefix })
}

// Method discovery (H7): explicit OPTIONS handler so 405 responses and CORS
// preflight requests carry an Allow header listing supported methods.
export async function OPTIONS() {
  return new Response(null, {
    status: 204,
    headers: { Allow: 'POST, OPTIONS' },
  })
}
