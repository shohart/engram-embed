'use server'

import postgres from 'postgres'
import { redirect } from 'next/navigation'
import { getCurrentUser } from '@/lib/auth/user'
import { encodeSession, issueClaims, SESSION_COOKIE_NAME } from '@/lib/auth/session'
import { cookies } from 'next/headers'

let _sql: ReturnType<typeof postgres> | null = null
function sql() {
  if (!_sql) _sql = postgres(process.env.DATABASE_URL!, { max: 4 })
  return _sql
}

/**
 * T-P3-04 — bump `accounts.session_version`, then re-mint *this* browser's
 * cookie with the new version so the user stays signed in here. Every
 * other session that was minted with the old version will fail validation
 * on its next request and bounce to /login.
 */
export async function logoutEverywhere(): Promise<void> {
  const user = await getCurrentUser()
  if (!user) {
    redirect('/login')
  }

  const rows = await sql()<Array<{ session_version: number }>>`
    UPDATE accounts
    SET session_version = session_version + 1, updated_at = NOW()
    WHERE id = ${user.accountId}
    RETURNING session_version
  `

  const newVersion = rows[0]?.session_version ?? 1

  // Re-mint this browser's cookie with the new version so we don't kick the
  // user out of the tab they just clicked the button in.
  const claims = issueClaims(user.email, user.accountId, newVersion)
  const encoded = await encodeSession(claims)
  const jar = await cookies()
  jar.set(SESSION_COOKIE_NAME, encoded, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    maxAge: 60 * 60 * 24 * 30,
  })

  redirect('/dashboard/security?signed_out_others=1')
}
