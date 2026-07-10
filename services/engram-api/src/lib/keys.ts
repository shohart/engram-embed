import { createHash, randomBytes } from 'crypto'

export function generateApiKey(env: 'live' | 'test' = 'live'): {
  key: string
  hash: string
  prefix: string
} {
  const raw = randomBytes(24).toString('base64url') // 32 chars URL-safe
  const key = `ek_${env}_${raw}`
  const hash = createHash('sha256').update(key).digest('hex')
  const prefix = key.slice(0, 16) // 'ek_live_xxxxxxxx'
  return { key, hash, prefix }
}

export function hashKey(key: string): string {
  return createHash('sha256').update(key).digest('hex')
}
