import { test, expect } from "@playwright/test"
import { collectPageErrors } from "./_helpers"

test.describe("smoke: /dashboard/review", () => {
  test("loads, items render, Mark resolved visible per row (or clean empty state)", async ({ page }) => {
    const errs = collectPageErrors(page)

    const res = await page.goto("/dashboard/review", { waitUntil: "domcontentloaded" })
    expect(res?.status(), "page returns 2xx").toBeLessThan(400)

    // Primary heading
    await expect(
      page.getByRole("heading", { level: 1, name: /Flagged items/i }),
    ).toBeVisible()

    // Either there are rows with a "Mark resolved" button per row, or the
    // empty state. Both are acceptable; we just need a non-empty UI and no
    // console errors.
    const resolveButtons = page.getByRole("button", { name: /Mark resolved/i })
    const emptyState = page.getByText(/Nothing to review|No items|All clear/i)

    await expect(async () => {
      const count = await resolveButtons.count()
      const empty = await emptyState.count()
      expect(count + empty, "rows with resolve buttons OR empty state").toBeGreaterThan(0)
    }).toPass({ timeout: 5_000 })

    errs.assertClean()
  })

  test("when rows render, every row exposes Open inquiry + (Mark resolved | Regenerate answer)", async ({ page }) => {
    // Regression guard for the recon-flagged "Action column has no visible
    // actions" claim. Verified false in source + SSR HTML on 2026-05-17;
    // this test locks the contract in place so a future canResolve/permission
    // regression is caught immediately.
    const errs = collectPageErrors(page)

    const res = await page.goto("/dashboard/review", { waitUntil: "domcontentloaded" })
    expect(res?.status()).toBeLessThan(400)

    // Skip the assertion when the queue is empty (the loose smoke above
    // already covers that path). We only care about the row contract here.
    const rows = page.locator("tbody tr")
    const rowCount = await rows.count()
    test.skip(rowCount === 0, "no flagged items — covered by smoke test")

    const openInquiry = page.getByTitle("Open inquiry")
    const markResolved = page.getByTitle("Mark resolved")
    const regenAnswer = page.getByTitle("Regenerate answer")

    // Open inquiry: rendered for every row (Link is unconditional).
    await expect(openInquiry).toHaveCount(rowCount)

    // Resolve action: rendered as either "Mark resolved" or "Regenerate
    // answer" depending on flag type. canResolve gates the whole thing —
    // when the test user is workspace owner, every row should have exactly
    // one resolve-style button.
    const resolveTotal = (await markResolved.count()) + (await regenAnswer.count())
    expect(resolveTotal, "every row gets a resolve-style action").toBe(rowCount)

    // Open inquiry links must point at the inquiry detail page with the
    // affected node focused (or at minimum, the inquiry itself).
    const firstHref = await openInquiry.first().getAttribute("href")
    expect(firstHref, "Open inquiry href").toMatch(/^\/dashboard\/inquiries\/[a-f0-9-]+/)

    errs.assertClean()
  })
})
