import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { randomUUID, randomBytes } from 'node:crypto'
import postgres from 'postgres'

/**
 * Phase 3 verification — workspace invite + accept flow.
 *
 *   1. Insert admin owner + workspace.
 *   2. Insert an invite row directly (we test the acceptInvite helper, not
 *      the POST handler which depends on the Next request context).
 *   3. Accept the invite as the invitee account.
 *   4. Verify a row appears in account_workspace_roles with role='viewer'.
 *   5. Verify that `can(viewer, 'claims.correct')` returns false (the
 *      route handler would 403 on this).
 *
 * Real DB required. Skips if Postgres isn't reachable.
 */

const TEST_DB_URL =
  process.env.DATABASE_URL ?? 'postgres://engram:engram@127.0.0.1:5433/engram'

async function dbAlive(): Promise<boolean> {
  const sql = postgres(TEST_DB_URL, { max: 1, connect_timeout: 2 })
  try {
    await sql`SELECT 1`
    await sql.end({ timeout: 1 })
    return true
  } catch {
    try {
      await sql.end({ timeout: 1 })
    } catch {}
    return false
  }
}

let available = false
const createdAccounts: string[] = []
const createdWorkspaces: string[] = []
const createdInvites: string[] = []

beforeAll(async () => {
  available = await dbAlive()
  if (!available) return
  process.env.DATABASE_URL = TEST_DB_URL
})

afterAll(async () => {
  if (!available) return
  const sql = postgres(TEST_DB_URL, { max: 1 })
  try {
    if (createdInvites.length) {
      await sql`DELETE FROM workspace_invites WHERE id = ANY(${createdInvites})`
    }
    if (createdWorkspaces.length) {
      await sql`DELETE FROM workspaces WHERE id = ANY(${createdWorkspaces})`
    }
    if (createdAccounts.length) {
      await sql`DELETE FROM accounts WHERE id = ANY(${createdAccounts})`
    }
  } finally {
    await sql.end({ timeout: 1 })
  }
})

describe('workspace invite + accept flow', () => {
  it('end-to-end: admin invites, viewer accepts, mutation is 403', async () => {
    if (!available) {
      console.warn('[skip] postgres not reachable at', TEST_DB_URL)
      return
    }
    const sql = postgres(TEST_DB_URL, { max: 4 })
    try {
      const adminId = randomUUID()
      const viewerId = randomUUID()
      const workspaceId = randomUUID()
      const inviteId = randomUUID()
      const token = randomBytes(24).toString('base64url')

      createdAccounts.push(adminId, viewerId)
      createdWorkspaces.push(workspaceId)
      createdInvites.push(inviteId)

      await sql`
        INSERT INTO accounts (id, email) VALUES
          (${adminId}, ${`admin-${adminId}@test`}),
          (${viewerId}, ${`viewer-${viewerId}@test`})
      `
      await sql`
        INSERT INTO workspaces (id, account_id, name, slug)
        VALUES (${workspaceId}, ${adminId}, 'invite-flow', ${'invite-flow-' + workspaceId.slice(0, 8)})
      `

      // Seed admin → admin role explicitly (0006 backfill might race).
      await sql`
        INSERT INTO account_workspace_roles (account_id, workspace_id, role)
        VALUES (${adminId}, ${workspaceId}, 'admin')
        ON CONFLICT (account_id, workspace_id) DO UPDATE SET role = 'admin'
      `

      // Seed the invite directly (we test the acceptInvite helper).
      const expiresAt = new Date(Date.now() + 7 * 24 * 3600 * 1000)
      await sql`
        INSERT INTO workspace_invites
          (id, workspace_id, email, role, token, invited_by, expires_at)
        VALUES
          (${inviteId}, ${workspaceId}, ${`viewer-${viewerId}@test`}, 'viewer',
           ${token}, ${adminId}, ${expiresAt})
      `

      const { acceptInvite } = await import('@/lib/invites')
      const result = await acceptInvite(token, viewerId)
      expect(result.ok).toBe(true)
      if (result.ok) {
        expect(result.role).toBe('viewer')
        expect(result.workspaceId).toBe(workspaceId)
        expect(result.reused).toBe(false)
      }

      const rows = await sql<Array<{ role: string }>>`
        SELECT role FROM account_workspace_roles
        WHERE account_id = ${viewerId} AND workspace_id = ${workspaceId}
      `
      expect(rows).toHaveLength(1)
      expect(rows[0]!.role).toBe('viewer')

      // Invite should now be marked accepted.
      const inviteRows = await sql<Array<{ accepted_at: Date | null }>>`
        SELECT accepted_at FROM workspace_invites WHERE id = ${inviteId}
      `
      expect(inviteRows[0]!.accepted_at).not.toBeNull()

      // Second accept by the same user should be idempotent.
      const again = await acceptInvite(token, viewerId)
      // The invite is now marked accepted, so the redeem-predicate
      // refuses; this is acceptable behavior (the user already has access).
      expect(again.ok).toBe(false)
      if (!again.ok) expect(again.reason).toBe('accepted')

      // The viewer now has visibility but no mutation permission.
      const { can } = await import('@/lib/auth/permissions')
      expect(await can(viewerId, workspaceId, 'claims.view')).toBe(true)
      expect(await can(viewerId, workspaceId, 'claims.correct')).toBe(false)
      expect(await can(viewerId, workspaceId, 'answers.regenerate')).toBe(false)
      expect(await can(viewerId, workspaceId, 'workspace.invites.manage')).toBe(false)

      // And the admin can still mutate.
      expect(await can(adminId, workspaceId, 'claims.correct')).toBe(true)
      expect(await can(adminId, workspaceId, 'workspace.invites.manage')).toBe(true)
    } finally {
      await sql.end({ timeout: 1 })
    }
  })

  it('rejects expired tokens', async () => {
    if (!available) return
    const sql = postgres(TEST_DB_URL, { max: 4 })
    try {
      const adminId = randomUUID()
      const userId = randomUUID()
      const workspaceId = randomUUID()
      const inviteId = randomUUID()
      const token = randomBytes(24).toString('base64url')
      createdAccounts.push(adminId, userId)
      createdWorkspaces.push(workspaceId)
      createdInvites.push(inviteId)

      await sql`
        INSERT INTO accounts (id, email) VALUES
          (${adminId}, ${`admin2-${adminId}@test`}),
          (${userId}, ${`user2-${userId}@test`})
      `
      await sql`
        INSERT INTO workspaces (id, account_id, name, slug)
        VALUES (${workspaceId}, ${adminId}, 'expired-flow', ${'expired-' + workspaceId.slice(0, 8)})
      `
      const past = new Date(Date.now() - 1000)
      await sql`
        INSERT INTO workspace_invites
          (id, workspace_id, email, role, token, invited_by, expires_at)
        VALUES
          (${inviteId}, ${workspaceId}, ${`user2-${userId}@test`}, 'viewer',
           ${token}, ${adminId}, ${past})
      `

      const { acceptInvite } = await import('@/lib/invites')
      const result = await acceptInvite(token, userId)
      expect(result.ok).toBe(false)
      if (!result.ok) expect(result.reason).toBe('expired')
    } finally {
      await sql.end({ timeout: 1 })
    }
  })
})
