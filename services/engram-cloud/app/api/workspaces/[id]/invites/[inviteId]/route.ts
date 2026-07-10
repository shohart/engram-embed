import { NextRequest, NextResponse } from 'next/server'
import { eq, and, isNull } from 'drizzle-orm'
import { requireWorkspacePermission } from '@/lib/auth/require-workspace'
import { getDb, workspaceInvites } from '@/lib/db'

export const runtime = 'nodejs'

/**
 * DELETE /api/workspaces/[id]/invites/[inviteId]
 *
 * Revokes a pending invite by stamping revoked_at. Admin-only via
 * 'workspace.invites.manage'. Idempotent — revoking an already-revoked
 * (or already-accepted) invite returns 200 with the existing row.
 */
export async function DELETE(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string; inviteId: string }> },
) {
  const { id, inviteId } = await params
  const auth = await requireWorkspacePermission(id, 'workspace.invites.manage')
  if (auth instanceof NextResponse) return auth

  const db = getDb()
  const [existing] = await db
    .select()
    .from(workspaceInvites)
    .where(
      and(eq(workspaceInvites.id, inviteId), eq(workspaceInvites.workspaceId, id)),
    )
    .limit(1)

  if (!existing) {
    return NextResponse.json(
      { error: 'not_found', message: 'Invite not found in this workspace' },
      { status: 404 },
    )
  }

  if (existing.revokedAt || existing.acceptedAt) {
    return NextResponse.json({
      id: existing.id,
      revokedAt: existing.revokedAt?.toISOString() ?? null,
      acceptedAt: existing.acceptedAt?.toISOString() ?? null,
    })
  }

  const now = new Date()
  await db
    .update(workspaceInvites)
    .set({ revokedAt: now })
    .where(
      and(
        eq(workspaceInvites.id, inviteId),
        eq(workspaceInvites.workspaceId, id),
        isNull(workspaceInvites.revokedAt),
        isNull(workspaceInvites.acceptedAt),
      ),
    )

  return NextResponse.json({ id: inviteId, revokedAt: now.toISOString() })
}

// Method discovery (H7): explicit OPTIONS handler so 405 responses and CORS
// preflight requests carry an Allow header listing supported methods.
export async function OPTIONS() {
  return new Response(null, {
    status: 204,
    headers: { Allow: 'DELETE, OPTIONS' },
  })
}
