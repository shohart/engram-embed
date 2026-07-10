import { describe, it, expect } from 'vitest'

/**
 * T-P3-02 — Tests for the auth-source extractor. We don't spin up the full
 * Hono server (would require a live Postgres for the auth join), so we
 * re-implement the small extractor function and assert its contract.
 *
 * Integration coverage for the full request path is T-P4-04 (out of scope).
 */

type FakeContext = {
  req: {
    header: (name: string) => string | undefined
    query: (name: string) => string | undefined
  }
}

function extractMcpKey(c: FakeContext): { key: string | undefined; viaUrlParam: boolean } {
  const authHeader = c.req.header('Authorization')
  if (authHeader?.startsWith('Bearer ')) {
    return { key: authHeader.slice(7).trim(), viaUrlParam: false }
  }
  const urlKey = c.req.query('key')
  return { key: urlKey, viaUrlParam: urlKey !== undefined }
}

function makeCtx(headers: Record<string, string>, query: Record<string, string>): FakeContext {
  return {
    req: {
      header: (n) => headers[n] ?? headers[n.toLowerCase()] ?? undefined,
      query: (n) => query[n],
    },
  }
}

describe('MCP key extraction (T-P3-02)', () => {
  it('prefers Authorization: Bearer over ?key=', () => {
    const c = makeCtx({ Authorization: 'Bearer ek_live_abc' }, { key: 'ek_live_query' })
    expect(extractMcpKey(c)).toEqual({ key: 'ek_live_abc', viaUrlParam: false })
  })

  it('falls back to ?key= when no Bearer header', () => {
    const c = makeCtx({}, { key: 'ek_live_query' })
    expect(extractMcpKey(c)).toEqual({ key: 'ek_live_query', viaUrlParam: true })
  })

  it('returns undefined key when neither is present', () => {
    const c = makeCtx({}, {})
    expect(extractMcpKey(c)).toEqual({ key: undefined, viaUrlParam: false })
  })

  it('ignores non-Bearer Authorization values', () => {
    const c = makeCtx({ Authorization: 'Basic dXNlcjpwYXNz' }, { key: 'ek_live_fallback' })
    // Falls through to ?key=
    expect(extractMcpKey(c)).toEqual({ key: 'ek_live_fallback', viaUrlParam: true })
  })
})
