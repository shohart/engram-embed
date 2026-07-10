/**
 * Importance scorer tests.
 *
 * Verifies the v2.0 importance scoring module — pure heuristic, no LLM,
 * no network, no DB. Intentionally has no dependency on the legacy
 * compiler/MemoryClaim types or on belief-revision concepts.
 */

import { describe, it, expect } from 'vitest';
import {
  scoreImportance,
  classifyImportance,
  shouldProtectFromConsolidation,
  DEFAULT_HIGH_SIGNALS,
  DEFAULT_LOW_SIGNALS,
  DEFAULT_PROTECT_THRESHOLD,
} from '../src/importance/index.js';

describe('scoreImportance', () => {
  it('is exported and callable', () => {
    expect(typeof scoreImportance).toBe('function');
  });

  it('returns a number in [0, 1]', () => {
    const samples = [
      '',
      'ok',
      'hello',
      'I prefer TypeScript and decided to commit by 2026-04-01',
      'critical important must remember password api key token',
    ];
    for (const s of samples) {
      const v = scoreImportance(s);
      expect(typeof v).toBe('number');
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThanOrEqual(1);
    }
  });

  it('is deterministic for the same input', () => {
    const inputs = ['', 'a', 'I prefer TS', 'thanks!'];
    for (const s of inputs) {
      expect(scoreImportance(s)).toBe(scoreImportance(s));
    }
  });

  it('boosts preference/decision/goal language above base', () => {
    const base = scoreImportance('Some neutral statement here for length test.');
    const high = scoreImportance(
      'I always prefer TypeScript and decided we must ship by deadline.',
    );
    expect(high).toBeGreaterThan(base);
  });

  it('lowers small-talk pleasantries below base', () => {
    const small = scoreImportance('Thanks! ok sure sounds good.');
    expect(small).toBeLessThan(0.5);
  });

  it('boosts content with absolute dates', () => {
    const withDate = scoreImportance(
      'The launch deadline is 2026-04-01 and must be hit.',
    );
    const withoutDate = scoreImportance(
      'The launch deadline is approaching and must be hit.',
    );
    expect(withDate).toBeGreaterThan(withoutDate);
  });

  it('boosts content containing dollar amounts and large numbers', () => {
    const numeric = scoreImportance(
      'The agreed budget is $25,000 with 4500 expected users.',
    );
    const nonNumeric = scoreImportance(
      'The agreed budget is moderate with many expected users.',
    );
    expect(numeric).toBeGreaterThan(nonNumeric);
  });

  it('boosts long content and penalizes very short content', () => {
    const long = scoreImportance(
      'a'.repeat(250) + ' something something something something',
    );
    const short = scoreImportance('ok');
    expect(long).toBeGreaterThan(short);
    expect(short).toBeLessThan(0.5);
  });

  it('clamps to [0, 1] for extreme inputs', () => {
    const stuffed =
      'prefer always never important remember critical must need to goal decision decided agreed confirmed password api key token secret deadline due ' +
      '2026-01-01 $99,999 12345 ' +
      'a'.repeat(500);
    const score = scoreImportance(stuffed);
    expect(score).toBeLessThanOrEqual(1);
    expect(score).toBeGreaterThanOrEqual(0);

    const empty = scoreImportance('');
    expect(empty).toBeGreaterThanOrEqual(0);
    expect(empty).toBeLessThanOrEqual(1);
  });

  it('honors a custom base score', () => {
    const a = scoreImportance('neutral content', { base: 0.2 });
    const b = scoreImportance('neutral content', { base: 0.9 });
    expect(b).toBeGreaterThan(a);
  });

  it('accepts additional high-signal terms', () => {
    const baseline = scoreImportance('the production rollout starts soon');
    const customized = scoreImportance('the production rollout starts soon', {
      additionalHighSignals: ['production rollout'],
    });
    expect(customized).toBeGreaterThan(baseline);
  });

  it('accepts additional low-signal terms', () => {
    const baseline = scoreImportance('catch you later boss');
    const customized = scoreImportance('catch you later boss', {
      additionalLowSignals: ['catch you later'],
    });
    expect(customized).toBeLessThan(baseline);
  });

  it('matches substrings case-insensitively', () => {
    const a = scoreImportance('I PREFER TypeScript');
    const b = scoreImportance('i prefer typescript');
    expect(a).toBe(b);
    expect(a).toBeGreaterThan(0.5);
  });

  it('exposes the default signal lists for inspection', () => {
    expect(DEFAULT_HIGH_SIGNALS.length).toBeGreaterThan(0);
    expect(DEFAULT_LOW_SIGNALS.length).toBeGreaterThan(0);
    expect(DEFAULT_HIGH_SIGNALS).toContain('prefer');
    expect(DEFAULT_LOW_SIGNALS).toContain('thanks');
  });
});

describe('classifyImportance', () => {
  it('returns low/medium/high for default thresholds', () => {
    expect(classifyImportance(0)).toBe('low');
    expect(classifyImportance(0.3)).toBe('low');
    expect(classifyImportance(0.5)).toBe('medium');
    expect(classifyImportance(0.7)).toBe('medium');
    expect(classifyImportance(0.9)).toBe('high');
    expect(classifyImportance(1)).toBe('high');
  });

  it('respects custom thresholds', () => {
    expect(classifyImportance(0.4, { lowMax: 0.5 })).toBe('low');
    expect(classifyImportance(0.5, { lowMax: 0.5 })).toBe('low');
    expect(classifyImportance(0.6, { lowMax: 0.5, mediumMax: 0.9 })).toBe(
      'medium',
    );
    expect(classifyImportance(0.95, { mediumMax: 0.9 })).toBe('high');
  });
});

describe('shouldProtectFromConsolidation', () => {
  it('uses the default threshold of 0.8', () => {
    expect(DEFAULT_PROTECT_THRESHOLD).toBe(0.8);
    expect(shouldProtectFromConsolidation(0.79)).toBe(false);
    expect(shouldProtectFromConsolidation(0.8)).toBe(true);
    expect(shouldProtectFromConsolidation(0.99)).toBe(true);
  });

  it('accepts a memory-shaped object with importance', () => {
    expect(shouldProtectFromConsolidation({ importance: 0.9 })).toBe(true);
    expect(shouldProtectFromConsolidation({ importance: 0.5 })).toBe(false);
    expect(shouldProtectFromConsolidation({ importance: undefined })).toBe(
      false,
    );
    expect(shouldProtectFromConsolidation({})).toBe(false);
  });

  it('accepts a custom threshold', () => {
    expect(shouldProtectFromConsolidation(0.5, 0.4)).toBe(true);
    expect(shouldProtectFromConsolidation({ importance: 0.5 }, 0.4)).toBe(true);
    expect(shouldProtectFromConsolidation(0.5, 0.6)).toBe(false);
  });
});
