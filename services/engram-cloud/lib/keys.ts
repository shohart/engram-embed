import { createHash, randomBytes } from 'crypto'

export type KeyEnv = 'live' | 'test'

export interface GeneratedKey {
  /** Full plaintext key — only available at generation time, never stored */
  key: string
  /** SHA-256 hex digest — stored in DB for lookup */
  hash: string
  /** First 16 chars — safe to display in the UI */
  prefix: string
}

/**
 * Generate a new Engram API key.
 *
 * Format: ek_{env}_{24 random bytes base64url}
 * Example: ek_live_V3Xyz9AbCdEfGhIjKlMnOpQ
 *
 * The raw key is returned exactly once and must be surfaced to the user
 * immediately. Only the SHA-256 hash is persisted to the database.
 */
export function generateApiKey(env: KeyEnv = 'live'): GeneratedKey {
  const raw = randomBytes(24).toString('base64url')
  const key = `ek_${env}_${raw}`
  const hash = createHash('sha256').update(key).digest('hex')
  const prefix = key.slice(0, 16) // "ek_live_XXXXXXXX"
  return { key, hash, prefix }
}

/**
 * Hash an existing key for DB lookup.
 */
export function hashKey(key: string): string {
  return createHash('sha256').update(key).digest('hex')
}

