import type { Database } from 'sqlite';
import type { Skill, SkillSearchResult } from './types.js';

export class SkillRegistry {
  private db: Database;

  constructor(db: Database) {
    this.db = db;
  }

  async init(): Promise<void> {
    await this.db.exec(`
      CREATE TABLE IF NOT EXISTS skills (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        description TEXT DEFAULT '',
        version INTEGER DEFAULT 1,
        status TEXT DEFAULT 'active',
        prompt_template TEXT NOT NULL,
        prerequisites TEXT DEFAULT '[]',
        usage_total INTEGER DEFAULT 0,
        usage_successes INTEGER DEFAULT 0,
        usage_failures INTEGER DEFAULT 0,
        usage_last_used TEXT,
        extracted_from TEXT DEFAULT '[]',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      )
    `);

    await this.db.exec(`
      CREATE VIRTUAL TABLE IF NOT EXISTS skills_fts USING fts5(
        id UNINDEXED, name, description, prompt_template,
        content=skills, content_rowid=rowid
      )
    `);

    // Triggers to keep FTS5 in sync
    await this.db.exec(`
      CREATE TRIGGER IF NOT EXISTS skills_ai AFTER INSERT ON skills BEGIN
        INSERT INTO skills_fts(rowid, id, name, description, prompt_template)
        VALUES (new.rowid, new.id, new.name, new.description, new.prompt_template);
      END
    `);

    await this.db.exec(`
      CREATE TRIGGER IF NOT EXISTS skills_ad AFTER DELETE ON skills BEGIN
        INSERT INTO skills_fts(skills_fts, rowid, id, name, description, prompt_template)
        VALUES ('delete', old.rowid, old.id, old.name, old.description, old.prompt_template);
      END
    `);

    await this.db.exec(`
      CREATE TRIGGER IF NOT EXISTS skills_au AFTER UPDATE ON skills BEGIN
        INSERT INTO skills_fts(skills_fts, rowid, id, name, description, prompt_template)
        VALUES ('delete', old.rowid, old.id, old.name, old.description, old.prompt_template);
        INSERT INTO skills_fts(rowid, id, name, description, prompt_template)
        VALUES (new.rowid, new.id, new.name, new.description, new.prompt_template);
      END
    `);
  }

  async create(input: Partial<Skill> & { name: string; promptTemplate: string }): Promise<Skill> {
    const now = new Date().toISOString();
    const skill: Skill = {
      id: crypto.randomUUID(),
      name: input.name,
      description: input.description ?? '',
      version: input.version ?? 1,
      status: input.status ?? 'active',
      promptTemplate: input.promptTemplate,
      prerequisites: input.prerequisites ?? [],
      usageStats: {
        totalUses: 0,
        successes: 0,
        failures: 0,
        lastUsed: null,
      },
      extractedFrom: input.extractedFrom ?? [],
      createdAt: now,
      updatedAt: now,
    };

    await this.db.run(
      `INSERT INTO skills (id, name, description, version, status, prompt_template, prerequisites, usage_total, usage_successes, usage_failures, usage_last_used, extracted_from, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        skill.id,
        skill.name,
        skill.description,
        skill.version,
        skill.status,
        skill.promptTemplate,
        JSON.stringify(skill.prerequisites),
        skill.usageStats.totalUses,
        skill.usageStats.successes,
        skill.usageStats.failures,
        skill.usageStats.lastUsed,
        JSON.stringify(skill.extractedFrom),
        skill.createdAt,
        skill.updatedAt,
      ]
    );

    return skill;
  }

  async get(id: string): Promise<Skill | null> {
    const row = await this.db.get(`SELECT * FROM skills WHERE id = ?`, [id]);
    if (!row) return null;
    return this.rowToSkill(row);
  }

  async list(status?: string): Promise<Skill[]> {
    let rows: any[];
    if (status) {
      rows = await this.db.all(`SELECT * FROM skills WHERE status = ? ORDER BY created_at DESC`, [status]);
    } else {
      rows = await this.db.all(`SELECT * FROM skills ORDER BY created_at DESC`);
    }
    return rows.map(r => this.rowToSkill(r));
  }

  async search(query: string, limit: number = 10): Promise<SkillSearchResult[]> {
    // FTS5 keyword search
    const rows = await this.db.all(
      `SELECT s.*, -fts.rank AS relevance
       FROM skills_fts fts
       JOIN skills s ON s.id = fts.id
       WHERE skills_fts MATCH ?
       ORDER BY fts.rank
       LIMIT ?`,
      [query, limit]
    );
    return rows.map(r => ({
      skill: this.rowToSkill(r),
      relevance: r.relevance as number,
    }));
  }

  async recordUsage(id: string, outcome: 'success' | 'failure'): Promise<void> {
    const now = new Date().toISOString();
    if (outcome === 'success') {
      await this.db.run(
        `UPDATE skills SET usage_total = usage_total + 1, usage_successes = usage_successes + 1, usage_last_used = ?, updated_at = ? WHERE id = ?`,
        [now, now, id]
      );
    } else {
      await this.db.run(
        `UPDATE skills SET usage_total = usage_total + 1, usage_failures = usage_failures + 1, usage_last_used = ?, updated_at = ? WHERE id = ?`,
        [now, now, id]
      );
    }
  }

  async deprecate(id: string): Promise<void> {
    const now = new Date().toISOString();
    await this.db.run(
      `UPDATE skills SET status = 'deprecated', updated_at = ? WHERE id = ?`,
      [now, id]
    );
  }

  async update(id: string, patch: Partial<Skill>): Promise<Skill> {
    const existing = await this.get(id);
    if (!existing) throw new Error(`Skill not found: ${id}`);

    const now = new Date().toISOString();
    const updated: Skill = {
      ...existing,
      ...patch,
      id: existing.id,
      createdAt: existing.createdAt,
      updatedAt: now,
    };

    await this.db.run(
      `UPDATE skills SET name = ?, description = ?, version = ?, status = ?, prompt_template = ?, prerequisites = ?, extracted_from = ?, updated_at = ? WHERE id = ?`,
      [
        updated.name,
        updated.description,
        updated.version,
        updated.status,
        updated.promptTemplate,
        JSON.stringify(updated.prerequisites),
        JSON.stringify(updated.extractedFrom),
        now,
        id,
      ]
    );

    return updated;
  }

  private rowToSkill(row: any): Skill {
    return {
      id: row.id,
      name: row.name,
      description: row.description ?? '',
      version: row.version ?? 1,
      status: row.status ?? 'active',
      promptTemplate: row.prompt_template,
      prerequisites: row.prerequisites ? JSON.parse(row.prerequisites) : [],
      usageStats: {
        totalUses: row.usage_total ?? 0,
        successes: row.usage_successes ?? 0,
        failures: row.usage_failures ?? 0,
        lastUsed: row.usage_last_used ?? null,
      },
      extractedFrom: row.extracted_from ? JSON.parse(row.extracted_from) : [],
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }
}
