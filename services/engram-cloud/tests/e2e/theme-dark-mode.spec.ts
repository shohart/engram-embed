import { test, expect } from "@playwright/test"
import { collectPageErrors } from "./_helpers"

test.describe("smoke: theme dark mode", () => {
  test("engram_theme=dark → html has .dark, bg reads as near-black, no console errors", async ({ page, context }) => {
    const errs = collectPageErrors(page)

    const baseURL = (test.info().project.use?.baseURL as string) ?? "http://localhost:3001"
    await context.addCookies([
      { name: "engram_theme", value: "dark", url: baseURL },
    ])

    const res = await page.goto("/dashboard", { waitUntil: "domcontentloaded" })
    expect(res?.status(), "dashboard returns 2xx").toBeLessThan(400)

    const htmlClass = await page.locator("html").getAttribute("class")
    expect(htmlClass ?? "").toMatch(/\bdark\b/)

    // Assert body background reads as a clearly dark color (luminance < 50
    // per channel). #111111 = 17,17,17.
    const bg = await page.evaluate(() => getComputedStyle(document.body).backgroundColor)
    const m = bg.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/)
    expect(m, `body background-color parses (${bg})`).not.toBeNull()
    const [r, g, b] = (m ?? ["", "0", "0", "0"]).slice(1).map(Number)
    expect(r, "red channel is dark").toBeLessThan(50)
    expect(g, "green channel is dark").toBeLessThan(50)
    expect(b, "blue channel is dark").toBeLessThan(50)

    errs.assertClean()
  })
})
