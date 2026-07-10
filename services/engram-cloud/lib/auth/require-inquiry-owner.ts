import { NextResponse } from 'next/server'
import { eq } from 'drizzle-orm'
import { getCurrentUser } from './user'
import { getDb, workspaces, inquiries, accountWorkspaceRoles } from '../db'
import { can, type Permission } from './permissions'

export type InquiryAuth = {
  accountId: string
  inquiryId: string
  workspaceId: string
}

export async function requireInquiryOwner(
  inquiryId: string,
): Promise<InquiryAuth | NextResponse> {
  const user = await getCurrentUser()
  if (!user) {
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 })
  }

  const db = getDb()
  // A user can reach an inquiry through one of two paths:
  //   1. They are the workspace owner (workspaces.account_id).
  //   2. They have a role in the workspace via account_workspace_roles.
  // Either gives them visibility; permissions then gate what they can do.
  const ownedRows = await db
    .select({ id: workspaces.id })
    .from(workspaces)
    .where(eq(workspaces.accountId, user.accountId))
  const memberRows = await db
    .select({ id: accountWorkspaceRoles.workspaceId })
    .from(accountWorkspaceRoles)
    .where(eq(accountWorkspaceRoles.accountId, user.accountId))
  const reachable = new Set<string>([
    ...ownedRows.map((r) => r.id),
    ...memberRows.map((r) => r.id),
  ])

  const [inquiry] = await db
    .select()
    .from(inquiries)
    .where(eq(inquiries.id, inquiryId))
    .limit(1)

  if (!inquiry || !reachable.has(inquiry.workspaceId)) {
    return NextResponse.json(
      { error: 'not_found', message: 'Inquiry not found' },
      { status: 404 },
    )
  }

  return { accountId: user.accountId, inquiryId, workspaceId: inquiry.workspaceId }
}

// Convenience wrapper. Most mutation routes need both inquiry-owner auth
// AND a specific permission — this rolls them into one call.
export async function requireInquiryPermission(
  inquiryId: string,
  permission: Permission,
): Promise<InquiryAuth | NextResponse> {
  const auth = await requireInquiryOwner(inquiryId)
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
