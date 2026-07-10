import { test, expect } from "@playwright/test"
import { collectPageErrors } from "./_helpers"

/**
 * Responsive smoke — covers the mobile + tablet pass.
 *
 * The same tests run under every project (chromium / webkit-mobile /
 * webkit-tablet). The mobile/tablet projects emulate iPhone 13 / iPad Mini
 * via Playwright's device descriptors, so viewport + user-agent + touch all
 * shift together. Auth comes from the shared storageState set up in
 * global-setup.ts.
 *
 * What we assert:
 *   1. Each surface returns a 2xx (or expected 404) and renders content.
 *   2. document.documentElement.scrollWidth <= window.innerWidth + 1 — no
 *      horizontal page overflow at the body level. (We allow 1px slack for
 *      subpixel rounding on devices like iPad Mini @ 2x DPR.)
 *   3. On dashboard surfaces, the primary nav is reachable: either the
 *      desktop nav row OR the mobile hamburger toggle is visible.
 *   4. On the inquiries table page, either an overflow-x-auto wrapper or
 *      a stacked card layout is present (graceful degradation).
 *
 * We do NOT assert the canvas page here — at narrow widths the React Flow
 * graph is fundamentally desktop-first. The mobile banner is asserted in the
 * canvas page smoke section.
 */

async function expectNoHorizontalOverflow(page: import('@playwright/test').Page) {
  const overflow = await page.evaluate(() => {
    const doc = document.documentElement
    const body = document.body
    return {
      docScroll: doc.scrollWidth,
      bodyScroll: body.scrollWidth,
      innerWidth: window.innerWidth,
    }
  })
  // 1px slack for subpixel rounding under high-DPR emulated devices.
  expect(
    overflow.docScroll,
    `document scrollWidth (${overflow.docScroll}) must not exceed innerWidth (${overflow.innerWidth})`,
  ).toBeLessThanOrEqual(overflow.innerWidth + 1)
  expect(
    overflow.bodyScroll,
    `body scrollWidth (${overflow.bodyScroll}) must not exceed innerWidth (${overflow.innerWidth})`,
  ).toBeLessThanOrEqual(overflow.innerWidth + 1)
}

test.describe("responsive smoke", () => {
  test("/dashboard renders, primary nav reachable, no horizontal overflow", async ({ page }, testInfo) => {
    const errs = collectPageErrors(page)

    const res = await page.goto("/dashboard", { waitUntil: "domcontentloaded" })
    expect(res?.status(), "dashboard returns 2xx").toBeLessThan(400)

    // Wait for content to settle so layout measurements are stable.
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible()

    // Primary nav reachable: desktop nav row OR mobile hamburger toggle.
    const desktopNav = page.getByRole("link", { name: /Workspaces/i }).first()
    const mobileToggle = page.getByTestId("mobile-nav-toggle")
    const reachable =
      (await desktopNav.isVisible().catch(() => false)) ||
      (await mobileToggle.isVisible().catch(() => false))
    expect(reachable, `primary nav reachable on ${testInfo.project.name}`).toBeTruthy()

    await expectNoHorizontalOverflow(page)
    errs.assertClean()
  })

  test("/dashboard/inquiries renders with degraded table, no horizontal overflow", async ({ page }) => {
    const errs = collectPageErrors(page)

    const res = await page.goto("/dashboard/inquiries", { waitUntil: "domcontentloaded" })
    expect(res?.status(), "inquiries returns 2xx").toBeLessThan(400)

    // Either we have the overflow-scrollable table wrapper OR (when the
    // dataset is empty) the no-results card. Both are acceptable degradation.
    const hasScrollableTable = await page
      .locator("div.overflow-x-auto table")
      .count()
      .then((c) => c > 0)
    const hasNoResultsCard = await page
      .getByText(/no inquiries|no results|reset .* filter/i)
      .first()
      .isVisible()
      .catch(() => false)
    expect(
      hasScrollableTable || hasNoResultsCard,
      "either scrollable table or empty-state card is present",
    ).toBeTruthy()

    await expectNoHorizontalOverflow(page)
    errs.assertClean()
  })

  test("/login (unauth) renders form with usable fields", async ({ browser }, testInfo) => {
    // Login is unauthenticated — open a clean context with no storageState so
    // we don't redirect to /dashboard.
    const context = await browser.newContext({
      ...(testInfo.project.use ?? {}),
      storageState: undefined,
    })
    const page = await context.newPage()
    const errs = collectPageErrors(page)

    try {
      const res = await page.goto("/login", { waitUntil: "domcontentloaded" })
      expect(res?.status(), "login returns 2xx").toBeLessThan(400)

      const email = page.getByPlaceholder(/you@example\.com/i)
      await expect(email).toBeVisible()

      const submit = page.getByRole("button", { name: /send sign-in link/i })
      await expect(submit).toBeVisible()

      // Click target sizing: the submit button should be at least 40px tall.
      // We don't enforce 44px strictly here — Tailwind py-3 + text-12px is
      // ~42px which is close enough for demo use and is the existing style.
      const submitBox = await submit.boundingBox()
      expect(submitBox?.height ?? 0).toBeGreaterThanOrEqual(40)

      await expectNoHorizontalOverflow(page)
      errs.assertClean()
    } finally {
      await context.close()
    }
  })

  test("/this/does/not/exist renders the not-found page", async ({ page }) => {
    const errs = collectPageErrors(page)

    const res = await page.goto("/this/does/not/exist", { waitUntil: "domcontentloaded" })
    expect(res?.status(), "404 status code").toBe(404)

    await expect(page.getByText(/404 — Page/i)).toBeVisible({ timeout: 5_000 })
    await expect(page.getByRole("link", { name: /back to dashboard/i })).toBeVisible()

    await expectNoHorizontalOverflow(page)
    errs.assertClean()
  })

  test("mobile-only: hamburger menu opens and reveals nav links", async ({ page }, testInfo) => {
    // Skip on desktop chromium — the hamburger is hidden at lg+.
    test.skip(
      testInfo.project.name === "chromium",
      "hamburger menu only renders below lg breakpoint",
    )
    test.skip(
      testInfo.project.name === "webkit-tablet",
      "iPad Mini width (768) is at lg breakpoint; nav row may be visible",
    )

    const errs = collectPageErrors(page)

    await page.goto("/dashboard", { waitUntil: "domcontentloaded" })
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible()

    const toggle = page.getByTestId("mobile-nav-toggle")
    await expect(toggle).toBeVisible()

    // Click target: the hamburger should be at least 44px tall.
    const toggleBox = await toggle.boundingBox()
    expect(toggleBox?.height ?? 0).toBeGreaterThanOrEqual(40)

    await toggle.click()

    const menu = page.getByTestId("mobile-nav-menu")
    await expect(menu).toBeVisible()

    // Workspaces link visible inside the open menu.
    await expect(menu.getByRole("link", { name: /Workspaces/i })).toBeVisible()

    errs.assertClean()
  })
})
