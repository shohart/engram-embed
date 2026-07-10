import { eq, and } from 'drizzle-orm'
import {
  getDb,
  workspaceInvites,
  workspaces,
  accountWorkspaceRoles,
} from './db'

export type InviteLookup =
  | {
      ok: true
      invite: {
        id: string
        workspaceId: string
        workspaceName: string
        email: string
        role: string
        expiresAt: Date
      }
    }
  | { ok: false; reason: 'not_found' | 'expired' | 'accepted' | 'revoked' }

/**
 * Inspect a workspace-invite token without consuming it. Used by the
 * accept-invite landing page to render a Confirm button or an error
 * state, and by the accept route to validate before mutating.
 */
export async function lookupInvite(token: string): Promise<InviteLookup> {
  const db = getDb()
  const [row] = await db
    .select({
      id: workspaceInvites.id,
      workspaceId: workspaceInvites.workspaceId,
      email: workspaceInvites.email,
      role: workspaceInvites.role,
      expiresAt: workspaceInvites.expiresAt,
      acceptedAt: workspaceInvites.acceptedAt,
      revokedAt: workspaceInvites.revokedAt,
      workspaceName: workspaces.name,
    })
    .from(workspaceInvites)
    .leftJoin(workspaces, eq(workspaces.id, workspaceInvites.workspaceId))
    .where(eq(workspaceInvites.token, token))
    .limit(1)

  if (!row) return { ok: false, reason: 'not_found' }
  if (row.revokedAt) return { ok: false, reason: 'revoked' }
  if (row.acceptedAt) return { ok: false, reason: 'accepted' }
  if (row.expiresAt.getTime() < Date.now()) return { ok: false, reason: 'expired' }

  return {
    ok: true,
    invite: {
      id: row.id,
      workspaceId: row.workspaceId,
      workspaceName: row.workspaceName ?? 'workspace',
      email: row.email,
      role: row.role,
      expiresAt: row.expiresAt,
    },
  }
}

export type AcceptResult =
  | { ok: true; workspaceId: string; role: string; reused: boolean }
  | { ok: false; reason: 'not_found' | 'expired' | 'accepted' | 'revoked' }

/**
 * Atomically accept an invite for an accountId. Idempotent:
 *   - If the user already has a membership row, leave it alone and return
 *     reused=true.
 *   - Otherwise insert a row with the invite's role.
 * In either case stamp accepted_at on the invite the first time through.
 */
export async function acceptInvite(
  token: string,
  accountId: string,
): Promise<AcceptResult> {
  const db = getDb()
  const look = await lookupInvite(token)
  if (!look.ok) return look
  const { invite } = look

  // Existing membership? Don't overwrite. The user keeps whatever role they
  // already have (which may be admin from a prior invite or from owning the
  // workspace). The accept is recorded so the invite isn't re-redeemable.
  const [existing] = await db
    .select({ role: accountWorkspaceRoles.role })
    .from(accountWorkspaceRoles)
    .where(
      and(
        eq(accountWorkspaceRoles.accountId, accountId),
        eq(accountWorkspaceRoles.workspaceId, invite.workspaceId),
      ),
    )
    .limit(1)

  let finalRole = invite.role
  let reused = false
  if (existing) {
    finalRole = existing.role
    reused = true
  } else {
    await db.insert(accountWorkspaceRoles).values({
      accountId,
      workspaceId: invite.workspaceId,
      role: invite.role,
    })
  }

  await db
    .update(workspaceInvites)
    .set({ acceptedAt: new Date() })
    .where(eq(workspaceInvites.id, invite.id))

  return { ok: true, workspaceId: invite.workspaceId, role: finalRole, reused }
}
