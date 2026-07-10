// Permission helper. Single entry point so route handlers don't have to
// repeat role-string comparisons. PRD addendum §6 lists the canonical set
// of permissions; map roles → permissions here and keep it the only place
// that knowledge lives.

import { eq, and } from 'drizzle-orm'
import { getDb, accountWorkspaceRoles, workspaces } from '../db'

export type Role = 'viewer' | 'editor' | 'admin'

export type Permission =
  | 'claims.view'
  | 'claims.annotate'
  | 'claims.dispute'
  | 'claims.approve'
  | 'claims.correct'
  | 'claims.merge'
  | 'claims.split'
  | 'edges.reroute'
  | 'findings.promote'
  | 'graph.layout.update'
  | 'graph.edge.update'
  | 'answers.regenerate'
  | 'review.queue.manage'
  | 'events.revert'
  | 'audit.view'
  // Phase 3 — inviting / revoking workspace members. Admin-only.
  | 'workspace.invites.manage'

// Permission inheritance is intentional and explicit. Editor includes every
// viewer permission; admin includes every editor permission. If a role gains
// or loses a permission, change it here and only here.
const VIEWER: Permission[] = ['claims.view', 'audit.view', 'graph.layout.update']
const EDITOR: Permission[] = [
  ...VIEWER,
  'claims.annotate',
  'claims.dispute',
  'claims.approve',
  'claims.correct',
  'claims.merge',
  'claims.split',
  'edges.reroute',
  'graph.edge.update',
  'answers.regenerate',
]
// Admin-only: reverting an event reaches across the full audit history and
// can ripple through many nodes/edges. We keep that power behind admin so
// editors can't accidentally undo a peer's mutation without sign-off.
// workspace.invites.manage is also admin-only: inviting members affects
// who can mutate the workspace going forward.
const ADMIN: Permission[] = [
  ...EDITOR,
  'findings.promote',
  'review.queue.manage',
  'events.revert',
  'workspace.invites.manage',
]

const ROLE_PERMISSIONS: Record<Role, Set<Permission>> = {
  viewer: new Set(VIEWER),
  editor: new Set(EDITOR),
  admin: new Set(ADMIN),
}

export async function getWorkspaceRole(
  accountId: string,
  workspaceId: string,
): Promise<Role | null> {
  const db = getDb()
  const [row] = await db
    .select({ role: accountWorkspaceRoles.role })
    .from(accountWorkspaceRoles)
    .where(
      and(
        eq(accountWorkspaceRoles.accountId, accountId),
        eq(accountWorkspaceRoles.workspaceId, workspaceId),
      ),
    )
    .limit(1)

  if (row?.role && row.role in ROLE_PERMISSIONS) {
    return row.role as Role
  }

  // Compat path: legacy single-owner workspaces predate the roles table.
  // If the account owns the workspace directly, treat them as admin. The
  // 0006 migration backfilled these, but covers any workspace created
  // before the next deploy lands.
  const [ws] = await db
    .select({ accountId: workspaces.accountId })
    .from(workspaces)
    .where(eq(workspaces.id, workspaceId))
    .limit(1)
  if (ws?.accountId === accountId) return 'admin'

  return null
}

export async function can(
  accountId: string,
  workspaceId: string,
  permission: Permission,
): Promise<boolean> {
  const role = await getWorkspaceRole(accountId, workspaceId)
  if (!role) return false
  return ROLE_PERMISSIONS[role].has(permission)
}

