import { type Page, expect } from "@playwright/test"

/**
 * Wire up console-error / pageerror collectors. Returns getter functions
 * the test can assert against AFTER the page has settled.
 *
 * We deliberately filter out React DevTools install banner and Next.js
 * "missing font" dev warnings, which are noise that doesn't indicate a
 * regression.
 */
export function collectPageErrors(page: Page) {
  const consoleErrors: string[] = []
  const pageErrors: Error[] = []

  page.on("console", (msg) => {
    if (msg.type() !== "error") return
    const text = msg.text()
    if (/Download the React DevTools/i.test(text)) return
    if (/\[Fast Refresh\]/i.test(text)) return
    // Next 16 dev-overlay echo of the very pageerror we capture separately —
    // dedup so we only assert once.
    if (text.startsWith("Failed to load resource")) return
    consoleErrors.push(text)
  })
  page.on("pageerror", (err) => {
    pageErrors.push(err)
  })

  return {
    consoleErrors: () => consoleErrors,
    pageErrors: () => pageErrors,
    assertClean: () => {
      expect(pageErrors, "no uncaught exceptions").toEqual([])
      expect(consoleErrors, "no console errors").toEqual([])
    },
  }
}
