import { describe, it, expect } from 'vitest'

/**
 * Tests for the MCP route's module-load + auth glue.
 *
 * Sibling to mcp-auth.test.ts. We deliberately avoid spinning up the full
 * Hono server + Postgres (that lives in T-P4-04). Instead we re-implement
 * the small pieces under test — same pattern the T-P3-02 commit used for
 * the extractor — so the assertions stay focused and free of infra.
 *
 * Covers:
 *   1. The "is the engram-mcp constructor exposed?" probe added in the
 *      `fix: load MCP server export correctly` commit.
 *   2. The auth-extractor behaviour with the Authorization: Bearer header
 *      (success path, no deprecation signal).
 *   3. The deprecated ?key= path still works AND triggers the Sunset /
 *      Deprecation / Link headers added by T-P3-02 (54a87ae).
 */

// ──────────────────────────────────────────────────────────────────────────
// Re-implementations of the small in-route helpers under test.
// Keeping them inline matches the convention established in mcp-auth.test.ts
// and avoids dragging in db.ts (which would require a live Postgres).
// ──────────────────────────────────────────────────────────────────────────

type FakeContext = {
  headers: Record<string, string>
  req: {
    header: (name: string) => string | undefined
    query: (name: string) => string | undefined
  }
  header: (name: string, value: string) => void
}

function makeCtx(headers: Record<string, string>, query: Record<string, string>): FakeContext {
  const responseHeaders: Record<string, string> = {}
  return {
    headers: responseHeaders,
    req: {
      header: (n) => headers[n] ?? headers[n.toLowerCase()],
      query: (n) => query[n],
    },
    header: (name, value) => {
      responseHeaders[name] = value
    },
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

const URL_PARAM_SUNSET = 'Wed, 31 Dec 2026 23:59:59 GMT'

function applyUrlParamDeprecation(c: FakeContext): void {
  c.header('Sunset', URL_PARAM_SUNSET)
  c.header('Deprecation', 'true')
  c.header(
    'Link',
    '<https://docs.engram.dev/mcp#authorization>; rel="deprecation"; type="text/html"',
  )
}

/**
 * Mirrors the constructor-probe block added to mcp.ts. Given an already-loaded
 * module object, returns the constructor if one is exposed, otherwise
 * `undefined`. Done as a pure function so we can drive every branch.
 */
function probeMcpServerCtor(mod: Record<string, unknown>): unknown {
  const direct = mod.McpServer
  const fromDefault = (mod.default as { McpServer?: unknown } | undefined)?.McpServer
  const candidate = direct ?? fromDefault
  return typeof candidate === 'function' ? candidate : undefined
}

// ──────────────────────────────────────────────────────────────────────────
// Tests
// ──────────────────────────────────────────────────────────────────────────

describe('MCP route — engram-mcp constructor probe', () => {
  it('returns undefined when the module exposes no McpServer (current shipped shape)', () => {
    // The package's dist/server.d.ts is literally `export {};`. The probe
    // must NOT pretend a constructor exists — that was the original bug.
    expect(probeMcpServerCtor({})).toBeUndefined()
  })

  it('returns undefined when McpServer is present but not a function', () => {
    expect(probeMcpServerCtor({ McpServer: 'not-a-class' })).toBeUndefined()
    expect(probeMcpServerCtor({ McpServer: 42 })).toBeUndefined()
    expect(probeMcpServerCtor({ McpServer: {} })).toBeUndefined()
  })

  it('returns the constructor when McpServer is a named export function', () => {
    class FakeMcpServer {}
    const ctor = probeMcpServerCtor({ McpServer: FakeMcpServer })
    expect(typeof ctor).toBe('function')
    expect(ctor).toBe(FakeMcpServer)
  })

  it('returns the constructor when only a default export carries McpServer', () => {
    class FakeMcpServer {}
    const ctor = probeMcpServerCtor({ default: { McpServer: FakeMcpServer } })
    expect(ctor).toBe(FakeMcpServer)
  })

  it('prefers the named export over a default-nested constructor', () => {
    class Named {}
    class Defaulted {}
    const ctor = probeMcpServerCtor({ McpServer: Named, default: { McpServer: Defaulted } })
    expect(ctor).toBe(Named)
  })

  it('matches the real @cartisien/engram-mcp module shape (in-process McpServer exposed)', async () => {
    // The package now ships an in-process McpServer alongside the stdio bin,
    // so the probe finds a real constructor — this is what lets the route
    // serve the hosted MCP instead of short-circuiting to 501.
    const mod = (await import('@cartisien/engram-mcp')) as Record<string, unknown>
    const ctor = probeMcpServerCtor(mod)
    expect(typeof ctor).toBe('function')
  })
})

describe('MCP route — Authorization: Bearer auth', () => {
  it('extracts the key from Bearer and does not flag it as url-param', () => {
    const c = makeCtx({ Authorization: 'Bearer ek_live_header_key' }, {})
    const { key, viaUrlParam } = extractMcpKey(c)
    expect(key).toBe('ek_live_header_key')
    expect(viaUrlParam).toBe(false)
  })

  it('does not emit deprecation headers on the Bearer path', () => {
    const c = makeCtx({ Authorization: 'Bearer ek_live_header_key' }, {})
    const { viaUrlParam } = extractMcpKey(c)
    if (viaUrlParam) applyUrlParamDeprecation(c)
    expect(c.headers.Sunset).toBeUndefined()
    expect(c.headers.Deprecation).toBeUndefined()
    expect(c.headers.Link).toBeUndefined()
  })
})

describe('MCP route — deprecated ?key= auth + Sunset header', () => {
  it('still extracts the key from the ?key= query param', () => {
    const c = makeCtx({}, { key: 'ek_live_url_param_key' })
    const { key, viaUrlParam } = extractMcpKey(c)
    expect(key).toBe('ek_live_url_param_key')
    expect(viaUrlParam).toBe(true)
  })

  it('emits Sunset, Deprecation, and Link headers when viaUrlParam=true', () => {
    const c = makeCtx({}, { key: 'ek_live_url_param_key' })
    const { viaUrlParam } = extractMcpKey(c)
    expect(viaUrlParam).toBe(true)
    if (viaUrlParam) applyUrlParamDeprecation(c)
    expect(c.headers.Sunset).toBe(URL_PARAM_SUNSET)
    expect(c.headers.Deprecation).toBe('true')
    expect(c.headers.Link).toContain('rel="deprecation"')
    expect(c.headers.Link).toContain('https://docs.engram.dev/mcp#authorization')
  })
})
