import { describe, it, expect, beforeEach } from 'vitest'
import { takeToken, _resetBuckets, keyRpmForPlan } from '../src/middleware/rate-limit.js'

describe('token bucket (T-P2-06)', () => {
  beforeEach(() => {
    _resetBuckets()
  })

  it('first request always succeeds (full bucket)', () => {
    const store = new Map()
    const r = takeToken(store, 'k', { capacity: 60, refillPerMinute: 60 }, 0)
    expect(r).toBeNull()
  })

  it('exhausts after capacity requests at t=0', () => {
    const store = new Map()
    for (let i = 0; i < 60; i++) {
      expect(takeToken(store, 'k', { capacity: 60, refillPerMinute: 60 }, 0)).toBeNull()
    }
    const retry = takeToken(store, 'k', { capacity: 60, refillPerMinute: 60 }, 0)
    expect(retry).not.toBeNull()
    expect(retry).toBeGreaterThanOrEqual(1)
  })

  it('refills over time', () => {
    const store = new Map()
    // 200 rpm => 1 token per 300ms
    for (let i = 0; i < 200; i++) {
      takeToken(store, 'ip', { capacity: 200, refillPerMinute: 200 }, 0)
    }
    // Just after exhaustion
    expect(takeToken(store, 'ip', { capacity: 200, refillPerMinute: 200 }, 0)).not.toBeNull()
    // Waited 30s = half a minute => 100 tokens refilled
    expect(takeToken(store, 'ip', { capacity: 200, refillPerMinute: 200 }, 30_000)).toBeNull()
  })

  it('matches the acceptance criterion: ~70th request 429 at 200rps with capacity 60', () => {
    // 200 requests/second from a single source against a 60-rpm bucket means
    // ~60 succeed then the rest 429. Acceptance says "by request ~70" which
    // gives a generous margin.
    const store = new Map()
    let firstFailureIdx = -1
    for (let i = 0; i < 200; i++) {
      // requests arrive at t = i*5ms
      const r = takeToken(store, 'k', { capacity: 60, refillPerMinute: 60 }, i * 5)
      if (r !== null && firstFailureIdx === -1) firstFailureIdx = i
    }
    expect(firstFailureIdx).toBeGreaterThanOrEqual(60)
    expect(firstFailureIdx).toBeLessThanOrEqual(70)
  })

  it('keyRpmForPlan picks plan-aware caps', () => {
    delete process.env.RATE_LIMIT_TRIAL
    delete process.env.RATE_LIMIT_PAID
    expect(keyRpmForPlan('trial')).toBe(60)
    expect(keyRpmForPlan('personal')).toBe(600)
    expect(keyRpmForPlan('business')).toBe(600)
    expect(keyRpmForPlan('custom')).toBe(600)
  })

  it('keyRpmForPlan honors env overrides', () => {
    process.env.RATE_LIMIT_TRIAL = '30'
    process.env.RATE_LIMIT_PAID = '1200'
    expect(keyRpmForPlan('trial')).toBe(30)
    expect(keyRpmForPlan('personal')).toBe(1200)
    delete process.env.RATE_LIMIT_TRIAL
    delete process.env.RATE_LIMIT_PAID
  })
})
