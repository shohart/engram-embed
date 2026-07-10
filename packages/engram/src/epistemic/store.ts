/**
 * SQLite persistence for epistemic events.
 *
 * Additive schema only: introduces the `epistemic_events` table and an index
 * on memory_id. Does not touch `memories`, `user_memories`, or `epistemic_verified`.
 */

import type { Database } from 'sqlite';
import type {
  EpistemicEvent,
  EpistemicEventSource,
  EpistemicEventType,
} from './events.js';

interface EpistemicEventRow {
  id: string;
  memory_id: string;
  event_type: string;
  value: number | null;
  related_memory_id: string | null;
  source: string;
  created_at: string;
}

export async function createEpistemicEventsTable(db: Database): Promise<void> {
  await db.exec(`
    CREATE TABLE IF NOT EXISTS epistemic_events (
      id TEXT PRIMARY KEY,
      memory_id TEXT NOT NULL,
      event_type TEXT NOT NULL,
      value REAL,
      related_memory_id TEXT,
      source TEXT NOT NULL,
      created_at TEXT NOT NULL
    )
  `);
  await db.exec(
    `CREATE INDEX IF NOT EXISTS idx_epistemic_events_memory ON epistemic_events (memory_id)`,
  );
}

export interface AppendEpistemicEventInput {
  memoryId: string;
  type: EpistemicEventType;
  value?: number;
  relatedMemoryId?: string;
  source?: EpistemicEventSource;
}

export async function appendEpistemicEvent(
  db: Database,
  input: AppendEpistemicEventInput,
): Promise<EpistemicEvent> {
  const id = crypto.randomUUID();
  const createdAt = new Date();
  const event: EpistemicEvent = {
    id,
    memoryId: input.memoryId,
    type: input.type,
    ...(input.value !== undefined ? { value: input.value } : {}),
    ...(input.relatedMemoryId !== undefined
      ? { relatedMemoryId: input.relatedMemoryId }
      : {}),
    source: input.source ?? 'user',
    createdAt,
  };

  await db.run(
    `INSERT INTO epistemic_events
       (id, memory_id, event_type, value, related_memory_id, source, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [
      event.id,
      event.memoryId,
      event.type,
      event.value ?? null,
      event.relatedMemoryId ?? null,
      event.source,
      event.createdAt.toISOString(),
    ],
  );

  return event;
}

export async function listEpistemicEventsByMemory(
  db: Database,
  memoryId: string,
): Promise<EpistemicEvent[]> {
  const rows: EpistemicEventRow[] = await db.all(
    `SELECT id, memory_id, event_type, value, related_memory_id, source, created_at
     FROM epistemic_events
     WHERE memory_id = ?
     ORDER BY created_at ASC`,
    [memoryId],
  );
  return rows.map(rowToEvent);
}

export async function listAllEpistemicEvents(
  db: Database,
): Promise<EpistemicEvent[]> {
  const rows: EpistemicEventRow[] = await db.all(
    `SELECT id, memory_id, event_type, value, related_memory_id, source, created_at
     FROM epistemic_events
     ORDER BY created_at ASC`,
  );
  return rows.map(rowToEvent);
}

export async function listEpistemicEventsByMemoryIds(
  db: Database,
  memoryIds: readonly string[],
): Promise<EpistemicEvent[]> {
  if (memoryIds.length === 0) return [];
  const placeholders = memoryIds.map(() => '?').join(',');
  const rows: EpistemicEventRow[] = await db.all(
    `SELECT id, memory_id, event_type, value, related_memory_id, source, created_at
     FROM epistemic_events
     WHERE memory_id IN (${placeholders})
     ORDER BY created_at ASC`,
    memoryIds,
  );
  return rows.map(rowToEvent);
}

function rowToEvent(row: EpistemicEventRow): EpistemicEvent {
  return {
    id: row.id,
    memoryId: row.memory_id,
    type: row.event_type as EpistemicEventType,
    ...(row.value !== null ? { value: row.value } : {}),
    ...(row.related_memory_id !== null
      ? { relatedMemoryId: row.related_memory_id }
      : {}),
    source: row.source as EpistemicEventSource,
    createdAt: new Date(row.created_at),
  };
}
