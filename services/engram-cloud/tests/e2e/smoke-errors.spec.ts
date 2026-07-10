import { test, expect } from "@playwright/test"
import { collectPageErrors } from "./_helpers"

/**
 * Visiting a non-existent inquiry id should render the 404 page cleanly —
 * no uncaught exceptions, no console errors, and a recognizable 404 marker.
 *
 * The app does not ship a custom not-found.tsx, so Next.js serves its
 * built-in 404 ("This page could not be found"). We allow either that
 * text or a custom "404" string.
 */
test.describe("smoke: error pages", () => {
  test("non-existent inquiry id renders 404 cleanly", async ({ page }) => {
    const errs = collectPageErrors(page)

    const res = await page.goto("/dashboard/inquiries/00000000-0000-0000-0000-deadbeefdead", {
      waitUntil: "domcontentloaded",
    })
    expect(res?.status(), "404 status code").toBe(404)

    const notFoundMarker = page.getByText(/This page could not be found|404/i).first()
    await expect(notFoundMarker).toBeVisible({ timeout: 5_000 })

    errs.assertClean()
  })

  test("500 catch-all route is not reachable from a known surface", async () => {
    // The app does not currently ship a global error.tsx; deliberately
    // crashing the server from the e2e harness would require touching prod
    // code, which is out of scope for this phase. This test exists as a
    // placeholder so the audit report reflects the gap.
    test.skip(
      true,
      "no global error.tsx in app/; tracked in app-test-coverage-report.md as a gap",
    )
  })
})
