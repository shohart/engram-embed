import { Hono } from 'hono'
import { cors } from 'hono/cors'
import { join } from 'path'
import { memoryRoutes } from './routes/memory.js'
import { inquiryRoutes } from './routes/inquiries.js'
import { workspaceRoutes } from './routes/workspace.js'
import { mcpRoutes } from './routes/mcp.js'
import { closeAll } from './lib/engram.js'
import { ipRateLimit } from './middleware/rate-limit.js'
import { parseCorsOrigins } from './lib/cors-env.js'

// T-P3-05 — CORS origins come from env. Fail-fast at boot.
export const corsOrigins = parseCorsOrigins(process.env.CORS_ORIGINS)

const app = new Hono()

// Scrub ?key=ek_... from URLs before logging. Must run ahead of any route.
// hono/logger doesn't support URL sanitization, hence the inline middleware.
app.use('*', async (c, next) => {
  const start = Date.now()
  const rawUrl = c.req.url
  const safeUrl = rawUrl.replace(/([?&]key=)ek_[a-z_]+[A-Za-z0-9_-]*/g, '$1****')
  const method = c.req.method
  await next()
  const ms = Date.now() - start
  console.log(`${method} ${safeUrl} ${c.res.status} ${ms}ms`)
})

app.use(
  '*',
  cors({
    origin: corsOrigins,
    allowHeaders: ['Authorization', 'Content-Type'],
    allowMethods: ['GET', 'POST', 'DELETE', 'OPTIONS'],
  }),
)

// T-P2-06 — outermost IP rate limit. Per-key (plan-aware) limit lives behind
// auth middleware where we know the key/plan.
app.use('*', ipRateLimit())

app.get('/health', (c) => {
  const mem = process.memoryUsage()
  return c.json({
    ok: true,
    version: '0.1.0',
    memory: {
      rss_mb: Math.round(mem.rss / 1024 / 1024),
      heap_used_mb: Math.round(mem.heapUsed / 1024 / 1024),
      heap_total_mb: Math.round(mem.heapTotal / 1024 / 1024),
    },
    uptime_s: Math.round(process.uptime()),
  })
})

const publicDir = join(import.meta.dir, '..', 'public')

app.get('/', (c) => c.redirect('/docs'))

app.get('/docs', async (c) => {
  const file = Bun.file(join(publicDir, 'docs.html'))
  if (!(await file.exists())) return c.text('docs not found', 404)
  return new Response(file, { headers: { 'content-type': 'text/html; charset=utf-8' } })
})

app.get('/install.sh', async (c) => {
  const file = Bun.file(join(publicDir, 'install.sh'))
  if (!(await file.exists())) return c.text('not found', 404)
  return new Response(file, {
    headers: {
      'content-type': 'text/x-shellscript; charset=utf-8',
      'cache-control': 'public, max-age=300',
    },
  })
})

app.route('/v1/memory', memoryRoutes)
app.route('/v1/inquiries', inquiryRoutes)
app.route('/v1/workspaces', workspaceRoutes)
app.route('/mcp', mcpRoutes)

app.notFound((c) =>
  c.json({ error: 'not_found', message: `Route ${c.req.method} ${c.req.path} not found`, statusCode: 404 }, 404),
)

app.onError((err, c) => {
  console.error('[unhandled]', err)
  return c.json(
    { error: 'internal_error', message: 'An unexpected error occurred.', statusCode: 500 },
    500,
  )
})

const shutdown = async (signal: string) => {
  console.log(`[shutdown] Received ${signal}, closing Engram instances...`)
  await closeAll()
  process.exit(0)
}

process.once('SIGTERM', () => void shutdown('SIGTERM'))
process.once('SIGINT', () => void shutdown('SIGINT'))

const port = Number(process.env.PORT ?? 3001)
console.log(`[engram-api] Listening on port ${port}`)

export default {
  port,
  fetch: app.fetch,
}
