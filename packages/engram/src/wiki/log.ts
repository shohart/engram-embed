import type { LogEntry } from './types.js';

export async function appendLog(
  db: any,
  entry: Omit<LogEntry, 'id' | 'createdAt'>
): Promise<void> {
  const now = new Date().toISOString();
  await db.run(
    `INSERT INTO digest_log (event_type, summary, metadata, created_at)
     VALUES (?, ?, ?, ?)`,
    [entry.eventType, entry.summary, JSON.stringify(entry.metadata ?? {}), now]
  );
}

export async function queryLog(
  db: any,
  options: { type?: string; limit?: number } = {}
): Promise<LogEntry[]> {
  const limit = options.limit ?? 50;

  let rows: any[];
  if (options.type) {
    rows = await db.all(
      `SELECT * FROM digest_log WHERE event_type = ? ORDER BY created_at DESC LIMIT ?`,
      [options.type, limit]
    );
  } else {
    rows = await db.all(
      `SELECT * FROM digest_log ORDER BY created_at DESC LIMIT ?`,
      [limit]
    );
  }

  return rows.map((r: any) => ({
    id: r.id,
    eventType: r.event_type,
    summary: r.summary,
    metadata: r.metadata ? JSON.parse(r.metadata) : {},
    createdAt: r.created_at,
  }));
}
