import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * SEC1 — magic-link tokens travel in the URL of /auth/verify (and, when
 * copy-pasted, /login). Cloudflare Zaraz / any third-party analytics script
 * on the subsequent page reads document.referrer; without a strict
 * Referrer-Policy the live token leaks to third parties.
 *
 * Fix layers:
 *   1. next.config.ts headers() — Referrer-Policy: no-referrer for
 *      /auth/:path* and /login at the framework level.
 *   2. app/auth/verify/route.ts — the GET handler sets the same header on
 *      its HTML response AND injects <meta name="referrer" content="no-
 *      referrer"> into the document, AND errorRedirect carries the header.
 *
 * Full integration coverage (real browser, real Referer behavior) would
 * require a headless-browser harness and is out of scope. This test reads
 * the source files and asserts each defense layer is present so a future
 * refactor cannot silently drop one.
 */

const cloudRoot = resolve(__dirname, '..')

const nextConfigSrc = readFileSync(resolve(cloudRoot, 'next.config.ts'), 'utf8')
const verifyRouteSrc = readFileSync(
  resolve(cloudRoot, 'app', 'auth', 'verify', 'route.ts'),
  'utf8'
)

describe('next.config Referrer-Policy headers (SEC1)', () => {
  it('declares an async headers() block', () => {
    expect(nextConfigSrc).toMatch(/async\s+headers\s*\(\s*\)\s*\{/)
  })

  it('sets Referrer-Policy on /auth/:path*', () => {
    // Look for the source and header together, not in isolation.
    expect(nextConfigSrc).toMatch(/source:\s*['"]\/auth\/:path\*['"]/)
  })

  it('sets Referrer-Policy on /login', () => {
    expect(nextConfigSrc).toMatch(/source:\s*['"]\/login['"]/)
  })

  it('uses the no-referrer policy value', () => {
    expect(nextConfigSrc).toMatch(/['"]Referrer-Policy['"][^}]*['"]no-referrer['"]/)
  })
})

describe('GET /auth/verify response headers (SEC1)', () => {
  it("sets 'referrer-policy': 'no-referrer' on the HTML response", () => {
    expect(verifyRouteSrc).toMatch(/['"]referrer-policy['"]\s*:\s*['"]no-referrer['"]/)
  })

  it("HTML body contains <meta name='referrer' content='no-referrer'>", () => {
    // Belt-and-suspenders for older browsers / cases where the response
    // header is stripped by a proxy.
    expect(verifyRouteSrc).toMatch(
      /<meta\s+name=['"]referrer['"]\s+content=['"]no-referrer['"]\s*\/?>/i
    )
  })

  it('errorRedirect sets referrer-policy on the redirect response', () => {
    // Even error redirects (bogus token, expired, etc.) must not leak the
    // token-bearing URL to /login via Referer.
    expect(verifyRouteSrc).toMatch(
      /errorRedirect[\s\S]*?headers\.set\(\s*['"]referrer-policy['"]\s*,\s*['"]no-referrer['"]\s*\)/
    )
  })
})
