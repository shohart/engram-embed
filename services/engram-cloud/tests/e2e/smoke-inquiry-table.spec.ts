import { test, expect } from "@playwright/test"
import { collectPageErrors } from "./_helpers"

test.describe("smoke: /dashboard/inquiries", () => {
  test("table renders, filters interact, archive available", async ({ page }) => {
    const errs = collectPageErrors(page)

    const res = await page.goto("/dashboard/inquiries", { waitUntil: "domcontentloaded" })
    expect(res?.status(), "page returns 2xx").toBeLessThan(400)

    // Primary heading
    const h1 = page.getByRole("heading", { level: 1, name: /Inquiry history/i })
    await expect(h1).toBeVisible()

    // Table renders. The component always emits a <table> when there is at
    // least one workspace, even with zero rows.
    const table = page.locator("table").first()
    await expect(table).toBeVisible()

    // Filter chips: the date preset row carries chips like "All", "Today",
    // "7d", "30d". Toggle one and assert URL updates.
    const sevenDay = page.getByRole("button", { name: /^7d$/i }).first()
    if (await sevenDay.count()) {
      await sevenDay.click()
      await page.waitForURL(/datePreset=7d/, { timeout: 5_000 })
    }

    // Search input accepts text (form-driven, so just verify the input echoes).
    const search = page.getByPlaceholder(/Search inquiries/i)
    await expect(search).toBeVisible()
    await search.fill("budget")
    await expect(search).toHaveValue("budget")
    await search.fill("")

    // "Custom" date toggle reveals From / To labels.
    const customBtn = page.getByRole("button", { name: /^Custom$/ })
    await expect(customBtn).toBeVisible()
    await customBtn.click()
    await expect(page.getByText(/^From$/)).toBeVisible()
    await expect(page.getByText(/^To$/)).toBeVisible()

    // Archive action: every row should have an Archive control. If the table
    // is empty we skip — but the dev DB has rows.
    const archiveButtons = page.getByRole("button", { name: /^Archive$/i })
    const archiveCount = await archiveButtons.count()
    expect(archiveCount, "at least one archive button visible per row").toBeGreaterThan(0)

    errs.assertClean()
  })
})
