import { cookies } from 'next/headers'

const COOKIE_NAME = 'engram_session'
const MAX_AGE_SECONDS = 60 * 60 * 24 * 30 // 30 days

function getSecret(): Uint8Array {
  const raw = process.env.SESSION_SECRET
  if (!raw || raw.length < 32) {
    throw new Error('SESSION_SECRET must be set and at least 32 chars')
  }
  return new TextEncoder().encode(raw)
}

export type SessionClaims = {
  email: string
  accountId: string
  issuedAt: number
  expiresAt: number
  /**
   * T-P3-04 — per-account session version. Bumping `accounts.session_version`
   * (via "Log out everywhere" / password rotation) invalidates every cookie
   * minted before the bump. Existing cookies missing this claim are treated
   * as version 1 (matches the DB default).
   */
  sessionVersion?: number
}

function b64urlEncode(buf: ArrayBuffer | Uint8Array): string {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf)
  let bin = ''
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i])
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function b64urlDecode(s: string): Uint8Array {
  const pad = 4 - (s.length % 4)
  const padded = pad === 4 ? s : s + '='.repeat(pad)
  const bin = atob(padded.replace(/-/g, '+').replace(/_/g, '/'))
  const view = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) view[i] = bin.charCodeAt(i)
  return view
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer
}

async function importKey(): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    'raw',
    toArrayBuffer(getSecret()),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign', 'verify']
  )
}

async function sign(payload: string): Promise<string> {
  const key = await importKey()
  const sig = await crypto.subtle.sign(
    'HMAC',
    key,
    toArrayBuffer(new TextEncoder().encode(payload))
  )
  return b64urlEncode(sig)
}

async function verifySig(payload: string, sig: string): Promise<boolean> {
  try {
    const key = await importKey()
    return await crypto.subtle.verify(
      'HMAC',
      key,
      toArrayBuffer(b64urlDecode(sig)),
      toArrayBuffer(new TextEncoder().encode(payload))
    )
  } catch {
    return false
  }
}

export async function encodeSession(claims: SessionClaims): Promise<string> {
  const payload = b64urlEncode(new TextEncoder().encode(JSON.stringify(claims)))
  const sig = await sign(payload)
  return `${payload}.${sig}`
}

export async function decodeSession(raw: string | undefined): Promise<SessionClaims | null> {
  if (!raw) return null
  const [payload, sig] = raw.split('.')
  if (!payload || !sig) return null
  if (!(await verifySig(payload, sig))) return null
  try {
    const json = new TextDecoder().decode(b64urlDecode(payload))
    const claims = JSON.parse(json) as SessionClaims
    if (!claims.email || !claims.accountId || !claims.expiresAt) return null
    if (claims.expiresAt < Math.floor(Date.now() / 1000)) return null
    return claims
  } catch {
    return null
  }
}

export async function setSessionCookie(claims: SessionClaims): Promise<void> {
  const jar = await cookies()
  jar.set(COOKIE_NAME, await encodeSession(claims), {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    maxAge: MAX_AGE_SECONDS,
  })
}

export async function clearSessionCookie(): Promise<void> {
  const jar = await cookies()
  jar.delete(COOKIE_NAME)
}

export async function readSessionFromCookie(): Promise<SessionClaims | null> {
  const jar = await cookies()
  return decodeSession(jar.get(COOKIE_NAME)?.value)
}

export function issueClaims(
  email: string,
  accountId: string,
  sessionVersion: number = 1
): SessionClaims {
  const now = Math.floor(Date.now() / 1000)
  return { email, accountId, issuedAt: now, expiresAt: now + MAX_AGE_SECONDS, sessionVersion }
}

export const SESSION_COOKIE_NAME = COOKIE_NAME
