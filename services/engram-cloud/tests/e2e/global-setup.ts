import { chromium, type FullConfig } from "@playwright/test"
import { createHmac } from "node:crypto"
import { readFileSync, writeFileSync } from "node:fs"
import path from "node:path"

/**
 * Mint a real engram_session cookie (same wire format as
 * lib/auth/session.ts encodeSession) and persist it as a Playwright storage
 * state file. The cookie value never lands on disk except inside that state
 * file, which is in .gitignore territory under tests/e2e/.storage-state.json.
 */

const COOKIE_NAME = "engram_session"
const DEV_EMAIL = "dev@engram.test"
const STORAGE_PATH = path.join(__dirname, ".storage-state.json")

function b64url(buf: Buffer): string {
  return buf.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "")
}

function loadEnvLocal(): Record<string, string> {
  // Resolve the live .env.local from the running deploy, not this worktree.
  // The dev server at :3001 runs from /home/cartisien/engram-truth-canvas/...
  // and that is the env we have to match (same SESSION_SECRET).
  const candidates = [
    path.resolve(__dirname, "../../.env.local"),
    "/home/cartisien/engram-truth-canvas/services/engram-cloud/.env.local",
  ]
  for (const p of candidates) {
    try {
      const raw = readFileSync(p, "utf8")
      const env: Record<string, string> = {}
      for (const line of raw.split("\n")) {
        const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/i)
        if (!m) continue
        let val = m[2]
        if ((val.startsWith("\"") && val.endsWith("\"")) || (val.startsWith("'") && val.endsWith("'"))) {
          val = val.slice(1, -1)
        }
        env[m[1]] = val
      }
      if (env.SESSION_SECRET) return env
    } catch {
      // try next candidate
    }
  }
  throw new Error("Could not locate .env.local with SESSION_SECRET")
}

async function resolveAccountId(env: Record<string, string>, email: string): Promise<string> {
  const dbUrl = env.DATABASE_URL
  if (!dbUrl) throw new Error("DATABASE_URL missing from .env.local")
  // Use postgres.js — already a dep of engram-cloud — to look up the account.
  const postgres = (await import("postgres")).default
  const sql = postgres(dbUrl, { max: 1 })
  try {
    const rows = await sql<{ id: string; session_version: number | null }[]>`
      SELECT id, session_version FROM accounts WHERE email = ${email} LIMIT 1
    `
    if (rows.length === 0) throw new Error(`No account row for ${email}`)
    // Stash session_version on the env object for the caller.
    env.__SESSION_VERSION = String(rows[0].session_version ?? 1)
    return rows[0].id
  } finally {
    await sql.end({ timeout: 5 })
  }
}

function encodeSession(claims: object, secret: string): string {
  const payloadJson = JSON.stringify(claims)
  const payload = b64url(Buffer.from(payloadJson, "utf8"))
  const sig = createHmac("sha256", secret).update(payload).digest()
  return `${payload}.${b64url(sig)}`
}

export default async function globalSetup(_config: FullConfig) {
  const env = loadEnvLocal()
  const secret = env.SESSION_SECRET
  if (!secret || secret.length < 32) {
    throw new Error("SESSION_SECRET missing or too short")
  }

  const accountId = await resolveAccountId(env, DEV_EMAIL)
  const sessionVersion = Number(env.__SESSION_VERSION ?? "1")

  const now = Math.floor(Date.now() / 1000)
  const claims = {
    email: DEV_EMAIL,
    accountId,
    issuedAt: now,
    expiresAt: now + 60 * 60 * 24 * 30,
    sessionVersion,
  }
  const cookieValue = encodeSession(claims, secret)

  // Persist via a real browser context so Playwright accepts the storage state
  // format on later runs.
  const baseUrlEnv = process.env.E2E_BASE_URL ?? `http://localhost:${process.env.E2E_PORT ?? "3001"}`
  const url = new URL(baseUrlEnv)

  const browser = await chromium.launch()
  const context = await browser.newContext()
  await context.addCookies([
    {
      name: COOKIE_NAME,
      value: cookieValue,
      domain: url.hostname,
      path: "/",
      httpOnly: true,
      secure: false,
      sameSite: "Lax",
      expires: claims.expiresAt,
    },
  ])
  await context.storageState({ path: STORAGE_PATH })
  await browser.close()

  // Defense-in-depth: never log the cookie value, never write it anywhere
  // other than the storage state file. Mask any accidental references.
  const masked = "<minted session cookie redacted>"
  // eslint-disable-next-line no-console
  console.log(`[global-setup] session cookie minted for ${DEV_EMAIL} (${masked})`)

  // Also drop a sidecar JSON so spec files can read accountId for assertions
  // without re-querying the DB.
  writeFileSync(
    path.join(__dirname, ".session-meta.json"),
    JSON.stringify({ email: DEV_EMAIL, accountId, expiresAt: claims.expiresAt }, null, 2),
  )
}
