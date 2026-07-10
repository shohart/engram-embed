import { test, expect } from "@playwright/test"

test.describe("smoke: edge hover tooltip", () => {
  test("hovering an edge for 2s fades in a tooltip explaining the connection", async ({ page }) => {
    // Find a real inquiry to render the canvas.
    await page.goto("/dashboard/inquiries", { waitUntil: "domcontentloaded" })
    const href = await page
      .locator('a[href^="/dashboard/inquiries/"]')
      .first()
      .getAttribute("href")
    expect(href).toBeTruthy()
    await page.goto(href!, { waitUntil: "networkidle" })
    await page.waitForTimeout(1200)

    // Each edge renders a transparent wide hit-path. Grab the first one.
    const edgeGroup = page.locator(".react-flow__edge").first()
    await expect(edgeGroup).toBeVisible()
    const hitPath = edgeGroup.locator('path[stroke="transparent"]').first()
    await expect(hitPath).toBeAttached()

    // Tooltip exists in the DOM but starts invisible (opacity-0).
    const tooltip = page.locator('[data-testid^="edge-tooltip-"]').first()
    await expect(tooltip).toBeAttached()
    await expect(tooltip).toHaveAttribute("aria-hidden", "true")

    // Hover and wait past the 2s threshold.
    await hitPath.hover({ force: true })
    await page.waitForTimeout(2400)
    await expect(tooltip).toHaveAttribute("aria-hidden", "false")
    await expect(tooltip).toBeVisible()
    await page.screenshot({ path: "/tmp/edge-tooltip-hover.png", fullPage: false })

    // Move away — tooltip flips back to hidden.
    await page.mouse.move(10, 10)
    await page.waitForTimeout(300)
    await expect(tooltip).toHaveAttribute("aria-hidden", "true")
  })
})
