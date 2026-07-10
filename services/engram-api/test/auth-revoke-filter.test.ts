import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * AUTH2 — engram-api auth lookup must filter out revoked keys defensively.
 *
 * The DB query in services/engram-api/src/middleware/auth.ts SELECTs
 * api_keys rows by keyHash, then filters by `status = 'active'` AND
 * `revoked_at IS NULL`. Either filter alone would catch keys revoked
 * normally, but rows with only one field updated (historic data or
 * partially-failed rotations) need both to be safely excluded.
 *
 * Full integration coverage (live Postgres + Hono request path) is T-P4-04.
 * Here we:
 *   1. Re-state the filter as a pure predicate and assert its corners.
 *   2. Static-check the middleware source still contains both clauses so a
 *      future refactor cannot silently drop the defense.
 */

type AuthFilterRow = { status: string; revokedAt: Date | null }

/** Mirrors the WHERE in auth.ts: keys returned must satisfy both clauses. */
function passesAuthFilter(row: AuthFilterRow): boolean {
  return row.status === 'active' && row.revokedAt === null
}

describe('auth lookup revocation filter (AUTH2)', () => {
  const now = new Date('2026-05-14T21:12:56Z')

  it('active + not revoked → passes', () => {
    expect(passesAuthFilter({ status: 'active', revokedAt: null })).toBe(true)
  })

  it('status revoked → blocked', () => {
    expect(passesAuthFilter({ status: 'revoked', revokedAt: null })).toBe(false)
  })

  it('revoked_at set → blocked', () => {
    expect(passesAuthFilter({ status: 'active', revokedAt: now })).toBe(false)
  })

  it('both fields revoked → blocked', () => {
    expect(passesAuthFilter({ status: 'revoked', revokedAt: now })).toBe(false)
  })

  it('arbitrary status string → blocked', () => {
    // Defense against future enum additions: only 'active' passes.
    expect(passesAuthFilter({ status: 'expired', revokedAt: null })).toBe(false)
    expect(passesAuthFilter({ status: '', revokedAt: null })).toBe(false)
  })
})

describe('authMiddleware source guarantees (AUTH2)', () => {
  const src = readFileSync(
    resolve(__dirname, '..', 'src', 'middleware', 'auth.ts'),
    'utf8'
  )

  it('imports isNull from drizzle-orm', () => {
    expect(src).toMatch(/import\s*\{[^}]*\bisNull\b[^}]*\}\s*from\s*['"]drizzle-orm['"]/)
  })

  it('WHERE clause filters status=active', () => {
    expect(src).toMatch(/eq\(apiKeys\.status,\s*['"]active['"]\)/)
  })

  it('WHERE clause filters revoked_at IS NULL via isNull', () => {
    expect(src).toMatch(/isNull\(apiKeys\.revokedAt\)/)
  })
})
