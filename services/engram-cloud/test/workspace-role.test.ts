import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { randomUUID } from 'node:crypto'
import postgres from 'postgres'

/**
 * Phase 3 verification — getWorkspaceRole resolves correctly across the
 * four interesting fixtures:
 *   1. Owner (workspaces.account_id) with no roles row → 'admin' (compat)
 *   2. Admin role row → 'admin'
 *   3. Editor role row → 'editor'
 *   4. Viewer role row → 'viewer'
 *   5. No row, not owner → null
 *
 * Hits a real Postgres instance. Set DATABASE_URL to point at the dev DB
 * before running. The test seeds + tears down its own fixtures so it's
 * idempotent.
 */

const TEST_DB_URL =
  process.env.DATABASE_URL ?? 'postgres://engram:engram@127.0.0.1:5433/engram'

// Skip rather than fail if DB isn't reachable — lets the suite still pass
// in environments without Postgres. CI is expected to have it.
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
let createdAccountIds: string[] = []
let createdWorkspaceIds: string[] = []

beforeAll(async () => {
  available = await dbAlive()
  if (!available) return
  process.env.DATABASE_URL = TEST_DB_URL
})

afterAll(async () => {
  if (!available) return
  const sql = postgres(TEST_DB_URL, { max: 1 })
  try {
    if (createdWorkspaceIds.length) {
      await sql`DELETE FROM workspaces WHERE id = ANY(${createdWorkspaceIds})`
    }
    if (createdAccountIds.length) {
      await sql`DELETE FROM accounts WHERE id = ANY(${createdAccountIds})`
    }
  } finally {
    await sql.end({ timeout: 1 })
  }
})

describe('getWorkspaceRole', () => {
  it('returns the expected role per fixture', async () => {
    if (!available) {
      console.warn('[skip] postgres not reachable at', TEST_DB_URL)
      return
    }
    const sql = postgres(TEST_DB_URL, { max: 4 })
    try {
      // Create an owner, three members, and one outsider.
      const owner = randomUUID()
      const adminMember = randomUUID()
      const editorMember = randomUUID()
      const viewerMember = randomUUID()
      const outsider = randomUUID()
      const workspaceId = randomUUID()
      createdAccountIds.push(owner, adminMember, editorMember, viewerMember, outsider)
      createdWorkspaceIds.push(workspaceId)

      await sql`
        INSERT INTO accounts (id, email) VALUES
          (${owner}, ${`owner-${owner}@test`}),
          (${adminMember}, ${`admin-${adminMember}@test`}),
          (${editorMember}, ${`editor-${editorMember}@test`}),
          (${viewerMember}, ${`viewer-${viewerMember}@test`}),
          (${outsider}, ${`outsider-${outsider}@test`})
      `
      await sql`
        INSERT INTO workspaces (id, account_id, name, slug)
        VALUES (${workspaceId}, ${owner}, 'role-fixture', ${'role-fixture-' + workspaceId.slice(0, 8)})
      `
      // 0006 normally backfills owner→admin. Skip the auto-insert here so
      // we can exercise the compat path explicitly:
      await sql`
        DELETE FROM account_workspace_roles
        WHERE account_id = ${owner} AND workspace_id = ${workspaceId}
      `

      await sql`
        INSERT INTO account_workspace_roles (account_id, workspace_id, role)
        VALUES
          (${adminMember}, ${workspaceId}, 'admin'),
          (${editorMember}, ${workspaceId}, 'editor'),
          (${viewerMember}, ${workspaceId}, 'viewer')
      `

      // Fresh import so it picks up the DATABASE_URL we set.
      const { getWorkspaceRole } = await import('@/lib/auth/permissions')

      expect(await getWorkspaceRole(owner, workspaceId)).toBe('admin') // compat
      expect(await getWorkspaceRole(adminMember, workspaceId)).toBe('admin')
      expect(await getWorkspaceRole(editorMember, workspaceId)).toBe('editor')
      expect(await getWorkspaceRole(viewerMember, workspaceId)).toBe('viewer')
      expect(await getWorkspaceRole(outsider, workspaceId)).toBeNull()
    } finally {
      await sql.end({ timeout: 1 })
    }
  })
})
