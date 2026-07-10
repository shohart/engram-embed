import { Hono } from 'hono'
import type { Context } from 'hono'
import { eq, and } from 'drizzle-orm'
import { db, apiKeys, workspaces, accounts, subscriptions } from '../db.js'
import { hashKey } from '../lib/keys.js'
import { getEngram } from '../lib/engram.js'
import type { Plan } from '../lib/plans.js'

const mcp = new Hono()

function redactKey(key: string): string {
  return key.slice(0, 12) + '****'
}

// MCP routes authenticate via ?key= query param (not Authorization header),
// so the key is part of the URL and must be scrubbed by the logging middleware.
async function resolveMcpAuth(rawKey: string | undefined): Promise<
  | { ok: true; workspaceId: string; accountId: string; plan: Plan }
  | { ok: false; status: 401 | 402; error: string; message: string }
> {
  if (!rawKey?.startsWith('ek_')) {
    return { ok: false, status: 401, error: 'unauthorized', message: 'Missing or invalid ?key= query param.' }
  }

  const keyHash = hashKey(rawKey)

  const rows = await db
    .select({
      workspaceId: workspaces.id,
      accountId: accounts.id,
      plan: subscriptions.plan,
      subStatus: subscriptions.status,
      trialEndsAt: subscriptions.trialEndsAt,
      apiKeyStatus: apiKeys.status,
      revokedAt: apiKeys.revokedAt,
    })
    .from(apiKeys)
    .innerJoin(workspaces, eq(apiKeys.workspaceId, workspaces.id))
    .innerJoin(accounts, eq(workspaces.accountId, accounts.id))
    .innerJoin(subscriptions, eq(subscriptions.accountId, accounts.id))
    .where(and(eq(apiKeys.keyHash, keyHash), eq(apiKeys.status, 'active')))
    .limit(1)

  const row = rows[0]
  if (!row || row.revokedAt !== null) {
    return { ok: false, status: 401, error: 'unauthorized', message: 'API key not found or revoked.' }
  }
  if (row.subStatus === 'canceled') {
    return { ok: false, status: 401, error: 'unauthorized', message: 'Subscription canceled.' }
  }
  if (row.subStatus === 'trialing' && row.trialEndsAt !== null && row.trialEndsAt < new Date()) {
    return { ok: false, status: 402, error: 'trial_expired', message: 'Trial expired. Upgrade at https://app.engram.dev/billing' }
  }

  // Update last_used_at async
  void db
    .update(apiKeys)
    .set({ lastUsedAt: new Date() })
    .where(eq(apiKeys.keyHash, keyHash))
    .catch((err: unknown) => console.error('[mcp] Failed to update last_used_at:', err))

  return { ok: true, workspaceId: row.workspaceId, accountId: row.accountId, plan: row.plan as Plan }
}

/**
 * T-P3-02 — accept the API key via Authorization: Bearer (preferred) OR via
 * the legacy ?key=… query param (deprecated; clients should migrate).
 *
 * The deprecated transport still works, but the response is decorated with
 * the standard `Sunset` header (RFC 8594) and a `Deprecation` header so
 * downstream clients log the warning automatically.
 */
function extractMcpKey(c: Context): { key: string | undefined; viaUrlParam: boolean } {
  const authHeader = c.req.header('Authorization')
  if (authHeader?.startsWith('Bearer ')) {
    return { key: authHeader.slice(7).trim(), viaUrlParam: false }
  }
  const urlKey = c.req.query('key')
  return { key: urlKey, viaUrlParam: urlKey !== undefined }
}

/** Sunset date for the URL-param transport. Will be removed in v2.1.0. */
const URL_PARAM_SUNSET = 'Wed, 31 Dec 2026 23:59:59 GMT'

function applyUrlParamDeprecation(c: Context, workspace_id: string, rawKey: string | undefined): void {
  c.header('Sunset', URL_PARAM_SUNSET)
  c.header('Deprecation', 'true')
  c.header(
    'Link',
    '<https://docs.engram.dev/mcp#authorization>; rel="deprecation"; type="text/html"',
  )
  console.warn(
    `[mcp] Deprecated URL-param auth used for workspace=${workspace_id} key=${redactKey(rawKey ?? '')}. Switch to Authorization: Bearer.`,
  )
}

// GET /mcp/:workspace_id — SSE stream for MCP protocol.
// NEVER log the full URL — it carries the API key. Scrubbing lives in index.ts.
mcp.get('/:workspace_id', async (c) => {
  const { workspace_id } = c.req.param()
  const { key: rawKey, viaUrlParam } = extractMcpKey(c)

  const auth = await resolveMcpAuth(rawKey)
  if (!auth.ok) {
    return c.json({ error: auth.error, message: auth.message, statusCode: auth.status }, auth.status)
  }

  // Validate that the key's workspace matches the URL param
  if (auth.workspaceId !== workspace_id) {
    return c.json({ error: 'forbidden', message: 'Key does not belong to this workspace.', statusCode: 403 }, 403)
  }

  if (viaUrlParam) applyUrlParamDeprecation(c, workspace_id, rawKey)

  console.log(`[mcp] SSE connect workspace=${workspace_id} key=${redactKey(rawKey ?? '')} via=${viaUrlParam ? 'url-param' : 'bearer'}`)

  const engram = await getEngram(workspace_id)

  // V1: in-process MCP handler via @cartisien/engram-mcp
  // Import dynamically so missing package doesn't break the whole service.
  // NOTE: @cartisien/engram-mcp currently ships as a stdio executable with no
  // public library exports (its dist/server.d.ts is `export {};`). Treat the
  // module as an unknown record and check for `McpServer` at runtime — if the
  // package has not yet been refactored to expose an in-process constructor,
  // this branch returns 501 cleanly instead of throwing "is not a constructor".
  let McpServer: unknown
  try {
    const mod = (await import('@cartisien/engram-mcp')) as Record<string, unknown>
    McpServer = mod.McpServer ?? (mod.default as { McpServer?: unknown } | undefined)?.McpServer
  } catch {
    return c.json(
      { error: 'not_implemented', message: 'MCP server package not available.', statusCode: 501 },
      501,
    )
  }
  if (typeof McpServer !== 'function') {
    return c.json(
      { error: 'not_implemented', message: 'MCP server package does not expose an in-process constructor.', statusCode: 501 },
      501,
    )
  }

  // SSE stream — hand off to the MCP server
  const { readable, writable } = new TransformStream()
  const writer = writable.getWriter()
  const encoder = new TextEncoder()

  const sendEvent = (event: string, data: unknown) => {
    void writer.write(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`))
  }

  // Initialise the in-process MCP server with this workspace's Engram instance
  try {
    const server = new (McpServer as new (opts: { engram: typeof engram; onEvent: typeof sendEvent }) => { start: () => Promise<void>; stop: () => Promise<void> })({
      engram,
      onEvent: sendEvent,
    })
    await server.start()

    // Clean up when the client disconnects
    c.req.raw.signal.addEventListener('abort', () => {
      void server.stop().catch(() => {})
      void writer.close().catch(() => {})
    })
  } catch (err) {
    console.error('[mcp] Failed to start MCP server:', err)
    return c.json({ error: 'internal_error', message: 'Failed to start MCP server.', statusCode: 500 }, 500)
  }

  return new Response(readable, {
    headers: {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
    },
  })
})

// POST /mcp/:workspace_id — MCP message handling
mcp.post('/:workspace_id', async (c) => {
  const { workspace_id } = c.req.param()
  const { key: rawKey, viaUrlParam } = extractMcpKey(c)

  const auth = await resolveMcpAuth(rawKey)
  if (!auth.ok) {
    return c.json({ error: auth.error, message: auth.message, statusCode: auth.status }, auth.status)
  }

  if (auth.workspaceId !== workspace_id) {
    return c.json({ error: 'forbidden', message: 'Key does not belong to this workspace.', statusCode: 403 }, 403)
  }

  if (viaUrlParam) applyUrlParamDeprecation(c, workspace_id, rawKey)

  console.log(`[mcp] POST workspace=${workspace_id} key=${redactKey(rawKey ?? '')} via=${viaUrlParam ? 'url-param' : 'bearer'}`)

  const engram = await getEngram(workspace_id)
  const message = await c.req.json<Record<string, unknown>>()

  // See note on the GET handler — @cartisien/engram-mcp ships as stdio-only
  // today, so we probe for a runtime constructor and 501 if it's absent.
  let McpServer: unknown
  try {
    const mod = (await import('@cartisien/engram-mcp')) as Record<string, unknown>
    McpServer = mod.McpServer ?? (mod.default as { McpServer?: unknown } | undefined)?.McpServer
  } catch {
    return c.json(
      { error: 'not_implemented', message: 'MCP server package not available.', statusCode: 501 },
      501,
    )
  }
  if (typeof McpServer !== 'function') {
    return c.json(
      { error: 'not_implemented', message: 'MCP server package does not expose an in-process constructor.', statusCode: 501 },
      501,
    )
  }

  try {
    const server = new (McpServer as new (opts: { engram: typeof engram }) => { handle: (msg: unknown) => Promise<unknown> })({ engram })
    const response = await server.handle(message)
    // JSON-RPC notifications (messages without an id) produce no response body.
    if (response === null || response === undefined) {
      return c.body(null, 202)
    }
    return c.json(response)
  } catch (err) {
    console.error('[mcp] Handler error:', err)
    return c.json({ error: 'internal_error', message: 'MCP handler failed.', statusCode: 500 }, 500)
  }
})

export { mcp as mcpRoutes }
