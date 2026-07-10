import { NextResponse } from 'next/server'
import { eq, and } from 'drizzle-orm'
import { getCurrentUser } from './user'
import { getDb, workspaces, accountWorkspaceRoles } from '../db'
import { can, type Permission } from './permissions'

export type WorkspaceAuth = {
  accountId: string
  workspaceId: string
}

/**
 * For routes scoped to a workspace directly (e.g. /api/workspaces/[id]/...).
 *
 * Mirrors the shape of requireInquiryOwner but targets workspaces. A user
 * can reach a workspace through one of two paths:
 *   1. They own it (workspaces.account_id).
 *   2. They have a role in account_workspace_roles for that workspace.
 *
 * Returns a JSON 401 if unauthenticated, 404 if the workspace is not
 * visible to this user (we hide existence rather than return a 403).
 */
export async function requireWorkspaceMember(
  workspaceId: string,
): Promise<WorkspaceAuth | NextResponse> {
  const user = await getCurrentUser()
  if (!user) {
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 })
  }

  const db = getDb()
  const [ws] = await db
    .select({ id: workspaces.id, accountId: workspaces.accountId })
    .from(workspaces)
    .where(eq(workspaces.id, workspaceId))
    .limit(1)
  if (!ws) {
    return NextResponse.json(
      { error: 'not_found', message: 'Workspace not found' },
      { status: 404 },
    )
  }

  if (ws.accountId !== user.accountId) {
    const [mine] = await db
      .select({ id: accountWorkspaceRoles.id })
      .from(accountWorkspaceRoles)
      .where(
        and(
          eq(accountWorkspaceRoles.workspaceId, workspaceId),
          eq(accountWorkspaceRoles.accountId, user.accountId),
        ),
      )
      .limit(1)
    if (!mine) {
      return NextResponse.json(
        { error: 'not_found', message: 'Workspace not found' },
        { status: 404 },
      )
    }
  }

  return { accountId: user.accountId, workspaceId }
}

/**
 * Convenience wrapper: workspace membership + a specific permission.
 *
 * Returns:
 *   - 401 if not logged in
 *   - 404 if workspace not visible to this user
 *   - 403 if visible but missing the permission
 */
export async function requireWorkspacePermission(
  workspaceId: string,
  permission: Permission,
): Promise<WorkspaceAuth | NextResponse> {
  const auth = await requireWorkspaceMember(workspaceId)
  if (auth instanceof NextResponse) return auth
  const allowed = await can(auth.accountId, auth.workspaceId, permission)
  if (!allowed) {
    return NextResponse.json(
      { error: 'forbidden', message: `Missing permission: ${permission}` },
      { status: 403 },
    )
  }
  return auth
}
