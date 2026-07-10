import { randomBytes, createHash } from 'node:crypto'
import postgres from 'postgres'

// Lightweight local client so we don't entangle with drizzle yet.
// Uses the same DATABASE_URL as lib/db.ts.
let _sql: ReturnType<typeof postgres> | null = null
function sql() {
  if (!_sql) _sql = postgres(process.env.DATABASE_URL!, { max: 4 })
  return _sql
}

const TOKEN_TTL_MINUTES = 20

function hashToken(raw: string): string {
  return createHash('sha256').update(raw).digest('hex')
}

export function generateMagicToken(): string {
  // 32 bytes → 43-char url-safe base64. Enough entropy for a short-lived link.
  return randomBytes(32).toString('base64url')
}

export async function issueMagicToken(opts: {
  email: string
  ip?: string | null
  userAgent?: string | null
}): Promise<{ token: string; expiresAt: Date }> {
  const token = generateMagicToken()
  const tokenHash = hashToken(token)
  const expiresAt = new Date(Date.now() + TOKEN_TTL_MINUTES * 60 * 1000)
  await sql()`
    INSERT INTO magic_tokens (email, token_hash, expires_at, ip, user_agent)
    VALUES (${opts.email.toLowerCase().trim()}, ${tokenHash}, ${expiresAt},
            ${opts.ip ?? null}, ${opts.userAgent ?? null})
  `
  return { token, expiresAt }
}

export type ConsumeResult =
  | { ok: true; email: string; accountId: string }
  | { ok: false; reason: 'not_found' | 'expired' | 'consumed' | 'no_account' }

/**
 * Consumes a magic-link token. Single-use: marks consumed_at atomically.
 * Requires an existing accounts row for the email (invite-gated).
 */
export async function consumeMagicToken(token: string): Promise<ConsumeResult> {
  const tokenHash = hashToken(token)
  const s = sql()

  // Atomic consume: UPDATE returning row only if not already consumed
  const [row] = await s<
    Array<{
      email: string
      expires_at: Date
      consumed_at: Date | null
    }>
  >`
    UPDATE magic_tokens
    SET consumed_at = NOW()
    WHERE token_hash = ${tokenHash} AND consumed_at IS NULL
    RETURNING email, expires_at, consumed_at
  `

  if (!row) {
    const [existing] = await s<Array<{ consumed_at: Date | null }>>`
      SELECT consumed_at FROM magic_tokens WHERE token_hash = ${tokenHash}
    `
    if (!existing) return { ok: false, reason: 'not_found' }
    return { ok: false, reason: 'consumed' }
  }

  if (row.expires_at.getTime() < Date.now()) {
    return { ok: false, reason: 'expired' }
  }

  const [account] = await s<Array<{ id: string }>>`
    SELECT id FROM accounts WHERE email = ${row.email}
  `
  if (!account) return { ok: false, reason: 'no_account' }

  return { ok: true, email: row.email, accountId: account.id }
}

/** Invalidate any outstanding tokens for this email. Used on logout-everywhere. */
export async function invalidateTokensForEmail(email: string): Promise<void> {
  await sql()`
    UPDATE magic_tokens
    SET consumed_at = NOW()
    WHERE email = ${email.toLowerCase().trim()} AND consumed_at IS NULL
  `
}

/** GC helper: remove old rows. Call from a cron eventually. */
export async function cleanupExpiredTokens(): Promise<number> {
  const result = await sql()`
    DELETE FROM magic_tokens
    WHERE expires_at < NOW() - INTERVAL '7 days'
  `
  return result.count
}
