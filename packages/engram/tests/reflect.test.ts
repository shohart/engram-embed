/**
 * Reflect orchestration tests.
 *
 * Exercises reflect() against a stub ReflectableEngine — no real DB needed
 * for the orchestration layer. The underlying recall() is the unit under
 * test elsewhere; here we only verify multi-strategy fusion and shape.
 *
 * Intentionally has no dependency on the legacy compiler/MemoryClaim types
 * (those do not exist in the v2.0 monorepo).
 */

import { describe, it, expect } from 'vitest';
import {
  reflect,
  type ReflectableEngine,
  type ReflectResult,
} from '../src/reflect/index.js';
import type { MemoryEntry, RecallOptions } from '../src/types.js';

function entry(id: string, content: string): MemoryEntry {
  return {
    id,
    sessionId: 's1',
    content,
    role: 'user',
    timestamp: new Date('2026-05-01T00:00:00Z'),
    tier: 'working',
    contentHash: `hash-${id}`,
  };
}

interface CallLog {
  sessionId: string;
  query?: string;
  options?: RecallOptions;
}

function makeEngine(
  responses: { hybrid?: MemoryEntry[]; recency?: MemoryEntry[] },
): ReflectableEngine & { calls: CallLog[] } {
  const calls: CallLog[] = [];
  return {
    calls,
    async recall(sessionId, query, options) {
      calls.push({
        sessionId,
        ...(query !== undefined ? { query } : {}),
        ...(options !== undefined ? { options } : {}),
      });
      if (query && query.trim()) return responses.hybrid ?? [];
      return responses.recency ?? [];
    },
  };
}

describe('reflect()', () => {
  it('is exported and callable', () => {
    expect(typeof reflect).toBe('function');
  });

  it('returns a ReflectResult with evidence + strategiesUsed + query', async () => {
    const engine = makeEngine({
      hybrid: [entry('a', 'alpha'), entry('b', 'beta')],
      recency: [entry('c', 'gamma')],
    });
    const result = await reflect(engine, 's1', 'anything');
    expect(result.query).toBe('anything');
    expect(result.evidence.length).toBeGreaterThan(0);
    expect(result.strategiesUsed.sort()).toEqual(['hybrid', 'recency']);
    for (const ev of result.evidence) {
      expect(ev).toHaveProperty('memory');
      expect(ev).toHaveProperty('ranks');
      expect(ev).toHaveProperty('rrfScore');
      expect(ev.rrfScore).toBeGreaterThan(0);
    }
  });

  it('merges multiple strategies without duplicates', async () => {
    const shared = entry('shared', 'in both lists');
    const hybridOnly = entry('h', 'hybrid only');
    const recencyOnly = entry('r', 'recency only');

    const engine = makeEngine({
      hybrid: [shared, hybridOnly],
      recency: [shared, recencyOnly],
    });

    const result = await reflect(engine, 's1', 'q');
    const ids = result.evidence.map((e) => e.memory.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toContain('shared');
    expect(ids).toContain('h');
    expect(ids).toContain('r');

    const sharedEv = result.evidence.find((e) => e.memory.id === 'shared')!;
    expect(sharedEv.ranks.hybrid).toBeDefined();
    expect(sharedEv.ranks.recency).toBeDefined();
  });

  it('sorts evidence by rrfScore descending; cross-list match outranks single-list', async () => {
    const inBoth = entry('shared', 'topical AND recent');
    const hybridOnly = entry('h', 'topical only');
    const recencyOnly = entry('r', 'recent only');

    const engine = makeEngine({
      hybrid: [hybridOnly, inBoth],
      recency: [recencyOnly, inBoth],
    });

    const result = await reflect(engine, 's1', 'q');
    expect(result.evidence[0]!.memory.id).toBe('shared');
    expect(result.evidence[0]!.rrfScore).toBeGreaterThan(
      result.evidence[1]!.rrfScore,
    );
  });

  it('handles empty result sets', async () => {
    const engine = makeEngine({ hybrid: [], recency: [] });
    const result = await reflect(engine, 's1', 'nothing-here');
    expect(result.evidence).toEqual([]);
    expect(result.strategiesUsed).toEqual([]);
    expect(result.query).toBe('nothing-here');
  });

  it('respects the limit option', async () => {
    const memories = Array.from({ length: 20 }, (_, i) =>
      entry(`m${i}`, `content ${i}`),
    );
    const engine = makeEngine({ hybrid: memories, recency: memories });
    const result = await reflect(engine, 's1', 'q', { limit: 3 });
    expect(result.evidence.length).toBe(3);
  });

  it('skips the hybrid strategy when query is empty', async () => {
    const engine = makeEngine({
      hybrid: [entry('h', 'hybrid')],
      recency: [entry('r', 'recency')],
    });
    const result = await reflect(engine, 's1', '   ');
    expect(result.strategiesUsed).toEqual(['recency']);
    const ids = result.evidence.map((e) => e.memory.id);
    expect(ids).not.toContain('h');
    expect(ids).toContain('r');
  });

  it('honors the strategies option', async () => {
    const engine = makeEngine({
      hybrid: [entry('h', 'hybrid')],
      recency: [entry('r', 'recency')],
    });
    const result = await reflect(engine, 's1', 'q', { strategies: ['hybrid'] });
    expect(result.strategiesUsed).toEqual(['hybrid']);
    expect(result.evidence.map((e) => e.memory.id)).toEqual(['h']);
  });

  it('reads-only — does not mutate engine state via writes', async () => {
    const engine = makeEngine({
      hybrid: [entry('a', 'one')],
      recency: [entry('a', 'one')],
    });
    await reflect(engine, 's1', 'q');
    for (const call of engine.calls) {
      expect(call.sessionId).toBe('s1');
    }
    expect(engine.calls.every((c) => 'sessionId' in c)).toBe(true);
  });

  it('forwards recallOptions but overrides limit', async () => {
    const engine = makeEngine({
      hybrid: [entry('a', 'one')],
      recency: [entry('b', 'two')],
    });
    await reflect(engine, 's1', 'q', {
      limit: 5,
      recallOptions: { tiers: ['working'], threshold: 0.5 },
    });
    for (const call of engine.calls) {
      expect(call.options?.tiers).toEqual(['working']);
      expect(call.options?.threshold).toBe(0.5);
      expect(call.options?.limit).toBeGreaterThanOrEqual(5);
    }
  });
});

describe('reflect() shape contracts', () => {
  it('does not require any compiler/MemoryClaim type', () => {
    const sample: ReflectResult = {
      query: 'x',
      evidence: [],
      strategiesUsed: [],
    };
    expect(sample).toBeTruthy();
  });
});
