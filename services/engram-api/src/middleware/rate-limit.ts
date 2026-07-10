/**
 * T-P2-06 — Token-bucket rate limiter.
 *
 * - Per-IP limit: 200 rpm (configurable via RATE_LIMIT_IP). Applied as the
 *   outermost middleware to spread the cost of unauthenticated traffic.
 * - Per-API-key limit: plan-aware (RATE_LIMIT_TRIAL=60, RATE_LIMIT_PAID=600).
 *   Applied inside protected routes via `keyRateLimit(plan, apiKeyId)`.
 *
 * Implementation: simple in-memory token bucket keyed by identifier. For a
 * single-process Bun deploy this is correct. Multi-process / multi-region
 * fleets need Redis (out of scope for the pre-pilot batch).
 *
 * Returns 429 with `Retry-After` header on exhaustion.
 */

import type { Context, MiddlewareHandler } from 'hono'

interface Bucket {
  /** Tokens currently in the bucket. */
  tokens: number
  /** Last refill time (ms since epoch). */
  refilledAt: number
}

interface BucketOpts {
  /** Capacity = max sustained rpm. */
  capacity: number
  /** Refill rate per minute (== capacity for "rpm" semantics). */
  refillPerMinute: number
}

const ipBuckets = new Map<string, Bucket>()
const keyBuckets = new Map<string, Bucket>()

function envInt(name: string, fallback: number): number {
  const raw = Number(process.env[name])
  if (!Number.isFinite(raw) || raw <= 0) return fallback
  return Math.floor(raw)
}

/** Read the per-IP limit lazily so tests can set it after import. */
function ipCap(): number {
  return envInt('RATE_LIMIT_IP', 200)
}

/** Read the per-key limit for a plan tier. Lazy for the same reason. */
export function keyRpmForPlan(plan: string): number {
  // Trial-equivalents: 60 rpm. Everything else: 600 rpm.
  if (plan === 'trial') return envInt('RATE_LIMIT_TRIAL', 60)
  return envInt('RATE_LIMIT_PAID', 600)
}

/**
 * Token-bucket take. Returns `null` on success, or `Retry-After` seconds.
 * Exported for tests; consumers should prefer the middleware factories below.
 */
export function takeToken(
  store: Map<string, Bucket>,
  identifier: string,
  opts: BucketOpts,
  now: number = Date.now(),
): number | null {
  let bucket = store.get(identifier)
  if (!bucket) {
    bucket = { tokens: opts.capacity, refilledAt: now }
    store.set(identifier, bucket)
  }
  // Refill: tokens accrue continuously at rate refillPerMinute / 60_000 per ms.
  const elapsed = now - bucket.refilledAt
  if (elapsed > 0) {
    const refill = (elapsed / 60_000) * opts.refillPerMinute
    bucket.tokens = Math.min(opts.capacity, bucket.tokens + refill)
    bucket.refilledAt = now
  }
  if (bucket.tokens >= 1) {
    bucket.tokens -= 1
    return null
  }
  // No tokens — compute seconds until next token.
  const deficit = 1 - bucket.tokens
  const msUntilNext = (deficit / opts.refillPerMinute) * 60_000
  return Math.max(1, Math.ceil(msUntilNext / 1000))
}

function extractIp(c: Context): string {
  // Honor common proxy headers first; fall back to socket address.
  const fwd = c.req.header('x-forwarded-for')
  if (fwd) {
    const first = fwd.split(',')[0]?.trim()
    if (first) return first
  }
  const real = c.req.header('x-real-ip')
  if (real) return real.trim()
  return 'unknown'
}

export function ipRateLimit(): MiddlewareHandler {
  return async (c, next) => {
    // Don't rate-limit health checks or OPTIONS preflights.
    if (c.req.path === '/health' || c.req.method === 'OPTIONS') {
      return next()
    }
    const cap = ipCap()
    const retryAfter = takeToken(ipBuckets, extractIp(c), {
      capacity: cap,
      refillPerMinute: cap,
    })
    if (retryAfter !== null) {
      c.header('Retry-After', String(retryAfter))
      return c.json(
        {
          error: 'rate_limited',
          message: `Too many requests from this IP. Retry after ${retryAfter}s.`,
          statusCode: 429,
        },
        429,
      )
    }
    await next()
  }
}

/**
 * Per-API-key limiter. Bind in routes after the auth middleware has set
 * `c.var.auth` (the apiKeyId + plan).
 */
export function keyRateLimit(): MiddlewareHandler {
  return async (c, next) => {
    const auth = c.get('auth') as { apiKeyId?: string; plan?: string } | undefined
    if (!auth?.apiKeyId) {
      // Should not happen behind authMiddleware; fail open rather than block
      // a legitimate request.
      return next()
    }
    const cap = keyRpmForPlan(auth.plan ?? 'trial')
    const retryAfter = takeToken(keyBuckets, `key:${auth.apiKeyId}`, {
      capacity: cap,
      refillPerMinute: cap,
    })
    if (retryAfter !== null) {
      c.header('Retry-After', String(retryAfter))
      return c.json(
        {
          error: 'rate_limited',
          message: `API key rate limit exceeded (${cap} rpm). Retry after ${retryAfter}s.`,
          statusCode: 429,
        },
        429,
      )
    }
    await next()
  }
}

/** Test utility — clear all buckets between tests. */
export function _resetBuckets(): void {
  ipBuckets.clear()
  keyBuckets.clear()
}
