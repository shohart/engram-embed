import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * AUTH2 — rotateApiKey must mark the prior key as revoked in a way the
 * engram-api auth lookup will exclude. Two columns participate:
 *   - revoked_at (timestamp, soft-delete on rotation)
 *   - status     ('active' | 'revoked', explicit lifecycle field)
 *
 * The auth filter in services/engram-api/src/middleware/auth.ts now requires
 *   status = 'active' AND revoked_at IS NULL
 * so both fields need to be set on rotation, otherwise older keys with only
 * one field updated would slip past one filter or the other.
 *
 * Full integration coverage (cookie + Postgres + Hono auth path) lives in
 * T-P4-04 and is out of scope here. This test:
 *   1. Asserts the revocation predicate (pure function shape).
 *   2. Asserts the rotateApiKey source actually sets both fields, so the
 *      next deploy cannot silently revert AUTH2.
 */

type ApiKeyRow = { revokedAt: Date | null; status: string }

/**
 * Single source of truth for "is this api_key row a usable credential?"
 * Matches the auth filter in engram-api/src/middleware/auth.ts.
 */
function shouldAuthenticate(row: ApiKeyRow | null): boolean {
  if (!row) return false
  if (row.status !== 'active') return false
  if (row.revokedAt !== null) return false
  return true
}

describe('api_key revocation predicate (AUTH2)', () => {
  const now = new Date('2026-05-14T21:12:56Z')

  it('null row is never authenticated', () => {
    expect(shouldAuthenticate(null)).toBe(false)
  })

  it('active and not-revoked → authenticates', () => {
    expect(shouldAuthenticate({ status: 'active', revokedAt: null })).toBe(true)
  })

  it('status=revoked alone → does NOT authenticate', () => {
    expect(shouldAuthenticate({ status: 'revoked', revokedAt: null })).toBe(false)
  })

  it('revoked_at set alone → does NOT authenticate', () => {
    // Defense-in-depth case: historic rows may have only one column updated.
    expect(shouldAuthenticate({ status: 'active', revokedAt: now })).toBe(false)
  })

  it('both revoked_at AND status=revoked → does NOT authenticate', () => {
    // This is the canonical state after rotateApiKey runs.
    expect(shouldAuthenticate({ status: 'revoked', revokedAt: now })).toBe(false)
  })
})

describe('rotateApiKey source guarantees (AUTH2)', () => {
  const provisioningSrc = readFileSync(
    resolve(__dirname, '..', 'lib', 'provisioning.ts'),
    'utf8'
  )

  /**
   * Extract just the body of the rotateApiKey function so per-statement
   * regexes can be tight without false positives from other helpers in the
   * same file (e.g. provisionAccount's earlier insert also references
   * revokedAt and status-like fields).
   */
  function rotateApiKeyBody(): string {
    const match = provisioningSrc.match(/export\s+async\s+function\s+rotateApiKey[\s\S]*?\n\}\n/)
    if (!match) throw new Error('rotateApiKey definition not found')
    return match[0]
  }

  it('rotateApiKey sets revokedAt on the prior key', () => {
    expect(rotateApiKeyBody()).toMatch(/revokedAt:\s*new Date\(\)/)
  })

  it("rotateApiKey sets status: 'revoked' on the prior key", () => {
    // After AUTH2: rotateApiKey must flip status so the auth lookup's
    // status='active' filter excludes the prior key.
    expect(rotateApiKeyBody()).toMatch(/status:\s*['"]revoked['"]/)
  })

  it('apiKeys schema declares status column', () => {
    // engram-cloud's Drizzle schema must declare the status field so writes
    // are type-safe and the column appears in inserts.
    const dbSrc = readFileSync(resolve(__dirname, '..', 'lib', 'db.ts'), 'utf8')
    expect(dbSrc).toMatch(/status:\s*text\(['"]status['"]\)\.notNull\(\)\.default\(['"]active['"]\)/)
  })
})
