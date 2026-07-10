import { describe, it, expect } from 'vitest'

/**
 * H7 — Method discovery / Allow header coverage.
 *
 * The recon scanner flagged `GET /api/inquiries` returning a 405 without an
 * Allow header. Root cause: routes that export only a subset of HTTP methods
 * (e.g. only POST) fall through to Next.js's default 405 path, which doesn't
 * set Allow.
 *
 * Fix: every API route now exports an explicit `OPTIONS` handler that returns
 * 204 + `Allow: <supported methods>`. The collection route also exports an
 * explicit GET that returns 405 + Allow, since that's the specific
 * scanner-visible request shape.
 *
 * These tests import the route handlers directly (no HTTP layer needed) and
 * assert the response status + Allow header. They run in the node vitest
 * environment, same as the rest of services/engram-cloud/test/**.
 */

// Bare collection — recon-flagged route.
import * as inquiriesRoute from '@/app/api/inquiries/route'
// Sibling POST-only route — representative of the fanout patch.
import * as regenerateRoute from '@/app/api/inquiries/[id]/regenerate-answer/route'

describe('OPTIONS /api/inquiries', () => {
  it('returns 204 with Allow: POST, OPTIONS', async () => {
    const res = await inquiriesRoute.OPTIONS()
    expect(res.status).toBe(204)
    expect(res.headers.get('Allow')).toBe('POST, OPTIONS')
  })
})

describe('GET /api/inquiries (recon finding)', () => {
  it('returns 405 with Allow: POST, OPTIONS', async () => {
    const res = await inquiriesRoute.GET()
    expect(res.status).toBe(405)
    expect(res.headers.get('Allow')).toBe('POST, OPTIONS')
  })
})

describe('OPTIONS /api/inquiries/[id]/regenerate-answer', () => {
  it('returns 204 with Allow: POST, OPTIONS', async () => {
    const res = await regenerateRoute.OPTIONS()
    expect(res.status).toBe(204)
    expect(res.headers.get('Allow')).toBe('POST, OPTIONS')
  })
})
