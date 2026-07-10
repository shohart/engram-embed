'use server'

import { headers } from 'next/headers'
import postgres from 'postgres'
import { issueMagicToken } from '@/lib/auth/magic-link'
import { sendMagicLinkEmail } from '@/lib/auth/email'

let _sql: ReturnType<typeof postgres> | null = null
function sql() {
  if (!_sql) _sql = postgres(process.env.DATABASE_URL!, { max: 4 })
  return _sql
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

export async function requestMagicLink(
  email: string,
  next: string
): Promise<{ ok: boolean; message: string }> {
  const clean = email.trim().toLowerCase()
  if (!EMAIL_RE.test(clean) || clean.length > 254) {
    return { ok: false, message: 'Enter a valid email address.' }
  }

  // Privacy-safe: always return the same success copy whether the account
  // exists or not. Only send the email if the account actually exists.
  const genericSuccess = `If an account exists for ${clean}, a sign-in link is on the way.`

  try {
    const [account] = await sql()<Array<{ id: string }>>`
      SELECT id FROM accounts WHERE email = ${clean}
    `
    if (!account) {
      // No account → silently skip send, but still return success to avoid
      // email enumeration.
      return { ok: true, message: genericSuccess }
    }

    const h = await headers()
    const ip = h.get('cf-connecting-ip') || h.get('x-forwarded-for')?.split(',')[0]?.trim() || null
    const ua = h.get('user-agent') || null

    const { token } = await issueMagicToken({ email: clean, ip, userAgent: ua })
    const base = process.env.NEXT_PUBLIC_APP_URL || 'https://app.cartisien.com'
    const nextPath = next?.startsWith('/') ? next : '/dashboard'
    const link = `${base}/auth/verify?token=${encodeURIComponent(token)}&next=${encodeURIComponent(nextPath)}`
    await sendMagicLinkEmail({ email: clean, link, expiresInMinutes: 20 })
    return { ok: true, message: genericSuccess }
  } catch (e) {
    console.error('[login] requestMagicLink failed:', e)
    return { ok: false, message: 'Something went wrong. Try again in a moment.' }
  }
}
