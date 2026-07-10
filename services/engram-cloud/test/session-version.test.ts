import { describe, it, expect } from 'vitest'

/**
 * T-P3-04 — unit-shape test for the version-check predicate used by
 * getCurrentUser(). The predicate is:
 *
 *   cookieVersion = session.sessionVersion ?? 1
 *   if (cookieVersion !== dbVersion) reject
 *
 * The full integration test (cookie + Postgres) lives in T-P4-04 and is
 * out of scope here.
 */

function isSessionVersionValid(
  cookieClaim: number | undefined,
  dbVersion: number,
): boolean {
  const cookieVersion = cookieClaim ?? 1
  return cookieVersion === dbVersion
}

describe('session_version check (T-P3-04)', () => {
  it('valid when versions match', () => {
    expect(isSessionVersionValid(1, 1)).toBe(true)
    expect(isSessionVersionValid(42, 42)).toBe(true)
  })

  it('invalid when DB has been bumped', () => {
    expect(isSessionVersionValid(1, 2)).toBe(false)
    expect(isSessionVersionValid(5, 6)).toBe(false)
  })

  it('treats missing cookie claim as version 1 (migration day grace)', () => {
    expect(isSessionVersionValid(undefined, 1)).toBe(true)
    expect(isSessionVersionValid(undefined, 2)).toBe(false)
  })

  it('rejects forward cookies (cookie ahead of DB)', () => {
    // Can happen if DB rolls back or a stale read returns an old version.
    expect(isSessionVersionValid(5, 4)).toBe(false)
  })
})
