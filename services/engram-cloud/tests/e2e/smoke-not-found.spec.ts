import { test, expect } from "@playwright/test"
import { collectPageErrors } from "./_helpers"

/**
 * P3 not-found remediation: bad UUIDs and unknown routes should render the
 * custom not-found pages cleanly (no blank body, no 500, no console errors).
 *
 * - app/dashboard/inquiries/[id]/not-found.tsx — segment-scoped 404 for
 *   inquiries that 404 via notFound() in the loader (DB miss or malformed UUID).
 * - app/not-found.tsx — root 404 for anything else that doesn't match a route.
 */
test.describe("smoke: not-found pages", () => {
  test("malformed inquiry id renders the inquiry not-found page", async ({ page }) => {
    const errs = collectPageErrors(page)

    const res = await page.goto("/dashboard/inquiries/not-a-valid-uuid", {
      waitUntil: "domcontentloaded",
    })
    expect(res?.status(), "404 status code").toBe(404)

    // Segment-scoped not-found copy. The 404 marker label + the inquiry-specific
    // heading must both render so we know we hit the inquiry not-found (not
    // the root one).
    await expect(page.getByText(/404 — Inquiry/i)).toBeVisible({ timeout: 5_000 })
    await expect(page.getByText(/could not find that inquiry/i)).toBeVisible()

    // "Back to inquiries" link must be present and point at the index.
    const backLink = page.getByRole("link", { name: /back to inquiries/i })
    await expect(backLink).toBeVisible()
    await expect(backLink).toHaveAttribute("href", "/dashboard/inquiries")

    errs.assertClean()
  })

  test("valid-shape but nonexistent inquiry id renders the inquiry not-found page", async ({ page }) => {
    const errs = collectPageErrors(page)

    const res = await page.goto("/dashboard/inquiries/00000000-0000-0000-0000-000000000000", {
      waitUntil: "domcontentloaded",
    })
    expect(res?.status(), "404 status code").toBe(404)

    await expect(page.getByText(/404 — Inquiry/i)).toBeVisible({ timeout: 5_000 })
    await expect(page.getByText(/could not find that inquiry/i)).toBeVisible()

    errs.assertClean()
  })

  test("unknown root route renders the root not-found page", async ({ page }) => {
    const errs = collectPageErrors(page)

    const res = await page.goto("/marketing/something-that-does-not-exist", {
      waitUntil: "domcontentloaded",
    })
    expect(res?.status(), "404 status code").toBe(404)

    // Root not-found copy — distinct from the inquiry-segment copy.
    await expect(page.getByText(/404 — Page/i)).toBeVisible({ timeout: 5_000 })
    await expect(page.getByText(/could not find that page/i)).toBeVisible()

    // "Back to dashboard" link must be present.
    const backLink = page.getByRole("link", { name: /back to dashboard/i })
    await expect(backLink).toBeVisible()
    await expect(backLink).toHaveAttribute("href", "/dashboard")

    errs.assertClean()
  })
})
