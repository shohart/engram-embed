import { test, expect } from "@playwright/test"
import { collectPageErrors } from "./_helpers"

test.describe("smoke: /dashboard", () => {
  test("loads, primary heading visible, no console errors", async ({ page }) => {
    const errs = collectPageErrors(page)

    const res = await page.goto("/dashboard", { waitUntil: "domcontentloaded" })
    expect(res?.status(), "dashboard returns 2xx").toBeLessThan(400)

    // Sanity: we did not get bounced to /login.
    expect(page.url(), "stayed on /dashboard").toMatch(/\/dashboard(\?|$)/)

    // Primary H1 is the email local-part for the signed-in user.
    const h1 = page.getByRole("heading", { level: 1 })
    await expect(h1).toBeVisible()
    await expect(h1).toContainText(/dev/i)

    // Primary CTA region: the Workspaces nav link should be visible.
    await expect(page.getByRole("link", { name: /Workspaces/i }).first()).toBeVisible()

    errs.assertClean()
  })
})
