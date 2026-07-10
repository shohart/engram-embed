import { test, expect } from "@playwright/test"
import { collectPageErrors } from "./_helpers"

// dev@engram.test's seeded workspace. Same env the auth cookie is minted for.
const WORKSPACE_ID = "bf5dfda4-73ca-41f6-8152-bd4afc3e9abe"

test.describe("smoke: /dashboard/workspaces/[id] delete copy/affordance", () => {
  test("delete copy and affordance tell one consistent story", async ({ page }) => {
    const errs = collectPageErrors(page)

    const res = await page.goto(`/dashboard/workspaces/${WORKSPACE_ID}`, {
      waitUntil: "domcontentloaded",
    })
    expect(res?.status(), "page returns 2xx").toBeLessThan(400)

    // Danger zone section should exist regardless of which branch the UI lives in.
    const dangerZone = page.getByRole("heading", { name: /Danger zone/i })
    await expect(dangerZone).toBeVisible()

    // Contact-us disclaimer is the load-bearing copy for Option B.
    // It must point at hello@cartisien.com so users have a clear next step.
    const contactLink = page.getByRole("link", { name: /hello@cartisien\.com/i })
    const deleteButton = page.getByRole("button", { name: /^Delete workspace$/i })

    const hasContactLink = (await contactLink.count()) > 0
    const hasDeleteButton = (await deleteButton.count()) > 0

    // The contradiction guard: it is never OK to render BOTH a self-service
    // "Delete workspace" button AND a "contact us to delete" disclaimer.
    // Option A: button only (self-service), Option B: contact-us only.
    expect(
      !(hasContactLink && hasDeleteButton),
      "must not show both a Delete button and a contact-us-to-delete disclaimer",
    ).toBe(true)

    if (hasDeleteButton) {
      // Option A path: the destructive affordance must exist and be enabled.
      // (A disabled button alongside a contact-us link is the very bug we
      // just removed, so we forbid it here too.)
      await expect(deleteButton).toBeEnabled()
      // Page must NOT carry "contact us" language for deletion.
      await expect(page.getByText(/contact .* to delete/i)).toHaveCount(0)
    } else {
      // Option B path: the contact-us disclaimer is the only delete affordance.
      await expect(contactLink).toBeVisible()
      await expect(page.getByText(/to delete this workspace/i)).toBeVisible()
      // And there must be no orphaned "Delete workspace" button, disabled
      // or otherwise.
      await expect(deleteButton).toHaveCount(0)
    }

    errs.assertClean()
  })
})
