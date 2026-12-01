import { afterEach, describe, expect, it } from 'vitest';
import { open, type Database } from 'sqlite';
import sqlite3 from 'sqlite3';
import { FTS5Search } from '../src/search/fts5.js';

describe('FTS5 punctuation handling', () => {
  let db: Database | undefined;

  afterEach(async () => {
    await db?.close();
    db = undefined;
  });

  it('searches summary text containing a backtick without an FTS5 syntax error', async () => {
    db = await open({ filename: ':memory:', driver: sqlite3.Database });
    await db.exec(`
      CREATE TABLE memories (
        id TEXT NOT NULL,
        session_id TEXT NOT NULL,
        tier TEXT NOT NULL,
        content TEXT NOT NULL
      );
      CREATE VIRTUAL TABLE memories_fts USING fts5(content);
      INSERT INTO memories(id, session_id, tier, content)
      VALUES ('memory-1', 'session-1', 'long_term', 'Session summary: STORE_FAILED FTS5 syntax error near backtick');
      INSERT INTO memories_fts(rowid, content)
      SELECT rowid, content FROM memories;
    `);

    const search = new FTS5Search(db);
    const matches = await search.search(
      '*',
      'Session summary `STORE_FAILED` FTS5 syntax error near backtick',
    );

    expect(matches).toHaveLength(1);
    expect(matches[0].memoryId).toBe('memory-1');
  });
});
