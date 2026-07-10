import postgres from 'postgres'
import { redirect } from 'next/navigation'
import { readSessionFromCookie, type SessionClaims } from './session'

let _sql: ReturnType<typeof postgres> | null = null
function sql() {
  if (!_sql) _sql = postgres(process.env.DATABASE_URL!, { max: 4 })
  return _sql
}

export type CurrentUser = {
  accountId: string
  email: string
  stripeCustomerId: string | null
}

/**
 * Returns the currently authenticated user, or null.
 *
 * T-P3-04 — validates the cookie's session_version claim against
 * `accounts.session_version` in the DB. A "Log out everywhere" UI bump or
 * a password change increments the DB value; old cookies are rejected at
 * the next request.
 *
 * Old cookies that lack the claim are treated as session_version = 1,
 * which matches the DB default so existing users aren't logged out on
 * the migration day.
 */
export async function getCurrentUser(): Promise<CurrentUser | null> {
  const session = await readSessionFromCookie()
  if (!session) return null

  const [account] = await sql()<
    Array<{
      id: string
      email: string
      stripe_customer_id: string | null
      session_version: number
    }>
  >`
    SELECT id, email, stripe_customer_id, session_version
    FROM accounts
    WHERE id = ${session.accountId}
  `
  if (!account) return null

  const cookieVersion = session.sessionVersion ?? 1
  if (cookieVersion !== account.session_version) {
    // Cookie was minted before a "log out everywhere" bump (or before a
    // password rotation). Returning null forces the caller's redirect to
    // /login.
    return null
  }

  return {
    accountId: account.id,
    email: account.email,
    stripeCustomerId: account.stripe_customer_id,
  }
}

/**
 * For server components / route handlers that require auth.
 * Redirects to /login if not authenticated.
 */
export async function requireUser(): Promise<CurrentUser> {
  const user = await getCurrentUser()
  if (!user) redirect('/login')
  return user
}

/**
 * For API routes that return JSON 401 rather than redirecting.
 * Throws a special marker the caller can check.
 */
export async function requireUserJson(): Promise<CurrentUser | { __unauthorized: true }> {
  const user = await getCurrentUser()
  if (!user) return { __unauthorized: true }
  return user
}

export type { SessionClaims }
