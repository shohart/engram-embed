import { test, expect } from "@playwright/test"
import { collectPageErrors } from "./_helpers"

test.describe("smoke: theme light mode", () => {
  test("engram_theme=light → html lacks .dark, bg reads as warm off-white, no console errors", async ({ page, context }) => {
    const errs = collectPageErrors(page)

    // Set the cookie before any navigation so the server-side resolver in
    // app/layout.tsx picks it up on the very first paint — that's the path
    // we care about (no flash-of-wrong-theme).
    const baseURL = (test.info().project.use?.baseURL as string) ?? "http://localhost:3001"
    await context.addCookies([
      { name: "engram_theme", value: "light", url: baseURL },
    ])

    const res = await page.goto("/dashboard", { waitUntil: "domcontentloaded" })
    expect(res?.status(), "dashboard returns 2xx").toBeLessThan(400)

    // Verify .dark is NOT on html — confirms the server-side resolver honored
    // the cookie value 'light'.
    const htmlClass = await page.locator("html").getAttribute("class")
    expect(htmlClass ?? "").not.toMatch(/\bdark\b/)

    // Verify the body background-color resolves to a light value. We don't
    // assert an exact RGB because warm off-white has multiple acceptable
    // values; we assert luminance > 200 (clearly light) for each channel.
    const bg = await page.evaluate(() => getComputedStyle(document.body).backgroundColor)
    const m = bg.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/)
    expect(m, `body background-color parses (${bg})`).not.toBeNull()
    const [r, g, b] = (m ?? ["", "0", "0", "0"]).slice(1).map(Number)
    expect(r, "red channel is light").toBeGreaterThan(200)
    expect(g, "green channel is light").toBeGreaterThan(200)
    expect(b, "blue channel is light").toBeGreaterThan(200)

    errs.assertClean()
  })
})
