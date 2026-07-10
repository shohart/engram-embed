/**
 * Reflect — orchestration over retrieval evidence.
 *
 * Runs multiple retrieval strategies and fuses their ranked lists with
 * Reciprocal Rank Fusion. Returns structured evidence, including which
 * strategies surfaced each memory and at what rank. Does not synthesize
 * answers; reflection is *evidence assembly*, not generation.
 */

import type { MemoryEntry, RecallOptions } from '../types.js';

export type ReflectStrategy = 'hybrid' | 'recency';

export interface ReflectEvidence {
  memory: MemoryEntry;
  /** 1-indexed rank within each strategy that surfaced this memory. */
  ranks: Partial<Record<ReflectStrategy, number>>;
  /** Reciprocal Rank Fusion score (higher = stronger fused signal). */
  rrfScore: number;
}

export interface ReflectResult {
  query: string;
  evidence: ReflectEvidence[];
  /** Strategies that returned at least one memory. */
  strategiesUsed: ReflectStrategy[];
}

export interface ReflectOptions {
  /** Maximum evidence items in the merged result. Default: 10. */
  limit?: number;
  /** Strategies to run. Default: ['hybrid', 'recency']. */
  strategies?: ReflectStrategy[];
  /** Reciprocal-rank-fusion constant. Default: 60 (the RRF paper value). */
  rrfK?: number;
  /** Forwarded to each underlying recall() call (limit is overridden). */
  recallOptions?: Omit<RecallOptions, 'limit'>;
}

/**
 * Minimal structural interface so reflect() can sit alongside the Engram
 * class without a circular import. Any object with a compatible `recall`
 * method satisfies it.
 */
export interface ReflectableEngine {
  recall(
    sessionId: string,
    query?: string,
    options?: RecallOptions,
  ): Promise<MemoryEntry[]>;
}

const DEFAULT_LIMIT = 10;
const DEFAULT_RRF_K = 60;
const DEFAULT_STRATEGIES: ReflectStrategy[] = ['hybrid', 'recency'];

export async function reflect(
  engine: ReflectableEngine,
  sessionId: string,
  query: string,
  options: ReflectOptions = {},
): Promise<ReflectResult> {
  const limit = options.limit ?? DEFAULT_LIMIT;
  const k = options.rrfK ?? DEFAULT_RRF_K;
  const strategies = options.strategies ?? DEFAULT_STRATEGIES;
  const recallOptions = options.recallOptions ?? {};
  const oversample = Math.max(limit * 2, limit + 5);

  const lists = new Map<ReflectStrategy, MemoryEntry[]>();

  for (const strategy of strategies) {
    if (strategy === 'hybrid') {
      if (!query.trim()) continue;
      lists.set(
        'hybrid',
        await engine.recall(sessionId, query, { ...recallOptions, limit: oversample }),
      );
    } else if (strategy === 'recency') {
      lists.set(
        'recency',
        await engine.recall(sessionId, undefined, { ...recallOptions, limit: oversample }),
      );
    }
  }

  const fused = new Map<string, ReflectEvidence>();
  for (const [strategy, memories] of lists) {
    memories.forEach((memory, idx) => {
      const rank = idx + 1;
      const contribution = 1 / (k + rank);
      const existing = fused.get(memory.id);
      if (existing) {
        existing.ranks[strategy] = rank;
        existing.rrfScore += contribution;
      } else {
        fused.set(memory.id, {
          memory,
          ranks: { [strategy]: rank },
          rrfScore: contribution,
        });
      }
    });
  }

  const evidence = [...fused.values()]
    .sort((a, b) => b.rrfScore - a.rrfScore)
    .slice(0, limit);

  const strategiesUsed = [...lists.entries()]
    .filter(([, memories]) => memories.length > 0)
    .map(([strategy]) => strategy);

  return { query, evidence, strategiesUsed };
}
