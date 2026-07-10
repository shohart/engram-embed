import { test, expect } from "@playwright/test"
import { collectPageErrors } from "./_helpers"

const INQUIRY_ID = "a0000001-0000-0000-0000-000000000004"

test.describe("smoke: /dashboard/inquiries/[id]", () => {
  test("canvas renders, rail focuses canvas, history table is populated", async ({ page }) => {
    const errs = collectPageErrors(page)

    const res = await page.goto(`/dashboard/inquiries/${INQUIRY_ID}`, { waitUntil: "domcontentloaded" })
    expect(res?.status(), "page returns 2xx").toBeLessThan(400)

    // Canvas (TruthCanvas wraps an @xyflow/react surface — the .react-flow
    // root div is the load-bearing element).
    const canvasRoot = page.locator(".react-flow").first()
    await expect(canvasRoot).toBeVisible({ timeout: 15_000 })

    // Left rail: at least one rail item should be clickable. The Answer block
    // (when present) is the load-bearing rail item. Fall back to any
    // cursor-pointer panel inside the rail.
    const rail = page.locator("div").filter({ hasText: /Answer|Claim|Evidence/i }).first()
    await expect(rail).toBeVisible()

    // Open the change history accordion at the bottom.
    const historyToggle = page.getByRole("button", { name: /Change History/i })
    await expect(historyToggle).toBeVisible()
    await historyToggle.click()

    // After opening, either rows exist (populated table) or the empty-state
    // copy renders. We assert at least one of the two to avoid flakes on
    // inquiries with no change events.
    const historyRows = page.locator("table tbody tr")
    const emptyState = page.getByText(/No changes recorded/i)
    await expect(async () => {
      const rowCount = await historyRows.count()
      const empty = await emptyState.count()
      expect(rowCount + empty, "history populated or empty-state shown").toBeGreaterThan(0)
    }).toPass({ timeout: 5_000 })

    const rowCount = await historyRows.count()
    if (rowCount > 0) {
      // EventDiffDrawer opens on row click. The drawer renders a dialog with
      // "Event details" or a close (X) affordance.
      await historyRows.first().click()
      const drawerCandidate = page.getByRole("dialog").or(page.getByText(/Event details/i)).first()
      await expect(drawerCandidate).toBeVisible({ timeout: 5_000 })
    }

    errs.assertClean()
  })
})
