import express from 'express';
import { Engram } from '@cartisien/engram';

const app = express();
app.use(express.json());

const memory = new Engram({ dbPath: './engram-api.db' });

// Health check
app.get('/health', (req, res) => {
  res.json({ status: 'ok', service: 'engram-api', version: '0.1.0' });
});

// Store a memory
// POST /memory/:sessionId
// Body: { content: string, role?: 'user' | 'assistant' | 'system', metadata?: object }
app.post('/memory/:sessionId', async (req, res) => {
  try {
    const { sessionId } = req.params;
    const { content, role = 'user', metadata } = req.body;

    if (!content) {
      return res.status(400).json({ error: 'content is required' });
    }

    const entry = await memory.remember(sessionId, content, role, metadata);
    res.json({ success: true, entry });
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

// Recall memories
// GET /memory/:sessionId?query=&limit=10&role=
app.get('/memory/:sessionId', async (req, res) => {
  try {
    const { sessionId } = req.params;
    const { query, limit = '10', role, before, after } = req.query;

    const options: any = {};
    if (role) options.role = role;
    if (before) options.before = new Date(before as string);
    if (after) options.after = new Date(after as string);

    const entries = await memory.recall(
      sessionId,
      query as string | undefined,
      parseInt(limit as string, 10),
      options
    );

    res.json({ success: true, count: entries.length, entries });
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

// Get conversation history
// GET /history/:sessionId?limit=20
app.get('/history/:sessionId', async (req, res) => {
  try {
    const { sessionId } = req.params;
    const { limit = '20' } = req.query;

    const entries = await memory.history(sessionId, parseInt(limit as string, 10));

    res.json({ success: true, count: entries.length, entries });
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

// Delete memories
// DELETE /memory/:sessionId?id=&before=
app.delete('/memory/:sessionId', async (req, res) => {
  try {
    const { sessionId } = req.params;
    const { id, before } = req.query;

    const options: any = {};
    if (id) options.id = id as string;
    if (before) options.before = new Date(before as string);

    const deleted = await memory.forget(sessionId, options);

    res.json({ success: true, deleted });
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

// Get session stats
// GET /stats/:sessionId
app.get('/stats/:sessionId', async (req, res) => {
  try {
    const { sessionId } = req.params;
    const stats = await memory.stats(sessionId);

    res.json({ success: true, stats });
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

// List all sessions (distinct session_ids)
// GET /sessions
app.get('/sessions', async (req, res) => {
  try {
    // @ts-ignore - accessing internal db for this endpoint
    const rows = await memory.db?.all(
      'SELECT DISTINCT session_id, COUNT(*) as count, MAX(timestamp) as last_active 
       FROM memories GROUP BY session_id ORDER BY last_active DESC'
    ) || [];

    res.json({
      success: true,
      count: rows.length,
      sessions: rows.map((r: any) => ({
        sessionId: r.session_id,
        entryCount: r.count,
        lastActive: new Date(r.last_active).toISOString()
      }))
    });
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

const PORT = process.env.PORT || 3455;

app.listen(PORT, () => {
  console.log(`🧠 Engram API Server running on http://localhost:${PORT}`);
  console.log('');
  console.log('Endpoints:');
  console.log(`  POST   http://localhost:${PORT}/memory/:sessionId     - Store memory`);
  console.log(`  GET    http://localhost:${PORT}/memory/:sessionId     - Recall memories`);
  console.log(`  GET    http://localhost:${PORT}/history/:sessionId    - Get conversation history`);
  console.log(`  DELETE http://localhost:${PORT}/memory/:sessionId     - Delete memories`);
  console.log(`  GET    http://localhost:${PORT}/stats/:sessionId      - Get session stats`);
  console.log(`  GET    http://localhost:${PORT}/sessions              - List all sessions`);
  console.log(`  GET    http://localhost:${PORT}/health                - Health check`);
  console.log('');
  console.log('Example:');
  console.log(`  curl -X POST http://localhost:${PORT}/memory/user_123 \\\n    -H "Content-Type: application/json" \\\n    -d '{"content":"I love Triumph motorcycles","role":"user"}'`);
});

// Graceful shutdown
process.on('SIGTERM', async () => {
  console.log('\nShutting down...');
  await memory.close();
  process.exit(0);
});

process.on('SIGINT', async () => {
  console.log('\nShutting down...');
  await memory.close();
  process.exit(0);
});
