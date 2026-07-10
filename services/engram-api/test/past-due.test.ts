import { describe, it, expect } from 'vitest'

/**
 * Pure date-math unit test for T-P2-02. The auth middleware computes
 *   expiresAt = pastDueSince + STRIPE_PAST_DUE_GRACE_DAYS * 24h
 * and returns 402 when `Date.now() > expiresAt`. We re-implement that
 * predicate here and assert the behavior at the boundaries.
 *
 * Full integration coverage is T-P4-04, which lives in P4 and is out of
 * scope for this branch.
 */

function isPastDueGraceExpired(pastDueSince: Date, graceDays: number, now: Date): boolean {
  const graceMs = graceDays * 24 * 60 * 60 * 1000
  const expiresAt = pastDueSince.getTime() + graceMs
  return now.getTime() > expiresAt
}

describe('past_due grace window (T-P2-02)', () => {
  const sinceJan1 = new Date('2026-01-01T00:00:00Z')

  it('within grace window → not expired', () => {
    const now = new Date('2026-01-05T00:00:00Z') // 4 days later
    expect(isPastDueGraceExpired(sinceJan1, 7, now)).toBe(false)
  })

  it('exactly at grace expiry → not expired (strict >)', () => {
    const now = new Date(sinceJan1.getTime() + 7 * 24 * 60 * 60 * 1000)
    expect(isPastDueGraceExpired(sinceJan1, 7, now)).toBe(false)
  })

  it('one second past grace → expired', () => {
    const now = new Date(sinceJan1.getTime() + 7 * 24 * 60 * 60 * 1000 + 1000)
    expect(isPastDueGraceExpired(sinceJan1, 7, now)).toBe(true)
  })

  it('zero-day grace → immediately expired', () => {
    const now = new Date(sinceJan1.getTime() + 1)
    expect(isPastDueGraceExpired(sinceJan1, 0, now)).toBe(true)
  })

  it('custom 14-day grace works', () => {
    const tenDaysLater = new Date(sinceJan1.getTime() + 10 * 24 * 60 * 60 * 1000)
    expect(isPastDueGraceExpired(sinceJan1, 14, tenDaysLater)).toBe(false)
  })
})
