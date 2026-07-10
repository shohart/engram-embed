require('dotenv').config({ path: require('path').join(__dirname, '.env') });
const express = require('express');
const sqlite3 = require('sqlite3').verbose();
const { open } = require('sqlite');
const crypto = require('crypto');
const path = require('path');
const { Pool } = require('pg');
const { rateLimit, ipKeyGenerator } = require('express-rate-limit');

const app = express();
app.set('trust proxy', 1);
app.use(express.json({ limit: '256kb' }));

app.get('/docs', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'docs.html'));
});
app.get('/install.sh', (_req, res) => {
  res.set('Content-Type', 'text/x-shellscript; charset=utf-8');
  res.set('Cache-Control', 'public, max-age=300');
  res.sendFile(path.join(__dirname, 'public', 'install.sh'));
});
app.get('/', (_req, res) => res.redirect(302, '/docs'));
app.get('/health', (_req, res) =>
  res.json({ status: 'ok', service: 'engram-api', version: '0.2.0' })
);

if (!process.env.DATABASE_URL) {
  console.error('[engram-api] FATAL: DATABASE_URL not set');
  process.exit(1);
}
const pg = new Pool({ connectionString: process.env.DATABASE_URL, max: 5 });

function hashKey(raw) {
  return crypto.createHash('sha256').update(raw).digest('hex');
}

async function requireApiKey(req, res, next) {
  try {
    const h = req.headers['authorization'] || '';
    const m = /^Bearer\s+(.+)$/.exec(h);
    if (!m) return res.status(401).json({ error: 'missing_bearer_token' });

    const keyHash = hashKey(m[1].trim());
    const { rows } = await pg.query(
      `SELECT k.workspace_id, k.id AS key_id
       FROM api_keys k
       WHERE k.hash = $1 AND k.revoked_at IS NULL
       LIMIT 1`,
      [keyHash]
    );
    if (rows.length === 0) {
      return res.status(401).json({ error: 'invalid_api_key' });
    }
    req.workspaceId = rows[0].workspace_id;
    req.apiKeyId = rows[0].key_id;

    pg.query(`UPDATE api_keys SET last_used_at = NOW() WHERE id = $1`, [req.apiKeyId])
      .catch((e) => console.warn('[engram-api] last_used_at update failed:', e.message));

    next();
  } catch (err) {
    console.error('[engram-api] auth error:', err);
    res.status(500).json({ error: 'auth_backend_unavailable' });
  }
}

const apiLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 120,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req, res) => req.apiKeyId || ipKeyGenerator(req, res),
  message: { error: 'rate_limit_exceeded' },
});

class Engram {
  constructor(dbPath = './engram.db') {
    this.dbPath = dbPath;
    this.initialized = false;
  }

  async init() {
    if (this.initialized) return;
    this.db = await open({ filename: this.dbPath, driver: sqlite3.Database });
    await this.db.exec(`
      CREATE TABLE IF NOT EXISTS memories (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL,
        session_id TEXT NOT NULL,
        content TEXT,
        role TEXT,
        timestamp INTEGER,
        metadata TEXT,
        content_hash TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_ws_session
        ON memories(workspace_id, session_id, timestamp DESC);
    `);
    this.initialized = true;
  }

  async remember(workspaceId, sessionId, content, role = 'user', metadata) {
    await this.init();
    const id = crypto
      .createHash('sha256')
      .update(workspaceId + ':' + sessionId + ':' + content + ':' + Date.now())
      .digest('hex')
      .slice(0, 16);
    await this.db.run(
      'INSERT INTO memories (id, workspace_id, session_id, content, role, timestamp, metadata, content_hash) VALUES (?,?,?,?,?,?,?,?)',
      [id, workspaceId, sessionId, content, role, Date.now(), metadata ? JSON.stringify(metadata) : null, id]
    );
    return { id, sessionId, content, role, timestamp: new Date(), metadata };
  }

  async recall(workspaceId, sessionId, limit = 10) {
    await this.init();
    const n = Math.min(Math.max(parseInt(limit, 10) || 10, 1), 200);
    const rows = await this.db.all(
      `SELECT id, session_id, content, role, timestamp, metadata, content_hash
       FROM memories
       WHERE workspace_id = ? AND session_id = ?
       ORDER BY timestamp DESC LIMIT ?`,
      [workspaceId, sessionId, n]
    );
    return rows.map((r) => ({
      ...r,
      timestamp: new Date(r.timestamp),
      metadata: r.metadata ? JSON.parse(r.metadata) : undefined,
    }));
  }

  async stats(workspaceId, sessionId) {
    await this.init();
    const row = await this.db.get(
      'SELECT COUNT(*) as c FROM memories WHERE workspace_id = ? AND session_id = ?',
      [workspaceId, sessionId]
    );
    return { total: row?.c || 0, sessionId };
  }
}

const engram = new Engram('/opt/cartisien/engram/data/engram.db');

const SESSION_ID_RE = /^[A-Za-z0-9._:-]{1,128}$/;
function validSessionId(id) {
  return typeof id === 'string' && SESSION_ID_RE.test(id);
}

app.post('/memory/:sessionId', requireApiKey, apiLimiter, async (req, res) => {
  try {
    const { sessionId } = req.params;
    if (!validSessionId(sessionId)) {
      return res.status(400).json({ error: 'invalid_session_id' });
    }
    const { content, role, metadata } = req.body || {};
    if (typeof content !== 'string' || content.length === 0 || content.length > 16000) {
      return res.status(400).json({ error: 'invalid_content' });
    }
    const entry = await engram.remember(
      req.workspaceId,
      sessionId,
      content,
      typeof role === 'string' ? role : 'user',
      metadata
    );
    res.json({ success: true, entry });
  } catch (err) {
    console.error('[engram-api] remember error:', err);
    res.status(500).json({ error: 'internal_error' });
  }
});

app.get('/memory/:sessionId', requireApiKey, apiLimiter, async (req, res) => {
  try {
    const { sessionId } = req.params;
    if (!validSessionId(sessionId)) {
      return res.status(400).json({ error: 'invalid_session_id' });
    }
    const entries = await engram.recall(req.workspaceId, sessionId, req.query.limit);
    res.json({ success: true, count: entries.length, entries });
  } catch (err) {
    console.error('[engram-api] recall error:', err);
    res.status(500).json({ error: 'internal_error' });
  }
});

app.get('/stats/:sessionId', requireApiKey, apiLimiter, async (req, res) => {
  try {
    const { sessionId } = req.params;
    if (!validSessionId(sessionId)) {
      return res.status(400).json({ error: 'invalid_session_id' });
    }
    const stats = await engram.stats(req.workspaceId, sessionId);
    res.json({ success: true, stats });
  } catch (err) {
    console.error('[engram-api] stats error:', err);
    res.status(500).json({ error: 'internal_error' });
  }
});

async function requireMcpKey(req, res, next) {
  try {
    const rawKey = typeof req.query.key === 'string' ? req.query.key : '';
    if (!rawKey) return res.status(401).json({ error: 'missing_key' });
    const keyHash = hashKey(rawKey);
    const { rows } = await pg.query(
      `SELECT k.workspace_id, k.id AS key_id
       FROM api_keys k
       WHERE k.hash = $1 AND k.revoked_at IS NULL
       LIMIT 1`,
      [keyHash]
    );
    if (rows.length === 0) return res.status(401).json({ error: 'invalid_key' });
    if (rows[0].workspace_id !== req.params.workspaceId) {
      return res.status(403).json({ error: 'workspace_mismatch' });
    }
    req.workspaceId = rows[0].workspace_id;
    req.apiKeyId = rows[0].key_id;
    pg.query(`UPDATE api_keys SET last_used_at = NOW() WHERE id = $1`, [req.apiKeyId])
      .catch((e) => console.warn('[mcp] last_used_at update failed:', e.message));
    next();
  } catch (err) {
    console.error('[mcp] auth error:', err);
    res.status(500).json({ error: 'auth_backend_unavailable' });
  }
}

const MCP_TOOLS = [
  {
    name: 'remember',
    description: 'Store a memory in a session.',
    inputSchema: {
      type: 'object',
      properties: {
        session_id: { type: 'string' },
        content: { type: 'string' },
        role: { type: 'string' },
        metadata: { type: 'object' },
      },
      required: ['session_id', 'content'],
    },
  },
  {
    name: 'recall',
    description: 'Recall recent memories from a session (most recent first).',
    inputSchema: {
      type: 'object',
      properties: {
        session_id: { type: 'string' },
        limit: { type: 'integer', minimum: 1, maximum: 200 },
      },
      required: ['session_id'],
    },
  },
  {
    name: 'stats',
    description: 'Get memory count for a session.',
    inputSchema: {
      type: 'object',
      properties: { session_id: { type: 'string' } },
      required: ['session_id'],
    },
  },
];

async function dispatchTool(workspaceId, name, args) {
  if (!validSessionId(args?.session_id)) throw new Error('invalid_session_id');
  if (name === 'remember') {
    if (typeof args.content !== 'string' || !args.content.length || args.content.length > 16000) {
      throw new Error('invalid_content');
    }
    return engram.remember(
      workspaceId,
      args.session_id,
      args.content,
      typeof args.role === 'string' ? args.role : 'user',
      args.metadata
    );
  }
  if (name === 'recall') return engram.recall(workspaceId, args.session_id, args.limit);
  if (name === 'stats') return engram.stats(workspaceId, args.session_id);
  throw new Error('unknown_tool');
}

async function handleMcp(workspaceId, msg) {
  const { jsonrpc, id, method, params } = msg || {};
  if (jsonrpc !== '2.0') {
    return { jsonrpc: '2.0', id: id ?? null, error: { code: -32600, message: 'invalid_request' } };
  }
  if (method === 'initialize') {
    return {
      jsonrpc: '2.0',
      id,
      result: {
        protocolVersion: '2024-11-05',
        serverInfo: { name: 'engram-mcp', version: '0.1.0' },
        capabilities: { tools: {} },
      },
    };
  }
  if (method === 'notifications/initialized' || method === 'notifications/cancelled') return null;
  if (method === 'ping') return { jsonrpc: '2.0', id, result: {} };
  if (method === 'tools/list') return { jsonrpc: '2.0', id, result: { tools: MCP_TOOLS } };
  if (method === 'tools/call') {
    try {
      const payload = await dispatchTool(workspaceId, params?.name, params?.arguments || {});
      return {
        jsonrpc: '2.0',
        id,
        result: { content: [{ type: 'text', text: JSON.stringify(payload) }] },
      };
    } catch (err) {
      return {
        jsonrpc: '2.0',
        id,
        result: {
          isError: true,
          content: [{ type: 'text', text: String(err && err.message ? err.message : err) }],
        },
      };
    }
  }
  return { jsonrpc: '2.0', id, error: { code: -32601, message: 'method_not_found' } };
}

app.post('/mcp/:workspaceId', requireMcpKey, async (req, res) => {
  try {
    const response = await handleMcp(req.workspaceId, req.body);
    if (response === null) return res.status(202).end();
    res.json(response);
  } catch (err) {
    console.error('[mcp] handler error:', err);
    res.status(500).json({ error: 'internal_error' });
  }
});

app.get('/mcp/:workspaceId', requireMcpKey, (req, res) => {
  res.set({
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
  });
  res.flushHeaders();
  res.write(': connected\n\n');
  const ka = setInterval(() => res.write(': keepalive\n\n'), 25000);
  req.on('close', () => clearInterval(ka));
});

const PORT = parseInt(process.env.PORT, 10) || 3455;
const HOST = process.env.BIND_HOST || '127.0.0.1';
app.listen(PORT, HOST, () =>
  console.log(`Engram API on ${HOST}:${PORT} (v0.2.0, auth enabled)`)
);
