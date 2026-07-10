import type { Digest, DigestSubtype, DigestStatus, DigestSearchResult } from './types.js';

export class DigestRegistry {
  private db: any;

  constructor(db: any) {
    this.db = db;
  }

  async init(): Promise<void> {
    // Tables are created by Engram.createTables()
  }

  async create(input: {
    slug: string;
    subtype: DigestSubtype;
    body: string;
    entityId?: string;
    topicTags?: string[];
    sourceRefs?: string[];
    confidence?: number;
  }): Promise<Digest> {
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    const topicTags = input.topicTags ?? [];
    const sourceRefs = input.sourceRefs ?? [];
    const confidence = input.confidence ?? 0.5;

    await this.db.run(
      `INSERT INTO digests (id, slug, subtype, entity_id, topic_tags, source_refs, body, version, confidence, status, superseded_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, 'current', NULL, ?, ?)`,
      [
        id,
        input.slug,
        input.subtype,
        input.entityId ?? null,
        JSON.stringify(topicTags),
        JSON.stringify(sourceRefs),
        input.body,
        confidence,
        now,
        now,
      ]
    );

    // Keep FTS5 index in sync
    await this.db.run(
      `INSERT INTO digests_fts (rowid, id, slug, body)
       SELECT rowid, id, slug, body FROM digests WHERE id = ?`,
      [id]
    );

    const row = await this.db.get(`SELECT * FROM digests WHERE id = ?`, [id]);
    return this.rowToDigest(row);
  }

  async get(id: string): Promise<Digest | null> {
    const row = await this.db.get(`SELECT * FROM digests WHERE id = ?`, [id]);
    if (!row) return null;
    return this.rowToDigest(row);
  }

  async getBySlug(slug: string): Promise<Digest | null> {
    const row = await this.db.get(
      `SELECT * FROM digests WHERE slug = ? AND status = 'current'`,
      [slug]
    );
    if (!row) return null;
    return this.rowToDigest(row);
  }

  async search(query: string, limit = 10): Promise<DigestSearchResult[]> {
    const rows = await this.db.all(
      `SELECT d.*, fts.rank
       FROM digests_fts fts
       JOIN digests d ON d.id = fts.id
       WHERE digests_fts MATCH ?
         AND d.status = 'current'
       ORDER BY fts.rank
       LIMIT ?`,
      [query, limit]
    );

    return rows.map((row: any) => ({
      digest: this.rowToDigest(row),
      rank: row.rank ?? 0,
    }));
  }

  async refresh(slug: string, newBody: string, confidence?: number): Promise<Digest> {
    const old = await this.getBySlug(slug);
    if (!old) throw new Error(`Digest not found for slug: ${slug}`);

    const newId = crypto.randomUUID();
    const now = new Date().toISOString();
    const newVersion = old.version + 1;
    const newConfidence = confidence ?? old.confidence;

    // Create new version
    await this.db.run(
      `INSERT INTO digests (id, slug, subtype, entity_id, topic_tags, source_refs, body, version, confidence, status, superseded_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'current', NULL, ?, ?)`,
      [
        newId,
        old.slug,
        old.subtype,
        old.entityId ?? null,
        JSON.stringify(old.topicTags),
        JSON.stringify(old.sourceRefs),
        newBody,
        newVersion,
        newConfidence,
        now,
        now,
      ]
    );

    // Keep FTS5 in sync for new row
    await this.db.run(
      `INSERT INTO digests_fts (rowid, id, slug, body)
       SELECT rowid, id, slug, body FROM digests WHERE id = ?`,
      [newId]
    );

    // Supersede old version
    await this.db.run(
      `UPDATE digests SET status = 'superseded', superseded_by = ?, updated_at = ? WHERE id = ?`,
      [newId, now, old.id]
    );

    // Remove old from FTS (delete and re-insert pattern for content tables)
    await this.db.run(`DELETE FROM digests_fts WHERE id = ?`, [old.id]);

    const row = await this.db.get(`SELECT * FROM digests WHERE id = ?`, [newId]);
    return this.rowToDigest(row);
  }

  async history(slug: string): Promise<Digest[]> {
    const rows = await this.db.all(
      `SELECT * FROM digests WHERE slug = ? ORDER BY version DESC`,
      [slug]
    );
    return rows.map((r: any) => this.rowToDigest(r));
  }

  async list(status: DigestStatus = 'current'): Promise<Digest[]> {
    const rows = await this.db.all(
      `SELECT * FROM digests WHERE status = ? ORDER BY updated_at DESC`,
      [status]
    );
    return rows.map((r: any) => this.rowToDigest(r));
  }

  async markStale(id: string): Promise<void> {
    const now = new Date().toISOString();
    await this.db.run(
      `UPDATE digests SET status = 'stale', updated_at = ? WHERE id = ?`,
      [now, id]
    );
  }

  private rowToDigest(row: any): Digest {
    return {
      id: row.id,
      slug: row.slug,
      subtype: row.subtype as DigestSubtype,
      entityId: row.entity_id ?? undefined,
      topicTags: row.topic_tags ? JSON.parse(row.topic_tags) : [],
      sourceRefs: row.source_refs ? JSON.parse(row.source_refs) : [],
      body: row.body,
      version: row.version ?? 1,
      confidence: row.confidence ?? 0.5,
      status: row.status as DigestStatus,
      supersededBy: row.superseded_by ?? undefined,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }
}
