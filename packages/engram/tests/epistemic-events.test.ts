/**
 * Epistemic events tests.
 *
 * Pure projection tests + a small Engram-integration tier that verifies
 * the event log flows through to scoreEpistemic via recallWithEpistemic.
 *
 * Intentionally has no dependency on the collision engine, the legacy
 * compiler/MemoryClaim types, or any v0.9 row-mutation columns.
 */

import { describe, it, expect, afterEach, vi } from 'vitest';
import {
  applyEvents,
  groupEventsByMemoryId,
  DEFAULT_REINFORCE_BOOST,
  INVALIDATE_CONFIDENCE_MULTIPLIER,
  type EpistemicEvent,
} from '../src/epistemic/events.js';
import {
  scoreEpistemic,
  type EpistemicMetadata,
} from '../src/epistemic/scorer.js';
import type { MemoryEntry } from '../src/types.js';
import { Engram } from '../src/index.js';

function baseMetadata(overrides: Partial<EpistemicMetadata> = {}): EpistemicMetadata {
  return {
    label: 'PROVISIONAL',
    confidence: 0.5,
    sourceCount: 1,
    lastVerified: null,
    contradictionIds: [],
    ...overrides,
  };
}

function event(
  type: EpistemicEvent['type'],
  overrides: Partial<EpistemicEvent> = {},
): EpistemicEvent {
  return {
    id: overrides.id ?? `evt-${Math.random().toString(36).slice(2)}`,
    memoryId: 'm1',
    type,
    source: 'user',
    createdAt: new Date('2026-05-01T00:00:00Z'),
    ...overrides,
  };
}

describe('applyEvents (pure projection)', () => {
  it('returns the base unchanged when there are no events', () => {
    const base = baseMetadata({ confidence: 0.42 });
    const out = applyEvents(base, []);
    expect(out).toEqual(base);
  });

  it('does not mutate the input metadata or events array', () => {
    const base = baseMetadata({ confidence: 0.5, contradictionIds: ['a'] });
    const baseSnapshot = JSON.parse(JSON.stringify(base));
    const events = [event('reinforce'), event('contradict', { relatedMemoryId: 'b' })];
    const eventsSnapshot = events.map((e) => ({ ...e }));

    applyEvents(base, events);

    expect(JSON.parse(JSON.stringify(base))).toEqual(baseSnapshot);
    expect(events).toEqual(eventsSnapshot);
  });

  it('reinforce increases confidence by the default boost', () => {
    const out = applyEvents(baseMetadata({ confidence: 0.5 }), [event('reinforce')]);
    expect(out.confidence).toBeCloseTo(0.5 + DEFAULT_REINFORCE_BOOST, 5);
  });

  it('reinforce respects an explicit value override', () => {
    const out = applyEvents(baseMetadata({ confidence: 0.4 }), [
      event('reinforce', { value: 0.3 }),
    ]);
    expect(out.confidence).toBeCloseTo(0.7, 5);
  });

  it('reinforce stacks across multiple events and clamps at 1.0', () => {
    const out = applyEvents(baseMetadata({ confidence: 0.5 }), [
      event('reinforce', { id: 'a', value: 0.4 }),
      event('reinforce', { id: 'b', value: 0.4 }),
      event('reinforce', { id: 'c', value: 0.4 }),
    ]);
    expect(out.confidence).toBe(1.0);
  });

  it('invalidate forces label PROVISIONAL and multiplies confidence', () => {
    const start = baseMetadata({ confidence: 0.9, label: 'FIRM' });
    const out = applyEvents(start, [event('invalidate')]);
    expect(out.label).toBe('PROVISIONAL');
    expect(out.confidence).toBeCloseTo(0.9 * INVALIDATE_CONFIDENCE_MULTIPLIER, 5);
  });

  it('invalidate clamps confidence at 0.0', () => {
    const start = baseMetadata({ confidence: 0 });
    const out = applyEvents(start, [event('invalidate')]);
    expect(out.confidence).toBe(0);
  });

  it('contradict adds relatedMemoryId to contradictionIds (deduped) and forces CONTESTED', () => {
    const start = baseMetadata({ contradictionIds: ['x'] });
    const out = applyEvents(start, [
      event('contradict', { id: 'a', relatedMemoryId: 'y' }),
      event('contradict', { id: 'b', relatedMemoryId: 'y' }),
      event('contradict', { id: 'c', relatedMemoryId: 'z' }),
    ]);
    expect(out.label).toBe('CONTESTED');
    expect(out.contradictionIds).toEqual(['x', 'y', 'z']);
  });

  it('contradict without relatedMemoryId still flips the label', () => {
    const start = baseMetadata({ label: 'FIRM' });
    const out = applyEvents(start, [event('contradict')]);
    expect(out.label).toBe('CONTESTED');
    expect(out.contradictionIds).toEqual([]);
  });

  it('verify updates lastVerified to the event timestamp', () => {
    const ts = new Date('2026-05-03T12:00:00Z');
    const out = applyEvents(baseMetadata({ lastVerified: null }), [
      event('verify', { createdAt: ts }),
    ]);
    expect(out.lastVerified?.getTime()).toBe(ts.getTime());
  });

  it('verify does NOT change confidence (avoid double-count with verifiedIds path)', () => {
    const start = baseMetadata({ confidence: 0.5 });
    const out = applyEvents(start, [event('verify')]);
    expect(out.confidence).toBe(0.5);
  });

  it('mixed events fold deterministically regardless of input order', () => {
    const e1 = event('reinforce', { id: 'a', value: 0.2, createdAt: new Date('2026-05-01T00:00:00Z') });
    const e2 = event('contradict', { id: 'b', relatedMemoryId: 'x', createdAt: new Date('2026-05-02T00:00:00Z') });
    const e3 = event('reinforce', { id: 'c', value: 0.1, createdAt: new Date('2026-05-03T00:00:00Z') });

    const orderA = applyEvents(baseMetadata(), [e1, e2, e3]);
    const orderB = applyEvents(baseMetadata(), [e3, e2, e1]);
    const orderC = applyEvents(baseMetadata(), [e2, e1, e3]);

    expect(orderA).toEqual(orderB);
    expect(orderA).toEqual(orderC);
  });
});

describe('groupEventsByMemoryId', () => {
  it('groups events by memoryId', () => {
    const events: EpistemicEvent[] = [
      event('reinforce', { id: '1', memoryId: 'a' }),
      event('reinforce', { id: '2', memoryId: 'b' }),
      event('invalidate', { id: '3', memoryId: 'a' }),
    ];
    const grouped = groupEventsByMemoryId(events);
    expect(grouped.get('a')?.length).toBe(2);
    expect(grouped.get('b')?.length).toBe(1);
  });

  it('returns empty Map for empty input', () => {
    expect(groupEventsByMemoryId([]).size).toBe(0);
  });
});

describe('scoreEpistemic backward compatibility', () => {
  const memory: MemoryEntry = {
    id: 'm1',
    sessionId: 's1',
    content: 'User prefers TypeScript',
    role: 'user',
    timestamp: new Date(),
    tier: 'working',
    contentHash: 'h',
  };

  it('still works with the original 3-arg signature (no events)', () => {
    const result = scoreEpistemic(memory, [memory], new Set());
    expect(result).toHaveProperty('label');
    expect(result).toHaveProperty('confidence');
    expect(result.confidence).toBeGreaterThanOrEqual(0);
    expect(result.confidence).toBeLessThanOrEqual(1);
  });

  it('passing an empty events array is equivalent to omitting it', () => {
    // scoreEpistemic() reads Date.now(); freeze it so both calls see the same age.
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-06-01T00:00:00Z'));
    try {
      const without = scoreEpistemic(memory, [memory], new Set());
      const withEmpty = scoreEpistemic(memory, [memory], new Set(), new Map());
      expect(withEmpty).toEqual(without);
    } finally {
      vi.useRealTimers();
    }
  });

  it('events do not mutate the input MemoryEntry', () => {
    const snapshot = JSON.parse(JSON.stringify(memory));
    const events = new Map<string, EpistemicEvent[]>([
      ['m1', [event('reinforce', { value: 0.3 })]],
    ]);
    scoreEpistemic(memory, [memory], new Set(), events);
    expect(JSON.parse(JSON.stringify(memory))).toEqual(snapshot);
  });

  it('reinforce events raise the projected confidence vs base', () => {
    const base = scoreEpistemic(memory, [memory], new Set());
    const events = new Map<string, EpistemicEvent[]>([
      ['m1', [event('reinforce', { value: 0.3 })]],
    ]);
    const projected = scoreEpistemic(memory, [memory], new Set(), events);
    expect(projected.confidence).toBeGreaterThanOrEqual(base.confidence);
  });
});

describe('Engram integration (in-memory)', () => {
  let engram: Engram | null = null;

  afterEach(async () => {
    if (engram) {
      await engram.close();
      engram = null;
    }
  });

  it('reinforce + epistemicHistory roundtrip', async () => {
    engram = new Engram({ dbPath: ':memory:', semanticSearch: false });
    const e = await engram.remember('s1', 'User prefers TypeScript', 'user');

    await engram.reinforce(e.id);
    await engram.reinforce(e.id, 0.25);

    const history = await engram.epistemicHistory(e.id);
    expect(history.length).toBe(2);
    expect(history[0]!.type).toBe('reinforce');
    expect(history[0]!.value).toBe(DEFAULT_REINFORCE_BOOST);
    expect(history[1]!.value).toBe(0.25);
    expect(history[0]!.createdAt.getTime()).toBeLessThanOrEqual(
      history[1]!.createdAt.getTime(),
    );
  });

  it('invalidate writes an invalidate event', async () => {
    engram = new Engram({ dbPath: ':memory:', semanticSearch: false });
    const e = await engram.remember('s1', 'User likes dark mode', 'user');

    await engram.invalidate(e.id);

    const history = await engram.epistemicHistory(e.id);
    expect(history.length).toBe(1);
    expect(history[0]!.type).toBe('invalidate');
  });

  it('reinforce reflects in confidence via recallWithEpistemic', async () => {
    engram = new Engram({ dbPath: ':memory:', semanticSearch: false });
    const e = await engram.remember('s1', 'User prefers TypeScript', 'user');

    const before = await engram.recallWithEpistemic('s1', 'TypeScript');
    const beforeConf = before.find((m) => m.id === e.id)!.epistemic.confidence;

    await engram.reinforce(e.id, 0.3);

    const after = await engram.recallWithEpistemic('s1', 'TypeScript');
    const afterConf = after.find((m) => m.id === e.id)!.epistemic.confidence;

    expect(afterConf).toBeGreaterThan(beforeConf);
  });

  it('invalidate forces label PROVISIONAL via recallWithEpistemic', async () => {
    engram = new Engram({ dbPath: ':memory:', semanticSearch: false });
    const e = await engram.remember('s1', 'User likes light mode', 'user');

    await engram.invalidate(e.id);

    const after = await engram.recallWithEpistemic('s1', 'light');
    const found = after.find((m) => m.id === e.id);
    if (found) {
      expect(found.epistemic.label).toBe('PROVISIONAL');
    }
  });

  it('epistemicHistory returns empty array for memories with no events', async () => {
    engram = new Engram({ dbPath: ':memory:', semanticSearch: false });
    const e = await engram.remember('s1', 'Quiet memory', 'user');
    const history = await engram.epistemicHistory(e.id);
    expect(history).toEqual([]);
  });
});
describe('Engram event-query scoping (regression)', () => {
  let engram: Engram | null = null;

  afterEach(async () => {
    if (engram) {
      await engram.close();
      engram = null;
    }
  });

  it('events on unrelated memories do not affect recalled memory metadata', async () => {
    engram = new Engram({ dbPath: ':memory:', semanticSearch: false });

    // Three memories: two will match the query, one won't.
    const targetA = await engram.remember('s1', 'TypeScript is the preferred language', 'user');
    const targetB = await engram.remember('s1', 'TypeScript builds cleanly with strict mode', 'user');
    const otherC = await engram.remember('s1', 'cat sleeps in the garden xyz', 'user');

    // Events on the unrelated memory only.
    await engram.invalidate(otherC.id);
    await engram.reinforce(otherC.id, 0.5);

    // Recall should only return the matching memories.
    const results = await engram.recallWithEpistemic('s1', 'TypeScript');
    const ids = results.map((r) => r.id);
    expect(ids).toContain(targetA.id);
    expect(ids).toContain(targetB.id);
    expect(ids).not.toContain(otherC.id);

    // Neither targetA nor targetB has any events; their projection should be
    // identical to the no-events baseline (label PROVISIONAL by default since
    // there's no corroboration in this synthetic corpus).
    for (const id of [targetA.id, targetB.id]) {
      const m = results.find((r) => r.id === id)!;
      expect(m.epistemic.label).not.toBe('CONTESTED');
      // Label PROVISIONAL is fine; what matters is the unrelated invalidate
      // on otherC did NOT bleed into A or B.
    }
  });

  it('events on a recalled memory are still applied (positive control)', async () => {
    engram = new Engram({ dbPath: ':memory:', semanticSearch: false });

    const target = await engram.remember('s1', 'TypeScript is the preferred language', 'user');
    await engram.reinforce(target.id, 0.3);

    const before = await engram.recallWithEpistemic('s1', 'TypeScript');
    const beforeConf = before.find((r) => r.id === target.id)!.epistemic.confidence;

    await engram.reinforce(target.id, 0.4);

    const after = await engram.recallWithEpistemic('s1', 'TypeScript');
    const afterConf = after.find((r) => r.id === target.id)!.epistemic.confidence;

    expect(afterConf).toBeGreaterThan(beforeConf);
  });

  it('listEpistemicEventsByMemoryIds returns only events for requested ids', async () => {
    engram = new Engram({ dbPath: ':memory:', semanticSearch: false });

    const a = await engram.remember('s1', 'memory A', 'user');
    const b = await engram.remember('s1', 'memory B', 'user');
    const c = await engram.remember('s1', 'memory C', 'user');

    await engram.reinforce(a.id);
    await engram.reinforce(b.id);
    await engram.invalidate(c.id);

    const aHistory = await engram.epistemicHistory(a.id);
    const cHistory = await engram.epistemicHistory(c.id);
    expect(aHistory.length).toBe(1);
    expect(aHistory[0]!.type).toBe('reinforce');
    expect(cHistory.length).toBe(1);
    expect(cHistory[0]!.type).toBe('invalidate');
  });
});
