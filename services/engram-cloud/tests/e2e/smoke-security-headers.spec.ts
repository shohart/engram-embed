import { test, expect } from "@playwright/test"

/**
 * H8 2026-05-17 — smoke test for baseline security headers.
 *
 * Asserts every response /dashboard returns the conservative header set
 * applied by middleware.ts. /dashboard is authenticated and exercises the
 * "session-present" branch of the middleware. The unauth branches and
 * public routes are covered by the same applySecurityHeaders() helper, so
 * one route is sufficient to lock in regression coverage.
 *
 * NOTE: against a stale running server (the audit harness reuses :3001),
 * this spec will fail until the new middleware is deployed. That's by
 * design — the spec is the acceptance criterion, not a CI gate against
 * old code.
 */
test.describe("smoke: security headers", () => {
  test("/dashboard returns baseline security headers", async ({ page }) => {
    const res = await page.goto("/dashboard", { waitUntil: "domcontentloaded" })
    expect(res, "got a response").not.toBeNull()
    expect(res!.status(), "dashboard returns 2xx").toBeLessThan(400)

    const headers = res!.headers()

    expect(headers["x-frame-options"], "X-Frame-Options is DENY").toBe("DENY")
    expect(headers["x-content-type-options"], "X-Content-Type-Options is nosniff").toBe(
      "nosniff",
    )
    expect(
      headers["referrer-policy"],
      "Referrer-Policy is set (strict-origin-when-cross-origin or no-referrer for token routes)",
    ).toMatch(/strict-origin-when-cross-origin|no-referrer/)

    const csp = headers["content-security-policy"]
    expect(csp, "CSP header present").toBeTruthy()
    expect(csp, "CSP locks frame-ancestors to none").toContain("frame-ancestors 'none'")
    expect(csp, "CSP locks object-src to none").toContain("object-src 'none'")
    expect(csp, "CSP base-uri is self").toContain("base-uri 'self'")
  })
})
