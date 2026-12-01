/**
 * Engram v0.7 - Main Implementation
 * 
 * Persistent semantic memory for AI agents with:
 * - Embedding cache (LRU)
 * - FTS5 hybrid search
 * - Batch embedding
 * - Deduplication
 * - Importance scoring
 * - Recency decay
 * - Multi-hop graph traversal
 * - WAL mode
 */

import { open, Database } from 'sqlite';
import sqlite3 from 'sqlite3';
import { EmbeddingCache } from './cache/embedding-cache.js';
import { FTS5Search } from './search/fts5.js';
import {
  calculateRecencyBoost,
  calculateHybridScore,
  rankMemories,
  normalizeBM25,
  DEFAULT_WEIGHTS,
} from './search/hybrid.js';
import { rerank } from './search/reranker.js';
import { extractPropositions } from './search/propositions.js';
import { QdrantStore, isJunkProposition } from './vector/qdrant-store.js';
import { embedBatch } from './utils/batch.js';
import {
  cosineSimilarity,
  findSimilarInList,
  generateContentHash,
  deduplicateMemories,
} from './utils/dedup.js';
import { createEmbeddingProvider, EmbeddingProvider } from './embeddings/provider.js';
import { findPath, findNearbyEntities } from './graph/traversal.js';
import { scoreEpistemic } from './epistemic/scorer.js';
import {
  createEpistemicEventsTable,
  appendEpistemicEvent,
  listEpistemicEventsByMemory,
  listEpistemicEventsByMemoryIds,
} from './epistemic/store.js';
import { groupEventsByMemoryId, DEFAULT_REINFORCE_BOOST, type EpistemicEvent } from './epistemic/events.js';
import { SkillRegistry } from './skills/registry.js';
import { CollisionEngine } from './collision/engine.js';
import { DigestRegistry } from './wiki/digest.js';
import { lint as runLint } from './wiki/lint.js';
import { buildIndex } from './wiki/index-builder.js';
import { appendLog, queryLog } from './wiki/log.js';
import type { LintResult, LogEntry } from './wiki/types.js';
import type {
  MemoryEntry,
  UserMemoryEntry,
  MemoryTier,
  MemoryRole,
  EngramConfig,
  RecallOptions,
  RecallIterOptions,
  ConsolidateOptions,
  ConsolidationResult,
  SessionStats,
  UserStats,
  ForgetOptions,
  GraphResult,
  GraphPathResult,
  GraphEdge,
  HybridSearchResult,
} from './types.js';
import type { EpistemicMetadata } from './epistemic/scorer.js';
import type { Insight, CollisionOptions } from './collision/types.js';

export * from './types.js';
export { EmbeddingCache } from './cache/embedding-cache.js';
export { FTS5Search } from './search/fts5.js';
export * from './search/hybrid.js';
export * from './utils/batch.js';
export * from './utils/dedup.js';
export * from './utils/fingerprint.js';
export { createEmbeddingProvider } from './embeddings/provider.js';
export type { EmbeddingProvider } from './embeddings/provider.js';
export * from './graph/traversal.js';
export { rerank, rerankerAvailable } from './search/reranker.js';
export { extractPropositions } from './search/propositions.js';
export type { Proposition } from './search/propositions.js';
export type { RerankerResult } from './search/reranker.js';
// v0.8 exports
export * from './epistemic/index.js';
export { SkillRegistry } from './skills/index.js';
export type { Skill, SkillSearchResult } from './skills/index.js';
export { CollisionEngine } from './collision/index.js';
export type { Insight, InsightType, CollisionOptions } from './collision/index.js';
// v0.8 wiki exports
export * from './wiki/index.js';
export * from './reflect/index.js';
export * from './importance/index.js';

/**
 * Keys of EngramConfig that have a default value in DEFAULT_CONFIG.
 * Fields outside this set stay optional (embeddingProvider, embeddingApiKey,
 * rerankerUrl, qdrantApiKey, extensaInstructionPrefix).
 */
type DefaultedKeys =
  | 'dbPath' | 'maxContextLength' | 'embeddingUrl' | 'embeddingModel'
  | 'semanticSearch' | 'graphMemory' | 'graphModel'
  | 'autoConsolidate' | 'consolidateThreshold' | 'consolidateKeep'
  | 'consolidateBatch' | 'consolidateModel'
  | 'embeddingCacheSize' | 'embeddingBatchSize' | 'dedupThreshold'
  | 'enableImportanceScoring' | 'recencyHalfLifeDays' | 'graphMaxDepth'
  | 'enableFTS5' | 'enableWAL' | 'rerankerTopK'
  | 'vectorBackend' | 'qdrantUrl' | 'qdrantCollection';

type DefaultedEngramConfig = Required<Pick<EngramConfig, DefaultedKeys>>;

/**
 * Main Engram class - persistent semantic memory for AI agents
 */
export class Engram {
  private db: Database | null = null;
  private config: EngramConfig & DefaultedEngramConfig;
  private cache: EmbeddingCache;
  private fts5: FTS5Search | null = null;
  private initialized = false;

  /**
   * Direct Qdrant client used when vectorBackend='qdrant'. Null for sqlite backend.
   * One collection for all sessions; SQLite remains the source of truth.
   */
  private qdrant: QdrantStore | null = null;

  // v0.8 components
  private _skills: SkillRegistry | null = null;
  private _collision: CollisionEngine | null = null;
  private _wiki: DigestRegistry | null = null;

  // Default values applied when the user omits a field. Fields without sensible
  // defaults (embeddingProvider, embeddingApiKey, rerankerUrl, qdrantApiKey,
  // extensaInstructionPrefix) stay undefined and are read via optional access.
  private static readonly DEFAULT_CONFIG: DefaultedEngramConfig = {
    dbPath: ':memory:',
    maxContextLength: 4000,
    embeddingUrl: 'http://localhost:11434',
    embeddingModel: 'nomic-embed-text',
    semanticSearch: true,
    graphMemory: false,
    graphModel: 'qwen2.5:32b',
    autoConsolidate: false,
    consolidateThreshold: 100,
    consolidateKeep: 20,
    consolidateBatch: 50,
    consolidateModel: 'qwen2.5:32b',
    embeddingCacheSize: 1000,
    embeddingBatchSize: 10,
    dedupThreshold: 0.95,
    enableImportanceScoring: false,
    recencyHalfLifeDays: 30,
    graphMaxDepth: 3,
    enableFTS5: true,
    enableWAL: true,
    rerankerTopK: 20,
    vectorBackend: 'sqlite',
    qdrantUrl: 'http://localhost:6333',
    qdrantCollection: 'engram_memories',
  };

  constructor(config: EngramConfig = {}) {
    this.config = { ...Engram.DEFAULT_CONFIG, ...config };
    this.cache = new EmbeddingCache({ maxSize: this.config.embeddingCacheSize });

    // T-P2-04 — refuse to silently ship an "AI that forgets" in production.
    // If NODE_ENV=production and the caller did not provide an explicit
    // dbPath, throw at construct time so the misconfig is loud.
    if (
      process.env.NODE_ENV === 'production' &&
      (config.dbPath === undefined || config.dbPath === ':memory:')
    ) {
      throw new Error(
        '[Engram] Refusing to start with dbPath=":memory:" in production. ' +
          'Set { dbPath: "./engram.db" } (or another file path). See ' +
          'packages/engram/MIGRATION-v0-to-v2.md.'
      );
    }
  }

  /** Preset: OpenAI-hosted embeddings. Zero local infra. */
  static openai(opts: { apiKey?: string; dbPath?: string; model?: string } = {}): Engram {
    return new Engram({
      dbPath: opts.dbPath,
      embeddingProvider: 'openai',
      embeddingModel: opts.model ?? 'text-embedding-3-small',
      embeddingApiKey: opts.apiKey,
    });
  }

  /** Preset: self-hosted Ollama embeddings. */
  static local(opts: { dbPath?: string; url?: string; model?: string } = {}): Engram {
    return new Engram({
      dbPath: opts.dbPath,
      embeddingProvider: 'ollama',
      embeddingUrl: opts.url ?? 'http://localhost:11434',
      embeddingModel: opts.model ?? 'nomic-embed-text',
    });
  }

  /**
   * Initialize the database and create tables
   */
  async init(): Promise<void> {
    if (this.initialized) return;

    // Open database with WAL mode if enabled
    this.db = await open({
      filename: this.config.dbPath,
      driver: sqlite3.Database,
    });

    // Enable WAL mode for better concurrency
    if (this.config.enableWAL) {
      await this.db.exec('PRAGMA journal_mode = WAL');
      await this.db.exec('PRAGMA synchronous = NORMAL');
    }

    // Enable foreign keys
    await this.db.exec('PRAGMA foreign_keys = ON');

    // Backfill columns on pre-v0.7 databases before createTables() creates
    // indexes that reference them (idx_memories_tier would otherwise fail).
    await this.migrateLegacyColumns();

    // Create tables
    await this.createTables();

    // Initialize FTS5
    this.fts5 = new FTS5Search(this.db, this.config.enableFTS5);
    await this.fts5.init();

    // Initialize Qdrant vector backend when requested
    if (this.config.vectorBackend === 'qdrant') {
      this.qdrant = new QdrantStore({
        url: this.config.qdrantUrl || 'http://localhost:6333',
        apiKey: this.config.qdrantApiKey,
        collection: this.config.qdrantCollection || 'engram_memories',
      });
    }

    // Initialize v0.8 components
    this._skills = new SkillRegistry(this.db);
    await this._skills.init();
    this._collision = new CollisionEngine(this.db);
    await this._collision.init();
    this._wiki = new DigestRegistry(this.db);
    await this._wiki.init();

    this.initialized = true;
  }

  /** Qdrant payload for a memory row (used by remember + migrateToQdrant). */
  private _qdrantPayload(sessionId: string, role: string, metadata?: Record<string, unknown> | null): Record<string, unknown> {
    const isProp = metadata?.type === 'proposition';
    return {
      session_id: sessionId,
      role,
      type: isProp ? 'proposition' : 'memory',
      ...(isProp && typeof metadata?.parentId === 'string' ? { parent_id: metadata.parentId } : {}),
    };
  }

  /**
   * Create database tables
   */
  private async createTables(): Promise<void> {
    if (!this.db) throw new Error('Database not initialized');

    // Main memories table
    await this.db.exec(`
      CREATE TABLE IF NOT EXISTS memories (
        id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL,
        content TEXT NOT NULL,
        role TEXT NOT NULL,
        timestamp TEXT NOT NULL,
        tier TEXT NOT NULL DEFAULT 'working',
        content_hash TEXT NOT NULL,
        embedding TEXT,
        importance REAL DEFAULT 0.5,
        metadata TEXT,
        consolidated_from TEXT,
        created_at TEXT DEFAULT CURRENT_TIMESTAMP
      )
    `);

    // User memories table (cross-session)
    await this.db.exec(`
      CREATE TABLE IF NOT EXISTS user_memories (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        content TEXT NOT NULL,
        role TEXT NOT NULL,
        timestamp TEXT NOT NULL,
        tier TEXT NOT NULL DEFAULT 'working',
        content_hash TEXT NOT NULL,
        embedding TEXT,
        importance REAL DEFAULT 0.5,
        metadata TEXT,
        consolidated_from TEXT,
        created_at TEXT DEFAULT CURRENT_TIMESTAMP
      )
    `);

    // Graph edges table
    await this.db.exec(`
      CREATE TABLE IF NOT EXISTS graph_edges (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        session_id TEXT NOT NULL,
        from_entity TEXT NOT NULL,
        relation TEXT NOT NULL,
        to_entity TEXT NOT NULL,
        confidence REAL DEFAULT 1.0,
        memory_id TEXT,
        created_at TEXT DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (memory_id) REFERENCES memories(id) ON DELETE SET NULL
      )
    `);

    // Indexes
    await this.db.exec(`CREATE INDEX IF NOT EXISTS idx_memories_session ON memories(session_id)`);
    await this.db.exec(`CREATE INDEX IF NOT EXISTS idx_memories_tier ON memories(tier)`);
    await this.db.exec(`CREATE INDEX IF NOT EXISTS idx_memories_timestamp ON memories(timestamp)`);
    await this.db.exec(`CREATE INDEX IF NOT EXISTS idx_memories_hash ON memories(content_hash)`);
    await this.db.exec(`CREATE INDEX IF NOT EXISTS idx_user_memories_user ON user_memories(user_id)`);
    await this.db.exec(`CREATE INDEX IF NOT EXISTS idx_graph_edges_session ON graph_edges(session_id)`);
    await this.db.exec(`CREATE INDEX IF NOT EXISTS idx_graph_edges_from ON graph_edges(from_entity)`);
    await this.db.exec(`CREATE INDEX IF NOT EXISTS idx_graph_edges_to ON graph_edges(to_entity)`);

    // v0.8 epistemic verified table
    await this.db.exec(`
      CREATE TABLE IF NOT EXISTS epistemic_verified (
        memory_id TEXT PRIMARY KEY,
        verified_at TEXT NOT NULL
      )
    `);

    // Epistemic events: append-only log of trust signals
    await createEpistemicEventsTable(this.db);

    // v0.8 wiki: digests table
    await this.db.exec(`
      CREATE TABLE IF NOT EXISTS digests (
        id TEXT PRIMARY KEY,
        slug TEXT NOT NULL,
        subtype TEXT NOT NULL,
        entity_id TEXT,
        topic_tags TEXT DEFAULT '[]',
        source_refs TEXT DEFAULT '[]',
        body TEXT NOT NULL,
        version INTEGER DEFAULT 1,
        confidence REAL DEFAULT 0.5,
        status TEXT DEFAULT 'current',
        superseded_by TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      )
    `);
    
    // v0.8 wiki: index for fast slug lookups
    await this.db.exec(`CREATE INDEX IF NOT EXISTS idx_digests_slug ON digests(slug)`);
    await this.db.exec(`CREATE INDEX IF NOT EXISTS idx_digests_status ON digests(status)`);

    // v0.8 wiki: FTS5 virtual table for digest search
    await this.db.exec(`
      CREATE VIRTUAL TABLE IF NOT EXISTS digests_fts USING fts5(
        id UNINDEXED, slug, body,
        content=digests, content_rowid=rowid
      )
    `);

    // v0.8 wiki: activity log
    await this.db.exec(`
      CREATE TABLE IF NOT EXISTS digest_log (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        event_type TEXT NOT NULL,
        summary TEXT NOT NULL,
        metadata TEXT DEFAULT '{}',
        created_at TEXT NOT NULL
      )
    `);
  }

  /**
   * Backfill columns on databases created by pre-v0.7 releases.
   * CREATE TABLE IF NOT EXISTS skips existing tables entirely, so legacy DBs
   * miss newer columns (tier, importance, consolidated_from, created_at).
   */
  private async migrateLegacyColumns(): Promise<void> {
    if (!this.db) return;

    const expected: Record<string, Array<{ name: string; ddl: string }>> = {
      memories: [
        { name: 'tier', ddl: "tier TEXT NOT NULL DEFAULT 'working'" },
        { name: 'importance', ddl: 'importance REAL DEFAULT 0.5' },
        { name: 'consolidated_from', ddl: 'consolidated_from TEXT' },
        { name: 'created_at', ddl: 'created_at TEXT' },
      ],
      user_memories: [
        { name: 'tier', ddl: "tier TEXT NOT NULL DEFAULT 'working'" },
        { name: 'importance', ddl: 'importance REAL DEFAULT 0.5' },
        { name: 'consolidated_from', ddl: 'consolidated_from TEXT' },
        { name: 'created_at', ddl: 'created_at TEXT' },
      ],
    };

    for (const [table, columns] of Object.entries(expected)) {
      const info = await this.db.all(`PRAGMA table_info(${table})`);
      if (info.length === 0) continue; // table itself didn't pre-exist; CREATE handled it
      const present = new Set(info.map((r: any) => r.name));
      for (const col of columns) {
        if (present.has(col.name)) continue;
        await this.db.exec(`ALTER TABLE ${table} ADD COLUMN ${col.ddl}`);
      }
    }
  }

  /**
   * Generate embedding for text. Routes to Ollama or OpenAI based on config.
   * Provider is auto-detected from embeddingModel when embeddingProvider is unset:
   * models beginning with 'text-embedding-' are OpenAI; everything else Ollama.
   */
  async embed(text: string): Promise<number[] | null> {
    const trimmed = text.slice(0, this.config.maxContextLength);
    const contentHash = generateContentHash(trimmed);

    const cached = this.cache.get(contentHash);
    if (cached) {
      return cached;
    }

    const provider = this.resolveEmbeddingProvider();
    try {
      const embedding = provider === 'openai'
        ? await this.embedViaOpenAI(trimmed)
        : await this.embedViaOllama(trimmed);

      if (embedding) this.cache.set(contentHash, embedding);
      return embedding ?? null;
    } catch (error) {
      console.error('[Engram] Embedding error:', error);
      return null;
    }
  }

  private resolveEmbeddingProvider(): 'ollama' | 'openai' {
    if (this.config.embeddingProvider) return this.config.embeddingProvider;
    return this.config.embeddingModel?.startsWith('text-embedding-') ? 'openai' : 'ollama';
  }

  /** T-P2-07 — bounded timeout on embed calls. v0.2 had this; v2.0 dropped it. */
  private embedAbortSignal(): AbortSignal {
    const ms = this.config.embeddingTimeoutMs ?? 15000;
    return AbortSignal.timeout(ms);
  }

  private async embedViaOllama(text: string): Promise<number[] | null> {
    const response = await fetch(`${this.config.embeddingUrl}/api/embeddings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: this.config.embeddingModel, prompt: text }),
      signal: this.embedAbortSignal(),
    });
    if (!response.ok) {
      throw new Error(`Ollama embedding failed: ${response.status} ${response.statusText}`);
    }
    const data = (await response.json()) as { embedding?: number[] };
    return data.embedding ?? null;
  }

  private async embedViaOpenAI(text: string): Promise<number[] | null> {
    return (await this.embedViaOpenAIRaw(text))[0] ?? null;
  }

  /** OpenAI-compatible /v1/embeddings call; `input` may be a string or an array. Result is in input order. */
  private async embedViaOpenAIRaw(input: string | string[]): Promise<(number[] | null)[]> {
    // T-P3-03 — only fall back to OPENAI_API_KEY env when the caller has
    // explicitly opted in via `allowEnvKeys: true`. The old default — "read
    // env automatically" — surprised auditors and made it impossible to
    // know which key a given call used.
    const envKey = this.config.allowEnvKeys === true ? process.env.OPENAI_API_KEY : undefined;
    const apiKey = this.config.embeddingApiKey ?? envKey;
    if (!apiKey) {
      throw new Error(
        '[Engram] OpenAI embedding requires an API key. Set config.embeddingApiKey, ' +
          'or pass allowEnvKeys: true to opt in to OPENAI_API_KEY from process.env.'
      );
    }
    // 'http://localhost:11434' is the Ollama default; switch to OpenAI's host
    // when the user didn't override embeddingUrl.
    const base = this.config.embeddingUrl === 'http://localhost:11434'
      ? 'https://api.openai.com'
      : this.config.embeddingUrl;
    const response = await fetch(`${base}/v1/embeddings`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({ model: this.config.embeddingModel, input }),
      signal: this.embedAbortSignal(),
    });
    if (!response.ok) {
      const body = await response.text().catch(() => '');
      throw new Error(
        `OpenAI embedding failed: ${response.status} ${response.statusText}${body ? ` — ${body.slice(0, 200)}` : ''}`
      );
    }
    const data = (await response.json()) as { data?: Array<{ embedding?: number[]; index?: number }> };
    const n = Array.isArray(input) ? input.length : 1;
    const out: (number[] | null)[] = new Array(n).fill(null);
    (data.data ?? []).forEach((d, pos) => {
      const i = typeof d.index === 'number' ? d.index : pos;
      if (i >= 0 && i < n) out[i] = d.embedding ?? null;
    });
    return out;
  }

  /**
   * Embed many texts with as few HTTP calls as possible. OpenAI-compatible
   * providers get one request per chunk of 32 (`input: string[]`); Ollama
   * falls back to sequential calls. Cache-aware; failed items come back null.
   */
  async embedMany(texts: string[]): Promise<(number[] | null)[]> {
    const trimmed = texts.map(t => t.slice(0, this.config.maxContextLength));
    const out: (number[] | null)[] = new Array(trimmed.length).fill(null);
    const todo: number[] = [];
    trimmed.forEach((t, i) => {
      const hit = this.cache.get(generateContentHash(t));
      if (hit) out[i] = hit; else todo.push(i);
    });
    if (todo.length === 0) return out;

    if (this.resolveEmbeddingProvider() !== 'openai') {
      for (const i of todo) out[i] = await this.embed(trimmed[i]!);
      return out;
    }
    for (let k = 0; k < todo.length; k += 32) {
      const idx = todo.slice(k, k + 32);
      try {
        const vecs = await this.embedViaOpenAIRaw(idx.map(i => trimmed[i]!));
        idx.forEach((i, j) => {
          const v = vecs[j] ?? null;
          out[i] = v;
          if (v) this.cache.set(generateContentHash(trimmed[i]!), v);
        });
      } catch (error) {
        console.error('[Engram] Batch embedding error:', error);
      }
    }
    return out;
  }

  /**
   * Generate embeddings for multiple texts in batches
   */
  async embedBatch(texts: string[]): Promise<(number[] | null)[]> {
    return embedBatch(
      texts,
      (text) => this.embed(text),
      this.config.embeddingBatchSize
    );
  }

  /**
   * Calculate importance score for content (0-1)
   */
  private async calculateImportance(content: string): Promise<number> {
    // Fast-path heuristics
    const lowerContent = content.toLowerCase();
    const importantKeywords = ['remember', 'important', 'critical', 'key', 'essential', 'note', 'fact'];
    const keywordMatches = importantKeywords.filter(kw => lowerContent.includes(kw)).length;
    
    let score = 0.5; // Base score
    score += keywordMatches * 0.05; // Boost for keywords
    score += Math.min(content.length / 2000, 0.2); // Slight boost for longer content

    return Math.min(1, Math.max(0, score));
  }

  /**
   * Store a memory entry
   */
  async remember(
    sessionId: string,
    content: string,
    role: MemoryRole = 'assistant',
    metadata?: Record<string, unknown>
  ): Promise<MemoryEntry> {
    if (!this.db) await this.init();
    if (!this.db) throw new Error('Database not initialized');

    const trimmed = content.slice(0, this.config.maxContextLength);
    const contentHash = generateContentHash(trimmed);
    const id = crypto.randomUUID();
    const timestamp = new Date();

    // Check for duplicates if semantic search is enabled
    if (this.config.semanticSearch) {
      const similar = await this.findSimilarByHash(sessionId, contentHash, trimmed);
      if (similar.length > 0) {
        const best = similar[0]!;
        if (best.similarity >= this.config.dedupThreshold) {
          return best.memory;
        }
      }
    }

    // Generate embedding
    let embedding: number[] | null = null;
    if (this.config.semanticSearch) {
      embedding = await this.embed(trimmed);
    }

    // Calculate importance
    let importance = 0.5;
    if (this.config.enableImportanceScoring) {
      importance = await this.calculateImportance(trimmed);
    }

    const entry: MemoryEntry = {
      id,
      sessionId,
      content: trimmed,
      role,
      timestamp,
      tier: 'working',
      contentHash,
      embedding: embedding ?? undefined,
      importance,
      metadata,
    };

    // Store in database
    await this.db.run(
      `INSERT INTO memories (id, session_id, content, role, timestamp, tier, content_hash, embedding, importance, metadata)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        entry.id,
        entry.sessionId,
        entry.content,
        entry.role,
        entry.timestamp.toISOString(),
        entry.tier,
        entry.contentHash,
        embedding ? JSON.stringify(embedding) : null,
        entry.importance,
        metadata ? JSON.stringify(metadata) : null,
      ]
    );

    // Extract graph if enabled
    if (this.config.graphMemory) {
      await this.extractGraph(sessionId, entry.id, trimmed);
    }

    const qdrantPoints: Array<{ id: string; vector: number[]; payload: Record<string, unknown> }> = [];
    if (this.qdrant && embedding) {
      qdrantPoints.push({ id: entry.id, vector: embedding, payload: this._qdrantPayload(sessionId, role, metadata) });
    }

    // Extract and store propositions as shadow entries ("small-to-big":
    // fragments are matched, recall() maps hits back to the parent).
    if (this.config.semanticSearch) {
      const props = extractPropositions(trimmed).filter(p => p !== trimmed && !isJunkProposition(p));
      // One batched embeddings request instead of one HTTP call per fragment.
      const propEmbeddings = props.length ? await this.embedMany(props) : [];
      for (let i = 0; i < props.length; i++) {
        const propText = props[i]!;
        const propEmbedding = propEmbeddings[i] ?? null;
        const propId = crypto.randomUUID();
        const propMeta = { parentId: entry.id, type: 'proposition' };
        await this.db.run(
          `INSERT INTO memories (id, session_id, content, role, timestamp, tier, content_hash, embedding, importance, metadata)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            propId,
            sessionId,
            propText,
            role,
            timestamp.toISOString(),
            'working',
            generateContentHash(propText),
            propEmbedding ? JSON.stringify(propEmbedding) : null,
            importance,
            JSON.stringify(propMeta),
          ]
        );
        // FTS5 is auto-indexed via triggers on INSERT
        if (this.qdrant && propEmbedding) {
          qdrantPoints.push({ id: propId, vector: propEmbedding, payload: this._qdrantPayload(sessionId, role, propMeta) });
        }
      }
    }

    // Vector index write. SQLite is the source of truth, so a Qdrant outage
    // must not lose the memory: log and let migrateToQdrant() backfill later.
    if (this.qdrant && qdrantPoints.length) {
      try {
        await this.qdrant.upsert(qdrantPoints);
      } catch (err) {
        console.error('[Engram] Qdrant upsert failed (memory kept in SQLite):', err);
      }
    }

    return entry;
  }

  /**
   * Find similar memories by content hash and embedding
   */
  private async findSimilarByHash(
    sessionId: string,
    contentHash: string,
    content: string,
    threshold?: number
  ): Promise<Array<{ memory: MemoryEntry; similarity: number }>> {
    if (!this.db) return [];

    // First check exact hash match
    const exact = await this.db.get(
      `SELECT * FROM memories WHERE session_id = ? AND content_hash = ? AND tier != 'archived'`,
      [sessionId, contentHash]
    );

    if (exact) {
      return [{
        memory: this.rowToMemory(exact),
        similarity: 1.0,
      }];
    }

    // Check embedding similarity
    const embedding = await this.embed(content);
    if (!embedding) return [];

    const rows = await this.db.all(
      `SELECT * FROM memories WHERE session_id = ? AND tier != 'archived' AND embedding IS NOT NULL LIMIT 100`,
      [sessionId]
    );

    const memories = rows.map(r => this.rowToMemory(r));
    return findSimilarInList(embedding, memories, threshold ?? this.config.dedupThreshold);
  }

  /**
   * Convert database row to MemoryEntry
   */
  private rowToMemory(row: any): MemoryEntry {
    return {
      id: row.id,
      sessionId: row.session_id,
      content: row.content,
      role: row.role,
      timestamp: new Date(row.timestamp),
      tier: row.tier,
      contentHash: row.content_hash,
      embedding: row.embedding ? JSON.parse(row.embedding) : undefined,
      importance: row.importance ?? 0.5,
      metadata: row.metadata ? JSON.parse(row.metadata) : undefined,
      consolidatedFrom: row.consolidated_from ? JSON.parse(row.consolidated_from) : undefined,
    };
  }

  /**
   * Convert database row to UserMemoryEntry
   */
  private rowToUserMemory(row: any): UserMemoryEntry {
    return {
      id: row.id,
      userId: row.user_id,
      content: row.content,
      role: row.role,
      timestamp: new Date(row.timestamp),
      tier: row.tier,
      contentHash: row.content_hash,
      embedding: row.embedding ? JSON.parse(row.embedding) : undefined,
      importance: row.importance ?? 0.5,
      metadata: row.metadata ? JSON.parse(row.metadata) : undefined,
      consolidatedFrom: row.consolidated_from ? JSON.parse(row.consolidated_from) : undefined,
    };
  }

  /**
   * Turn raw hit maps (memory id -> score) into one entry per *parent* memory.
   * Proposition rows are shadow fragments of a parent; returning them verbatim
   * gives the caller context-free snippets, so each fragment hit is credited
   * to its parent (best score wins). Rows are loaded without the embedding
   * column, in two batched queries.
   */
  private async _collapseToParents(
    sessionId: string,
    tiers: string[],
    vectorHits: Map<string, number>,
    keywordHits: Map<string, number>
  ): Promise<Array<{ memory: MemoryEntry; semanticScore: number; keywordScore: number }>> {
    const ids = [...new Set([...vectorHits.keys(), ...keywordHits.keys()])];
    if (ids.length === 0) return [];

    const COLS = 'id, session_id, content, role, timestamp, tier, content_hash, importance, metadata, consolidated_from';
    const tierSet = new Set(tiers);
    const load = async (list: string[]): Promise<any[]> => {
      const out: any[] = [];
      for (let i = 0; i < list.length; i += 500) {
        const chunk = list.slice(i, i + 500);
        out.push(...await this.db!.all(
          `SELECT ${COLS} FROM memories WHERE id IN (${chunk.map(() => '?').join(',')})`,
          chunk
        ));
      }
      return out;
    };

    const hitRows = await load(ids);
    const parentOf = new Map<string, string>();   // hit id -> parent id
    const parents = new Map<string, any>();       // parent id -> row
    for (const row of hitRows) {
      const meta = row.metadata ? JSON.parse(row.metadata) : null;
      if (meta?.type === 'proposition' && typeof meta.parentId === 'string') {
        parentOf.set(row.id, meta.parentId);
      } else {
        parentOf.set(row.id, row.id);
        parents.set(row.id, row);
      }
    }
    const missing = [...new Set(parentOf.values())].filter(id => !parents.has(id));
    for (const row of await load(missing)) parents.set(row.id, row);

    const best = new Map<string, { memory: MemoryEntry; semanticScore: number; keywordScore: number }>();
    for (const [hitId, parentId] of parentOf) {
      const row = parents.get(parentId);
      if (!row) continue;                                            // orphan fragment
      if (sessionId !== '*' && row.session_id !== sessionId) continue;
      if (!tierSet.has(row.tier)) continue;
      let e = best.get(parentId);
      if (!e) {
        e = { memory: this.rowToMemory(row), semanticScore: 0, keywordScore: 0 };
        best.set(parentId, e);
      }
      e.semanticScore = Math.max(e.semanticScore, vectorHits.get(hitId) ?? 0);
      e.keywordScore = Math.max(e.keywordScore, keywordHits.get(hitId) ?? 0);
    }
    return [...best.values()];
  }

  /**
   * Recall memories based on query with hybrid scoring
   */
  async recall(
    sessionId: string,
    query?: string,
    options: RecallOptions = {}
  ): Promise<MemoryEntry[]> {
    if (!this.db) await this.init();
    if (!this.db) throw new Error('Database not initialized');

    const {
      limit = 10,
      before,
      after,
      role,
      tiers = ['working', 'long_term'],
      threshold = 0.7,
      applyDecay = true,
    } = options;

    let memories: MemoryEntry[] = [];
    let keywordResults: Map<string, number> = new Map();

    // If query provided, use hybrid search
    if (query && query.trim()) {
      // Get keyword search results from FTS5
      if (this.fts5?.isEnabled()) {
        const ftsResults = await this.fts5.search(sessionId, query, limit * 2);
        for (const result of ftsResults) {
          keywordResults.set(result.memoryId, normalizeBM25(result.rank));
        }
      }

      // Get semantic search results
      if (this.config.semanticSearch) {
        const queryEmbedding = await this.embed(query);
        const vectorHits = new Map<string, number>();

        if (queryEmbedding && this.qdrant) {
          // Qdrant path: one ANN query over the shared collection; the session
          // filter is applied server-side ('*' = all sessions).
          try {
            const filter = sessionId === '*'
              ? undefined
              : { must: [{ key: 'session_id', match: { value: sessionId } }] };
            const hits = await this.qdrant.search(queryEmbedding, Math.max(limit * 5, 50), filter);
            for (const h of hits) {
              if (h.score >= threshold) vectorHits.set(h.id, h.score);
            }
          } catch (err) {
            console.error('[Engram] Qdrant search failed, falling back to keyword results:', err);
          }
        } else if (queryEmbedding) {
          // SQLite cosine path (no vector index; O(N) scan, fine for small DBs)
          const placeholders = tiers.map(() => '?').join(',');
          const rows = await this.db!.all(
            `SELECT id, embedding FROM memories
             WHERE (? = '*' OR session_id = ?) AND tier IN (${placeholders}) AND embedding IS NOT NULL`,
            [sessionId, sessionId, ...tiers]
          );
          for (const row of rows as any[]) {
            const similarity = cosineSimilarity(queryEmbedding, JSON.parse(row.embedding));
            if (similarity >= threshold) vectorHits.set(row.id, similarity);
          }
        }

        // Map proposition hits to their parent memory and merge both signals.
        const combined = await this._collapseToParents(sessionId, tiers, vectorHits, keywordResults);

        // Rank using hybrid scoring (V27 RRF — unchanged)
        const ranked = rankMemories(
          combined,
          DEFAULT_WEIGHTS,
          new Date(),
          applyDecay ? this.config.recencyHalfLifeDays : undefined
        );

        memories = ranked.map(r => { r.memory.similarity = r.semanticScore; return r.memory; });

        // Cross-encoder reranking (if enabled)
        if (options.rerank && this.config.rerankerUrl && memories.length > 1) {
          const topK = this.config.rerankerTopK ?? 20;
          const candidates = memories.slice(0, topK);
          // Cross-encoders reject the WHOLE request if any query+doc pair
          // exceeds their batch (bge-reranker on llama.cpp: 512 tokens), so
          // truncate, and retry once with half the budget.
          const maxChars = this.config.rerankerMaxChars ?? 800;
          let reranked = await rerank(
            query,
            candidates.map(m => m.content.slice(0, maxChars)),
            this.config.rerankerUrl,
            topK
          );
          if (!reranked) {
            reranked = await rerank(
              query,
              candidates.map(m => m.content.slice(0, Math.floor(maxChars / 2))),
              this.config.rerankerUrl,
              topK
            );
          }
          if (reranked) {
            const reordered = reranked.map(r => {
              const m = candidates[r.index]!;
              m.rerankScore = r.score;
              return m;
            });
            // Append any memories beyond topK that weren't reranked
            memories = [...reordered, ...memories.slice(topK)];
          }
        }
      } else {
        // Keyword only search (fragments mapped to their parents as well)
        const combined = await this._collapseToParents(sessionId, tiers, new Map(), keywordResults);
        memories = combined
          .sort((x, y) => y.keywordScore - x.keywordScore)
          .map(c => c.memory);
      }
    } else {
      // No query - return recent memories
      const placeholders = tiers.map(() => '?').join(',');
      let sql = `SELECT * FROM memories WHERE (? = '*' OR session_id = ?) AND tier IN (${placeholders})`;
      const params: any[] = [sessionId, sessionId, ...tiers];

      if (before) {
        sql += ` AND timestamp < ?`;
        params.push(before.toISOString());
      }
      if (after) {
        sql += ` AND timestamp > ?`;
        params.push(after.toISOString());
      }
      if (role) {
        sql += ` AND role = ?`;
        params.push(role);
      }

      sql += ` ORDER BY timestamp DESC LIMIT ?`;
      params.push(limit);

      const rows = await this.db.all(sql, params);
      memories = rows.map(r => this.rowToMemory(r));
    }

    // Apply filters
    if (before) {
      memories = memories.filter(m => m.timestamp < before);
    }
    if (after) {
      memories = memories.filter(m => m.timestamp > after);
    }
    if (role) {
      memories = memories.filter(m => m.role === role);
    }

    return memories.slice(0, limit);
  }

  /**
   * Iterator-based recall for large result sets
   */
  async *recallIter(
    sessionId: string,
    query?: string,
    options: RecallIterOptions = {}
  ): AsyncGenerator<MemoryEntry> {
    const { chunkSize = 10 } = options;
    let offset = 0;

    while (true) {
      const results = await this.recall(sessionId, query, {
        ...options,
        limit: chunkSize,
      });

      if (results.length === 0) break;

      for (const memory of results) {
        yield memory;
      }

      if (results.length < chunkSize) break;
      offset += chunkSize;
    }
  }

  /**
   * Backfill the Qdrant collection from SQLite embeddings.
   *
   * Streams rows in rowid order (never loads the whole table), skips junk
   * proposition fragments, and upserts in batches into the single shared
   * collection. Idempotent: point ids are memory ids, so re-running only
   * overwrites. Requires vectorBackend='qdrant'.
   */
  async migrateToQdrant(
    options: { batchSize?: number; onProgress?: (done: number, skipped: number) => void } = {}
  ): Promise<{ migrated: number; skipped: number }> {
    if (!this.db) await this.init();
    if (!this.db) throw new Error('Database not initialized');
    if (!this.qdrant) {
      throw new Error("[Engram] migrateToQdrant() requires vectorBackend='qdrant'.");
    }

    const batchSize = options.batchSize ?? 256;
    let lastRowid = 0;
    let migrated = 0;
    let skipped = 0;

    for (;;) {
      const rows: any[] = await this.db.all(
        `SELECT rowid AS rid, id, session_id, role, content, metadata, embedding
           FROM memories
          WHERE rowid > ? AND embedding IS NOT NULL
          ORDER BY rowid
          LIMIT ?`,
        [lastRowid, batchSize]
      );
      if (rows.length === 0) break;
      lastRowid = rows[rows.length - 1].rid;

      const points: Array<{ id: string; vector: number[]; payload: Record<string, unknown> }> = [];
      for (const row of rows) {
        const meta = row.metadata ? JSON.parse(row.metadata) : null;
        if (meta?.type === 'proposition' && isJunkProposition(row.content ?? '')) {
          skipped++;
          continue;
        }
        points.push({
          id: row.id,
          vector: JSON.parse(row.embedding),
          payload: this._qdrantPayload(row.session_id, row.role, meta),
        });
      }
      await this.qdrant.upsert(points);
      migrated += points.length;
      options.onProgress?.(migrated, skipped);
    }

    return { migrated, skipped };
  }

  /**
   * Query graph for a single entity
   */
  async graph(sessionId: string, entity: string): Promise<GraphResult> {
    if (!this.db) await this.init();
    if (!this.db) throw new Error('Database not initialized');

    const normalizedEntity = entity.toLowerCase().trim();

    // Get outgoing relationships
    const outgoing = await this.db.all(
      `SELECT * FROM graph_edges WHERE session_id = ? AND from_entity = ?`,
      [sessionId, normalizedEntity]
    );

    // Get incoming relationships
    const incoming = await this.db.all(
      `SELECT * FROM graph_edges WHERE session_id = ? AND to_entity = ?`,
      [sessionId, normalizedEntity]
    );

    // Build relationships list
    const relationships: GraphResult['relationships'] = [];

    for (const row of outgoing) {
      relationships.push({
        type: 'outgoing',
        relation: row.relation,
        target: row.to_entity,
        confidence: row.confidence,
      });
    }

    for (const row of incoming) {
      relationships.push({
        type: 'incoming',
        relation: row.relation,
        target: row.from_entity,
        confidence: row.confidence,
      });
    }

    // Get related memories
    const memoryIds = [...outgoing, ...incoming]
      .map(r => r.memory_id)
      .filter((id): id is string => !!id);

    let relatedMemories: MemoryEntry[] = [];
    if (memoryIds.length > 0) {
      const placeholders = memoryIds.map(() => '?').join(',');
      const rows = await this.db.all(
        `SELECT * FROM memories WHERE id IN (${placeholders})`,
        memoryIds
      );
      relatedMemories = rows.map(r => this.rowToMemory(r));
    }

    return {
      entity: normalizedEntity,
      relationships,
      relatedMemories,
    };
  }

  /**
   * Find path between two entities (multi-hop)
   */
  async graphPath(
    sessionId: string,
    from: string,
    to: string,
    maxDepth?: number
  ): Promise<GraphPathResult> {
    if (!this.db) await this.init();
    if (!this.db) throw new Error('Database not initialized');

    return findPath(this.db, sessionId, from, to, maxDepth ?? this.config.graphMaxDepth);
  }

  /**
   * Extract graph entities and relationships from content
   */
  private async extractGraph(sessionId: string, memoryId: string, content: string): Promise<void> {
    const entityPattern = /\b[A-Z][a-z]+(?:\s+[A-Z][a-z]+)*\b/g;
    const entities = content.match(entityPattern) || [];

    for (let i = 0; i < entities.length - 1; i++) {
      const from = entities[i]!.toLowerCase().trim();
      const to = entities[i + 1]!.toLowerCase().trim();
      
      if (from !== to) {
        await this.storeEdge(sessionId, from, 'related_to', to, 0.5, memoryId);
      }
    }
  }

  /**
   * Store a graph edge
   */
  async storeEdge(
    sessionId: string,
    from: string,
    relation: string,
    to: string,
    confidence = 1.0,
    memoryId?: string
  ): Promise<void> {
    if (!this.db) await this.init();
    if (!this.db) throw new Error('Database not initialized');

    await this.db.run(
      `INSERT INTO graph_edges (session_id, from_entity, relation, to_entity, confidence, memory_id)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [sessionId, from.toLowerCase().trim(), relation, to.toLowerCase().trim(), confidence, memoryId]
    );
  }

  /**
   * Consolidate working memories into long_term
   */
  async consolidate(
    sessionId: string,
    options: ConsolidateOptions = {}
  ): Promise<ConsolidationResult> {
    if (!this.db) await this.init();
    if (!this.db) throw new Error('Database not initialized');

    const { keep = 20, dryRun = false } = options;

    const rows = await this.db.all(
      `SELECT * FROM memories 
       WHERE session_id = ? AND tier = 'working'
       ORDER BY timestamp DESC`,
      [sessionId]
    );

    const memories = rows.map(r => this.rowToMemory(r));

    if (memories.length <= keep) {
      return { summarized: 0, created: 0, archived: 0 };
    }

    const toConsolidate = memories.slice(keep);
    const consolidatedFrom = toConsolidate.map(m => m.id);

    if (dryRun) {
      return {
        summarized: toConsolidate.length,
        created: 1,
        archived: toConsolidate.length,
        previews: [`Would consolidate ${toConsolidate.length} memories`],
      };
    }

    const summaryContent = toConsolidate
      .map(m => `[${m.role}]: ${m.content}`)
      .join('\n\n');

    const summaryEmbedding = this.config.semanticSearch ? await this.embed(summaryContent) : null;
    const id = crypto.randomUUID();

    await this.db.run(
      `INSERT INTO memories (id, session_id, content, role, timestamp, tier, content_hash, embedding, importance, consolidated_from)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        id,
        sessionId,
        summaryContent,
        'system',
        new Date().toISOString(),
        'long_term',
        generateContentHash(summaryContent),
        summaryEmbedding ? JSON.stringify(summaryEmbedding) : null,
        0.7,
        JSON.stringify(consolidatedFrom),
      ]
    );

    for (const memory of toConsolidate) {
      await this.db.run(
        `UPDATE memories SET tier = 'archived' WHERE id = ?`,
        [memory.id]
      );
    }

    return {
      summarized: toConsolidate.length,
      created: 1,
      archived: toConsolidate.length,
    };
  }

  /**
   * Get session statistics
   */
  async stats(sessionId: string): Promise<SessionStats> {
    if (!this.db) await this.init();
    if (!this.db) throw new Error('Database not initialized');

    const total = await this.db.get(
      `SELECT COUNT(*) as count FROM memories WHERE (? = '*' OR session_id = ?)`,
      [sessionId, sessionId]
    );

    const byRole = await this.db.all(
      `SELECT role, COUNT(*) as count FROM memories WHERE (? = '*' OR session_id = ?) GROUP BY role`,
      [sessionId, sessionId]
    );

    const byTier = await this.db.all(
      `SELECT tier, COUNT(*) as count FROM memories WHERE (? = '*' OR session_id = ?) GROUP BY tier`,
      [sessionId, sessionId]
    );

    const oldest = await this.db.get(
      `SELECT MIN(timestamp) as timestamp FROM memories WHERE (? = '*' OR session_id = ?)`,
      [sessionId, sessionId]
    );

    const newest = await this.db.get(
      `SELECT MAX(timestamp) as timestamp FROM memories WHERE (? = '*' OR session_id = ?)`,
      [sessionId, sessionId]
    );

    const withEmbeddings = await this.db.get(
      `SELECT COUNT(*) as count FROM memories WHERE (? = '*' OR session_id = ?) AND embedding IS NOT NULL`,
      [sessionId, sessionId]
    );

    const avgImportance = await this.db.get(
      `SELECT AVG(importance) as avg FROM memories WHERE (? = '*' OR session_id = ?)`,
      [sessionId, sessionId]
    );

    const graphNodes = await this.db.get(
      `SELECT COUNT(DISTINCT from_entity) as count FROM graph_edges WHERE (? = '*' OR session_id = ?)`,
      [sessionId, sessionId]
    );

    const graphEdges = await this.db.get(
      `SELECT COUNT(*) as count FROM graph_edges WHERE session_id = ?`,
      [sessionId]
    );

    return {
      total: total?.count ?? 0,
      byRole: Object.fromEntries(byRole.map((r: any) => [r.role, r.count])),
      byTier: {
        working: byTier.find((t: any) => t.tier === 'working')?.count ?? 0,
        long_term: byTier.find((t: any) => t.tier === 'long_term')?.count ?? 0,
        archived: byTier.find((t: any) => t.tier === 'archived')?.count ?? 0,
      },
      oldest: oldest?.timestamp ? new Date(oldest.timestamp) : null,
      newest: newest?.timestamp ? new Date(newest.timestamp) : null,
      withEmbeddings: withEmbeddings?.count ?? 0,
      graphNodes: graphNodes?.count ?? 0,
      graphEdges: graphEdges?.count ?? 0,
      avgImportance: avgImportance?.avg ?? 0.5,
    };
  }

  /**
   * Delete memories
   */
  async forget(sessionId: string, options: ForgetOptions = {}): Promise<number> {
    if (!this.db) await this.init();
    if (!this.db) throw new Error('Database not initialized');

    if (options.id) {
      const result = await this.db.run(
        `DELETE FROM memories WHERE session_id = ? AND id = ?`,
        [sessionId, options.id]
      );
      if (this.qdrant && (result.changes ?? 0) > 0) {
        try {
          await this.qdrant.deleteIds([options.id]);
          await this.qdrant.deleteByFilter({ must: [{ key: 'parent_id', match: { value: options.id } }] });
        } catch (err) {
          console.error('[Engram] Qdrant delete failed (stale vectors are ignored by recall):', err);
        }
      }
      return result.changes ?? 0;
    }

    if (options.before) {
      const tiers = options.includeLongTerm 
        ? ['working', 'long_term', 'archived'] 
        : ['working', 'archived'];
      const placeholders = tiers.map(() => '?').join(',');
      
      const result = await this.db.run(
        `DELETE FROM memories 
         WHERE session_id = ? AND timestamp < ? AND tier IN (${placeholders})`,
        [sessionId, options.before.toISOString(), ...tiers]
      );
      return result.changes ?? 0;
    }

    return 0;
  }

  // ===== User Memory Methods =====

  /**
   * Store user-scoped memory (cross-session)
   */
  async rememberUser(
    userId: string,
    content: string,
    role: MemoryRole = 'user',
    metadata?: Record<string, unknown>
  ): Promise<UserMemoryEntry> {
    if (!this.db) await this.init();
    if (!this.db) throw new Error('Database not initialized');

    const trimmed = content.slice(0, this.config.maxContextLength);
    const contentHash = generateContentHash(trimmed);
    const id = crypto.randomUUID();
    const timestamp = new Date();

    let embedding: number[] | null = null;
    if (this.config.semanticSearch) {
      embedding = await this.embed(trimmed);
    }

    let importance = 0.5;
    if (this.config.enableImportanceScoring) {
      importance = await this.calculateImportance(trimmed);
    }

    const entry: UserMemoryEntry = {
      id,
      userId,
      content: trimmed,
      role,
      timestamp,
      tier: 'working',
      contentHash,
      embedding: embedding ?? undefined,
      importance,
      metadata,
    };

    await this.db.run(
      `INSERT INTO user_memories (id, user_id, content, role, timestamp, tier, content_hash, embedding, importance, metadata)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        entry.id,
        entry.userId,
        entry.content,
        entry.role,
        entry.timestamp.toISOString(),
        entry.tier,
        entry.contentHash,
        embedding ? JSON.stringify(embedding) : null,
        entry.importance,
        metadata ? JSON.stringify(metadata) : null,
      ]
    );

    return entry;
  }

  /**
   * Recall user-scoped memories
   */
  async recallUser(
    userId: string,
    query?: string,
    options: RecallOptions = {}
  ): Promise<UserMemoryEntry[]> {
    if (!this.db) await this.init();
    if (!this.db) throw new Error('Database not initialized');

    const {
      limit = 10,
      before,
      after,
      role,
      tiers = ['working', 'long_term'],
      threshold = 0.7,
    } = options;

    let memories: UserMemoryEntry[] = [];

    if (query && query.trim() && this.config.semanticSearch) {
      const queryEmbedding = await this.embed(query);
      if (queryEmbedding) {
        const placeholders = tiers.map(() => '?').join(',');
        const rows = await this.db.all(
          `SELECT * FROM user_memories 
           WHERE user_id = ? AND tier IN (${placeholders}) AND embedding IS NOT NULL`,
          [userId, ...tiers]
        );

        const scored = rows.map(row => {
          const memory = this.rowToUserMemory(row);
          const embedding = JSON.parse(row.embedding);
          const similarity = cosineSimilarity(queryEmbedding, embedding);
          return { memory, similarity };
        })
        .filter(({ similarity }) => similarity >= threshold)
        .sort((a, b) => b.similarity - a.similarity);

        memories = scored.map(s => s.memory);
      }
    } else {
      const placeholders = tiers.map(() => '?').join(',');
      let sql = `SELECT * FROM user_memories WHERE user_id = ? AND tier IN (${placeholders})`;
      const params: any[] = [userId, ...tiers];

      if (before) {
        sql += ` AND timestamp < ?`;
        params.push(before.toISOString());
      }
      if (after) {
        sql += ` AND timestamp > ?`;
        params.push(after.toISOString());
      }
      if (role) {
        sql += ` AND role = ?`;
        params.push(role);
      }

      sql += ` ORDER BY timestamp DESC LIMIT ?`;
      params.push(limit);

      const rows = await this.db.all(sql, params);
      memories = rows.map(r => this.rowToUserMemory(r));
    }

    return memories.slice(0, limit);
  }

  /**
   * Get user memory statistics
   */
  async recallUserStats(userId: string): Promise<UserStats> {
    if (!this.db) await this.init();
    if (!this.db) throw new Error('Database not initialized');

    const total = await this.db.get(
      `SELECT COUNT(*) as count FROM user_memories WHERE user_id = ?`,
      [userId]
    );

    const byRole = await this.db.all(
      `SELECT role, COUNT(*) as count FROM user_memories WHERE user_id = ? GROUP BY role`,
      [userId]
    );

    const byTier = await this.db.all(
      `SELECT tier, COUNT(*) as count FROM user_memories WHERE user_id = ? GROUP BY tier`,
      [userId]
    );

    const oldest = await this.db.get(
      `SELECT MIN(timestamp) as timestamp FROM user_memories WHERE user_id = ?`,
      [userId]
    );

    const newest = await this.db.get(
      `SELECT MAX(timestamp) as timestamp FROM user_memories WHERE user_id = ?`,
      [userId]
    );

    const withEmbeddings = await this.db.get(
      `SELECT COUNT(*) as count FROM user_memories WHERE user_id = ? AND embedding IS NOT NULL`,
      [userId]
    );

    const avgImportance = await this.db.get(
      `SELECT AVG(importance) as avg FROM user_memories WHERE user_id = ?`,
      [userId]
    );

    return {
      total: total?.count ?? 0,
      byRole: Object.fromEntries(byRole.map((r: any) => [r.role, r.count])),
      byTier: {
        working: byTier.find((t: any) => t.tier === 'working')?.count ?? 0,
        long_term: byTier.find((t: any) => t.tier === 'long_term')?.count ?? 0,
        archived: byTier.find((t: any) => t.tier === 'archived')?.count ?? 0,
      },
      oldest: oldest?.timestamp ? new Date(oldest.timestamp) : null,
      newest: newest?.timestamp ? new Date(newest.timestamp) : null,
      withEmbeddings: withEmbeddings?.count ?? 0,
      avgImportance: avgImportance?.avg ?? 0.5,
    };
  }

  /**
   * Delete user memories
   */
  async forgetUser(userId: string, options: ForgetOptions = {}): Promise<number> {
    if (!this.db) await this.init();
    if (!this.db) throw new Error('Database not initialized');

    if (options.id) {
      const result = await this.db.run(
        `DELETE FROM user_memories WHERE user_id = ? AND id = ?`,
        [userId, options.id]
      );
      return result.changes ?? 0;
    }

    if (options.before) {
      const tiers = options.includeLongTerm 
        ? ['working', 'long_term', 'archived'] 
        : ['working', 'archived'];
      const placeholders = tiers.map(() => '?').join(',');
      
      const result = await this.db.run(
        `DELETE FROM user_memories 
         WHERE user_id = ? AND timestamp < ? AND tier IN (${placeholders})`,
        [userId, options.before.toISOString(), ...tiers]
      );
      return result.changes ?? 0;
    }

    return 0;
  }

  // ===== v0.8: Epistemic Methods =====

  /**
   * Get epistemic metadata for a single memory
   */
  async getEpistemic(sessionId: string, memoryId: string): Promise<EpistemicMetadata | null> {
    if (!this.db) await this.init();
    if (!this.db) throw new Error('Database not initialized');

    const row = await this.db.get(`SELECT * FROM memories WHERE id = ? AND session_id = ?`, [memoryId, sessionId]);
    if (!row) return null;

    const memory = this.rowToMemory(row);

    const allRows = await this.db.all(
      `SELECT * FROM memories WHERE session_id = ?`,
      [sessionId]
    );
    const allMemories = allRows.map((r: any) => this.rowToMemory(r));

    const verifiedRows = await this.db.all(`SELECT memory_id FROM epistemic_verified`);
    const verifiedIds = new Set<string>(verifiedRows.map((r: any) => r.memory_id as string));

    const memoryEvents = await listEpistemicEventsByMemory(this.db, memory.id);
    const eventsByMemory = new Map([[memory.id, memoryEvents]]);

    return scoreEpistemic(memory, allMemories, verifiedIds, eventsByMemory);
  }

  /**
   * Recall memories with epistemic metadata attached
   */
  async recallWithEpistemic(
    sessionId: string,
    query?: string,
    options: RecallOptions = {}
  ): Promise<Array<MemoryEntry & { epistemic: EpistemicMetadata }>> {
    if (!this.db) await this.init();
    if (!this.db) throw new Error('Database not initialized');

    const memories = await this.recall(sessionId, query, options);

    const allRows = await this.db.all(`SELECT * FROM memories WHERE session_id = ?`, [sessionId]);
    const allMemories = allRows.map((r: any) => this.rowToMemory(r));

    const verifiedRows = await this.db.all(`SELECT memory_id FROM epistemic_verified`);
    const verifiedIds = new Set<string>(verifiedRows.map((r: any) => r.memory_id as string));

    const recalledIds = memories.map(m => m.id);
    const recalledEvents = await listEpistemicEventsByMemoryIds(this.db, recalledIds);
    const eventsByMemory = groupEventsByMemoryId(recalledEvents);

    return memories.map(m => ({
      ...m,
      epistemic: scoreEpistemic(m, allMemories, verifiedIds, eventsByMemory),
    }));
  }

  /**
   * Mark a memory as user-verified (boosts confidence)
   */
  async verify(sessionId: string, memoryId: string): Promise<void> {
    if (!this.db) await this.init();
    if (!this.db) throw new Error('Database not initialized');

    const now = new Date().toISOString();
    await this.db.run(
      `INSERT INTO epistemic_verified (memory_id, verified_at)
       VALUES (?, ?)
       ON CONFLICT(memory_id) DO UPDATE SET verified_at = excluded.verified_at`,
      [memoryId, now]
    );
  }

  /**
   * Append a 'reinforce' epistemic event for a memory. Boost defaults to
   * the module's DEFAULT_REINFORCE_BOOST. Pure append-only; never mutates
   * the memories row.
   */
  async reinforce(memoryId: string, boost?: number): Promise<EpistemicEvent> {
    if (!this.db) await this.init();
    if (!this.db) throw new Error('Database not initialized');
    return appendEpistemicEvent(this.db, {
      memoryId,
      type: 'reinforce',
      value: boost ?? DEFAULT_REINFORCE_BOOST,
      source: 'user',
    });
  }

  /**
   * Append an 'invalidate' epistemic event. Forces label PROVISIONAL and
   * heavily reduces projected confidence. Append-only; never mutates the
   * memories row.
   */
  async invalidate(memoryId: string): Promise<EpistemicEvent> {
    if (!this.db) await this.init();
    if (!this.db) throw new Error('Database not initialized');
    return appendEpistemicEvent(this.db, {
      memoryId,
      type: 'invalidate',
      source: 'user',
    });
  }

  /**
   * Return the chronological epistemic event log for a single memory.
   */
  async epistemicHistory(memoryId: string): Promise<EpistemicEvent[]> {
    if (!this.db) await this.init();
    if (!this.db) throw new Error('Database not initialized');
    return listEpistemicEventsByMemory(this.db, memoryId);
  }

  // ===== v0.8: Skill Registry Methods =====

  /** SkillRegistry accessor — use `engram.skills.search(...)` etc. */
  get skills(): SkillRegistry {
    if (!this._skills) throw new Error('Engram not initialized — call init() first');
    return this._skills;
  }

  /** CollisionEngine accessor — use `engram.collision.getInsights(...)`, `.getWeights()`. */
  get collision(): CollisionEngine {
    if (!this._collision) throw new Error('Engram not initialized — call init() first');
    return this._collision;
  }

  /** DigestRegistry accessor — use `engram.wiki.create(...)`, `.search(...)`, etc. */
  get wiki(): DigestRegistry {
    if (!this._wiki) throw new Error('Engram not initialized — call init() first');
    return this._wiki;
  }

  // ===== v0.8: Collision — composed helpers (use `engram.collision.*` for direct access) =====

  /**
   * Run the collision engine over the session's 50 most recent memories.
   * Composes a memory fetch + collision.run(); for custom memory sets,
   * call `engram.collision.run(sessionId, memories, options)` directly.
   */
  async collide(sessionId: string, options: CollisionOptions = {}): Promise<Insight[]> {
    if (!this.db) await this.init();
    if (!this.db) throw new Error('Database not initialized');
    const rows = await this.db.all(
      `SELECT * FROM memories WHERE session_id = ? ORDER BY timestamp DESC LIMIT 50`,
      [sessionId]
    );
    const memories = rows.map((r: any) => this.rowToMemory(r));
    return this.collision.run(sessionId, memories, options);
  }

  /**
   * Rate an insight (1-5); persists the rating and updates strategy weights.
   */
  async rateInsight(insightId: string, rating: number): Promise<void> {
    if (!this.db) await this.init();
    if (!this.db) throw new Error('Database not initialized');
    const row = await this.db.get(`SELECT strategy FROM insights WHERE id = ?`, [insightId]);
    if (!row) throw new Error(`Insight not found: ${insightId}`);
    await this.db.run(`UPDATE insights SET user_rating = ? WHERE id = ?`, [rating, insightId]);
    this.collision.updateWeight(row.strategy, rating);
  }

  /**
   * Run heuristic lint checks on the wiki layer
   */
  async lint(options?: { bootstrap?: boolean }): Promise<LintResult> {
    if (!this.db) await this.init();
    if (!this.db) throw new Error('Database not initialized');
    return runLint(this.db, options);
  }

  /**
   * Build and return the index.md string from the current DB state
   */
  async buildIndex(): Promise<string> {
    if (!this.db) await this.init();
    if (!this.db) throw new Error('Database not initialized');
    return buildIndex(this.db);
  }

  /**
   * Append a structured log entry to the digest_log table
   */
  async appendLog(
    eventType: string,
    summary: string,
    metadata: Record<string, unknown> = {}
  ): Promise<void> {
    if (!this.db) await this.init();
    if (!this.db) throw new Error('Database not initialized');
    return appendLog(this.db, { eventType, summary, metadata });
  }

  /**
   * Query recent log entries, optionally filtered by event type
   */
  async queryLog(options?: { type?: string; limit?: number }): Promise<LogEntry[]> {
    if (!this.db) await this.init();
    if (!this.db) throw new Error('Database not initialized');
    return queryLog(this.db, options);
  }

  /**
   * Close database connection
   */
  async close(): Promise<void> {
    if (this.db) {
      await this.db.close();
      this.db = null;
      this.initialized = false;
    }
  }
}
