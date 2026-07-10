import type { Database } from 'sqlite';
import type { MemoryEntry } from '../types.js';
import type { Insight, InsightType, CollisionOptions } from './types.js';
import { semanticBridge, dormantRevival, contradictionDetection } from './strategies.js';

type InsightDraft = Omit<Insight, 'id' | 'sessionId' | 'createdAt'>;

const STRATEGY_NAMES: InsightType[] = ['semantic_bridge', 'dormant_revival', 'contradiction_detection'];

export class CollisionEngine {
  private weights: Map<string, number>;
  private db: Database;

  constructor(db: Database, initialWeights?: Map<string, number>) {
    this.db = db;
    this.weights = initialWeights ?? new Map([
      ['semantic_bridge', 1.0],
      ['dormant_revival', 1.0],
      ['contradiction_detection', 1.0],
    ]);
  }

  async init(): Promise<void> {
    await this.db.exec(`
      CREATE TABLE IF NOT EXISTS insights (
        id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL,
        type TEXT NOT NULL,
        content TEXT NOT NULL,
        memory_ids TEXT DEFAULT '[]',
        strategy TEXT NOT NULL,
        novelty_score REAL DEFAULT 0.5,
        user_rating INTEGER,
        created_at TEXT NOT NULL
      )
    `);

    await this.db.exec(`
      CREATE TABLE IF NOT EXISTS collision_weights (
        strategy TEXT PRIMARY KEY,
        weight REAL NOT NULL DEFAULT 1.0,
        updated_at TEXT NOT NULL
      )
    `);

    // Load persisted weights from DB
    const rows: any[] = await this.db.all(`SELECT strategy, weight FROM collision_weights`);
    for (const row of rows) {
      this.weights.set(row.strategy, row.weight);
    }
  }

  async run(sessionId: string, memories: MemoryEntry[], options: CollisionOptions = {}): Promise<Insight[]> {
    const { strategy = 'auto', limit = 5 } = options;
    const now = new Date().toISOString();

    const selectedStrategy = this.selectStrategy(strategy === 'auto' ? undefined : strategy);

    let drafts: InsightDraft[];
    if (selectedStrategy === 'semantic_bridge') {
      drafts = semanticBridge(memories);
    } else if (selectedStrategy === 'dormant_revival') {
      drafts = dormantRevival(memories);
    } else {
      drafts = contradictionDetection(memories);
    }

    // Fetch existing insights for novelty scoring
    const existing = await this.getInsights(sessionId);

    const insights: Insight[] = [];
    for (const draft of drafts.slice(0, limit)) {
      const noveltyScore = this.scoreNovelty(draft, existing);
      const insight: Insight = {
        ...draft,
        id: crypto.randomUUID(),
        sessionId,
        noveltyScore,
        createdAt: now,
      };

      await this.db.run(
        `INSERT INTO insights (id, session_id, type, content, memory_ids, strategy, novelty_score, user_rating, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          insight.id,
          insight.sessionId,
          insight.type,
          insight.content,
          JSON.stringify(insight.memoryIds),
          insight.strategy,
          insight.noveltyScore,
          insight.userRating,
          insight.createdAt,
        ]
      );

      insights.push(insight);
    }

    return insights;
  }

  updateWeight(strategyName: string, userRating: number): void {
    const current = this.weights.get(strategyName) ?? 1.0;
    const newWeight = current * 0.8 + (userRating / 5) * 0.2;
    this.weights.set(strategyName, newWeight);

    // Persist asynchronously (fire and forget, best-effort)
    const now = new Date().toISOString();
    this.db.run(
      `INSERT INTO collision_weights (strategy, weight, updated_at)
       VALUES (?, ?, ?)
       ON CONFLICT(strategy) DO UPDATE SET weight = excluded.weight, updated_at = excluded.updated_at`,
      [strategyName, newWeight, now]
    ).catch(() => {
      // Silently ignore persistence errors — in-memory weight is still updated
    });
  }

  getWeights(): Record<string, number> {
    return Object.fromEntries(this.weights.entries());
  }

  async getInsights(sessionId: string, limit?: number): Promise<Insight[]> {
    let rows: any[];
    if (limit !== undefined) {
      rows = await this.db.all(
        `SELECT * FROM insights WHERE session_id = ? ORDER BY created_at DESC LIMIT ?`,
        [sessionId, limit]
      );
    } else {
      rows = await this.db.all(
        `SELECT * FROM insights WHERE session_id = ? ORDER BY created_at DESC`,
        [sessionId]
      );
    }
    return rows.map(r => this.rowToInsight(r));
  }

  private selectStrategy(requested?: InsightType): InsightType {
    if (requested && STRATEGY_NAMES.includes(requested)) {
      return requested;
    }

    // Weighted random selection
    const total = STRATEGY_NAMES.reduce((sum, s) => sum + (this.weights.get(s) ?? 1.0), 0);
    let rand = Math.random() * total;

    for (const name of STRATEGY_NAMES) {
      rand -= this.weights.get(name) ?? 1.0;
      if (rand <= 0) return name;
    }

    return 'semantic_bridge';
  }

  private scoreNovelty(draft: InsightDraft, existingInsights: Insight[]): number {
    if (existingInsights.length === 0) return 1.0;

    // Low novelty if similar content string exists
    const draftKw = extractKeywords(draft.content);

    let maxOverlap = 0;
    for (const existing of existingInsights) {
      const existingKw = extractKeywords(existing.content);
      const overlap = overlapCount(draftKw, existingKw);
      const normalized = draftKw.size > 0 ? overlap / draftKw.size : 0;
      if (normalized > maxOverlap) maxOverlap = normalized;
    }

    return Math.max(0, 1.0 - maxOverlap);
  }

  private rowToInsight(row: any): Insight {
    return {
      id: row.id,
      sessionId: row.session_id,
      type: row.type as InsightType,
      content: row.content,
      memoryIds: row.memory_ids ? JSON.parse(row.memory_ids) : [],
      strategy: row.strategy,
      noveltyScore: row.novelty_score ?? 0.5,
      userRating: row.user_rating ?? null,
      createdAt: row.created_at,
    };
  }
}

function extractKeywords(text: string): Set<string> {
  return new Set(
    text.toLowerCase()
      .replace(/[^\w\s]/g, ' ')
      .split(/\s+/)
      .filter(w => w.length > 3)
  );
}

function overlapCount(a: Set<string>, b: Set<string>): number {
  let count = 0;
  for (const w of a) if (b.has(w)) count++;
  return count;
}
