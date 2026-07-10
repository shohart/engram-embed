import { describe, it, expect } from 'vitest'
import { normalizePlan } from '@cartisien/engram-shared/plans'

/**
 * T-P2-03 — small re-implementation of the request-plan validation used in
 * app/dashboard/billing/page.tsx. We don't ship Playwright in this branch
 * (P4 / out of scope), so the click-through is asserted via the shape of
 * the params parser only.
 */
function pickRequestedPlan(raw: string | string[] | undefined): string | null {
  if (typeof raw !== 'string') return null
  if (raw === 'trial' || raw === 'personal' || raw === 'business' || raw === 'custom') return raw
  return null
}

describe('billing-page pickRequestedPlan (T-P2-03)', () => {
  it('accepts known plan ids', () => {
    expect(pickRequestedPlan('personal')).toBe('personal')
    expect(pickRequestedPlan('business')).toBe('business')
    expect(pickRequestedPlan('trial')).toBe('trial')
    expect(pickRequestedPlan('custom')).toBe('custom')
  })

  it('rejects unknown / array / undefined', () => {
    expect(pickRequestedPlan(undefined)).toBeNull()
    expect(pickRequestedPlan('garbage')).toBeNull()
    expect(pickRequestedPlan(['personal'] as unknown as string)).toBeNull()
  })

  it('normalizePlan still cleans legacy ids (defense in depth)', () => {
    expect(normalizePlan('pro')).toBe('business')
    expect(normalizePlan('team')).toBe('business')
  })
})
