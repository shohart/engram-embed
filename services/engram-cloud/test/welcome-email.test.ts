import { describe, it, expect, vi, beforeEach } from 'vitest'

/**
 * T-P3-01 — snapshot/grep test for the welcome email. Asserts the rendered
 * HTML and plaintext bodies never contain the API key (or the `ek_`
 * prefix), regardless of what an upstream caller passes.
 *
 * We mock Resend so the test doesn't try to hit the real mail API.
 */

const sendMock = vi.fn(async (_payload: any) => ({ data: { id: 'mock' }, error: null }))

vi.mock('resend', () => ({
  Resend: class {
    emails = { send: sendMock }
  },
}))

describe('sendWelcomeEmail (T-P3-01)', () => {
  beforeEach(() => {
    sendMock.mockClear()
    process.env.RESEND_API_KEY = 'test_key'
  })

  it('contains no apiKey / ek_ token in HTML or text body', async () => {
    const { sendWelcomeEmail } = await import('@/lib/email')

    await sendWelcomeEmail({
      email: 'pilot@example.com',
      // Pass a key on purpose; the new implementation MUST ignore it.
      apiKey: 'ek_live_canary_123456789ABCDEFGHIJKLMNOP',
      workspaceId: 'w-xyz',
      workspaceSlug: 'pilot-1234',
      plan: 'personal',
      isNew: true,
    })

    expect(sendMock).toHaveBeenCalledOnce()
    const payload = sendMock.mock.calls[0]![0]!

    const html = String(payload.html ?? '')
    const text = String(payload.text ?? '')

    expect(html).not.toMatch(/ek_live_/)
    expect(text).not.toMatch(/ek_live_/)
    expect(html).not.toContain('ek_live_canary_123456789ABCDEFGHIJKLMNOP')
    expect(text).not.toContain('ek_live_canary_123456789ABCDEFGHIJKLMNOP')
    // The reveal-in-dashboard CTA must exist instead.
    expect(html).toMatch(/Reveal my API key/i)
  })

  it('rotation email also redirects to dashboard (no key in body)', async () => {
    const { sendWelcomeEmail } = await import('@/lib/email')

    await sendWelcomeEmail({
      email: 'pilot@example.com',
      apiKey: 'ek_live_should_be_ignored_AAAAAAAAAAA',
      workspaceId: 'w-xyz',
      workspaceSlug: 'pilot-1234',
      plan: 'business',
      isNew: false,
    })

    const payload = sendMock.mock.calls[sendMock.mock.calls.length - 1]![0]!
    const html = String(payload.html ?? '')
    const text = String(payload.text ?? '')

    expect(html).not.toMatch(/ek_live_/)
    expect(text).not.toMatch(/ek_live_/)
    expect(html).toMatch(/rotated/i)
  })
})
