import { test, expect } from "@playwright/test"
import { collectPageErrors } from "./_helpers"

/**
 * Click through every primary nav link from /dashboard and verify each
 * destination renders a non-empty page with no console errors.
 *
 * Note: the Review nav link includes a numeric badge child when there are
 * flagged items, so its accessible name is "Review 6" (or similar) — match
 * with a starts-with pattern, not an exact equality.
 */
const PRIMARY_LINKS: Array<{ name: RegExp; expectedPath: RegExp }> = [
  { name: /^Overview/i, expectedPath: /\/dashboard\/?$/ },
  { name: /^Workspaces/i, expectedPath: /\/dashboard\/workspaces/ },
  { name: /^Inquiries/i, expectedPath: /\/dashboard\/inquiries/ },
  { name: /^Review/i, expectedPath: /\/dashboard\/review/ },
  { name: /^Billing/i, expectedPath: /\/dashboard\/billing/ },
]

test.describe("smoke: primary nav", () => {
  test("every nav link routes cleanly", async ({ page }) => {
    const errs = collectPageErrors(page)

    await page.goto("/dashboard", { waitUntil: "domcontentloaded" })

    for (const link of PRIMARY_LINKS) {
      // Scope to the top nav so we don't collide with in-page links of the
      // same label (e.g. workspace cards that link to /dashboard/workspaces).
      const target = page.locator("nav").first().getByRole("link", { name: link.name }).first()
      await expect(target, `nav link ${link.name} visible`).toBeVisible()
      await Promise.all([
        page.waitForURL(link.expectedPath, { timeout: 15_000 }),
        target.click(),
      ])
      // Primary heading should be present on each destination.
      await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible({ timeout: 10_000 })
    }

    errs.assertClean()
  })
})
