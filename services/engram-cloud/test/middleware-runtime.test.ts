import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * AUTH1 — middleware MUST declare `export const runtime = 'nodejs'`.
 *
 * Next.js defaults middleware to the edge runtime, which does NOT expose
 * non-NEXT_PUBLIC_ env vars at runtime. decodeSession() reads SESSION_SECRET
 * from process.env, so under the edge runtime its signature verification
 * silently fails and every /dashboard* request bounces to /login. Discovered
 * during 2026-05-14 production smoke testing (Phase 5 → Phase 8 cascade).
 *
 * This test reads middleware.ts as text and asserts the runtime declaration
 * is present. It is intentionally not a behaviour test — Next.js middleware
 * cannot be invoked in isolation without booting the framework — but as a
 * lightweight regression guard. If anyone removes or comments out the line,
 * this fails fast in CI.
 */
describe('middleware runtime', () => {
  it('declares export const runtime = "nodejs"', () => {
    const src = readFileSync(resolve(__dirname, '..', 'middleware.ts'), 'utf8')
    expect(src).toMatch(/^export\s+const\s+runtime\s*=\s*['"]nodejs['"]/m)
  })
})
