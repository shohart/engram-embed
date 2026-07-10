import { test, expect } from "@playwright/test"
import { collectPageErrors } from "./_helpers"

test.describe("smoke: theme toggle", () => {
  test("clicking the toggle flips between dark and light and persists the cookie", async ({ page, context }) => {
    const errs = collectPageErrors(page)

    const baseURL = (test.info().project.use?.baseURL as string) ?? "http://localhost:3001"
    await context.addCookies([
      { name: "engram_theme", value: "dark", url: baseURL },
    ])

    const res = await page.goto("/dashboard", { waitUntil: "domcontentloaded" })
    expect(res?.status(), "dashboard returns 2xx").toBeLessThan(400)

    const toggle = page.getByTestId("theme-toggle")
    await expect(toggle, "toggle is rendered in dashboard nav").toBeVisible()

    // Start: dark.
    await expect(toggle).toHaveAttribute("data-theme-choice", "dark")
    await expect(page.locator("html")).toHaveClass(/\bdark\b/)

    // dark → light.
    await toggle.click()
    await expect(toggle).toHaveAttribute("data-theme-choice", "light")
    await expect(page.locator("html")).not.toHaveClass(/\bdark\b/)
    const cookiesAfterLight = await context.cookies()
    expect(
      cookiesAfterLight.find((c) => c.name === "engram_theme")?.value,
      "cookie says light",
    ).toBe("light")

    // light → dark (full round-trip, no system state in between).
    await toggle.click()
    await expect(toggle).toHaveAttribute("data-theme-choice", "dark")
    await expect(page.locator("html")).toHaveClass(/\bdark\b/)
    const cookiesAfterDark = await context.cookies()
    expect(
      cookiesAfterDark.find((c) => c.name === "engram_theme")?.value,
      "cookie says dark",
    ).toBe("dark")

    // Persistence: reload, expect still-dark.
    await page.reload({ waitUntil: "domcontentloaded" })
    await expect(toggle).toHaveAttribute("data-theme-choice", "dark")
    await expect(page.locator("html")).toHaveClass(/\bdark\b/)

    errs.assertClean()
  })
})
