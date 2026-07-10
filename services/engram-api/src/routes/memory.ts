import { Hono } from 'hono'
import { authMiddleware } from '../middleware/auth.js'
import { trackUsage } from '../middleware/usage.js'
import { getEngram } from '../lib/engram.js'

const memory = new Hono()

// All memory routes require auth
memory.use('*', authMiddleware)

memory.post('/', trackUsage(1), async (c) => {
  const auth = c.get('auth')
  const body = await c.req.json<{
    sessionId: string
    content: string
    role?: 'user' | 'assistant' | 'system'
    metadata?: Record<string, unknown>
  }>()

  if (!body.sessionId || !body.content) {
    return c.json(
      { error: 'bad_request', message: 'sessionId and content are required', statusCode: 400 },
      400,
    )
  }

  const engram = await getEngram(auth.workspaceId)
  const entry = await engram.remember(body.sessionId, body.content, body.role, body.metadata)
  return c.json(entry, 201)
})

memory.get('/recall', trackUsage(1), async (c) => {
  const auth = c.get('auth')
  const sessionId = c.req.query('sessionId')
  const q = c.req.query('q') ?? ''
  const limit = Number(c.req.query('limit') ?? '10')
  const threshold = Number(c.req.query('threshold') ?? '0.7')

  if (!sessionId) {
    return c.json(
      { error: 'bad_request', message: 'sessionId query param is required', statusCode: 400 },
      400,
    )
  }

  const engram = await getEngram(auth.workspaceId)
  const entries = await engram.recall(sessionId, q, { limit, threshold })
  return c.json(entries)
})

memory.delete('/', trackUsage(1), async (c) => {
  const auth = c.get('auth')
  const body = await c.req.json<{
    sessionId: string
    id?: string
    before?: string
  }>()

  if (!body.sessionId) {
    return c.json(
      { error: 'bad_request', message: 'sessionId is required', statusCode: 400 },
      400,
    )
  }

  if (!body.id && !body.before) {
    return c.json(
      { error: 'bad_request', message: 'At least one of id or before is required', statusCode: 400 },
      400,
    )
  }

  const engram = await getEngram(auth.workspaceId)
  const options: { id?: string; before?: Date } = {}
  if (body.id) options.id = body.id
  if (body.before) options.before = new Date(body.before)

  const deleted = await engram.forget(body.sessionId, options)
  return c.json({ deleted })
})

// /stats is free — no trackUsage
memory.get('/stats', async (c) => {
  const auth = c.get('auth')
  const sessionId = c.req.query('sessionId')

  if (!sessionId) {
    return c.json(
      { error: 'bad_request', message: 'sessionId query param is required', statusCode: 400 },
      400,
    )
  }

  const engram = await getEngram(auth.workspaceId)
  const stats = await engram.stats(sessionId)
  return c.json(stats)
})

// /export is free (data portability) — no trackUsage
memory.get('/export', async (c) => {
  const auth = c.get('auth')
  const sessionId = c.req.query('sessionId')

  if (!sessionId) {
    return c.json(
      { error: 'bad_request', message: 'sessionId query param is required', statusCode: 400 },
      400,
    )
  }

  const engram = await getEngram(auth.workspaceId)
  // Recall all entries with no query (broad recall); use a high limit for export
  const entries = await engram.recall(sessionId, '', { limit: 100_000, threshold: 0 })

  const stream = new ReadableStream({
    start(controller) {
      for (const entry of entries) {
        controller.enqueue(new TextEncoder().encode(JSON.stringify(entry) + '\n'))
      }
      controller.close()
    },
  })

  return new Response(stream, {
    headers: {
      'Content-Type': 'application/x-ndjson',
      'Content-Disposition': `attachment; filename="export-${sessionId}.jsonl"`,
    },
  })
})

export { memory as memoryRoutes }
