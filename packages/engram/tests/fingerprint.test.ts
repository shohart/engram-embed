/**
 * Structural fingerprint tests.
 *
 * Verifies the contract of the new fingerprint primitive only.
 * Intentionally has no dependency on the legacy `generateContentHash`
 * (which remains djb2 for SQLite/persistence compatibility) and no
 * dependency on any compiler/MemoryClaim type (those do not exist on
 * origin/main).
 */

import { describe, it, expect } from 'vitest';
import { fingerprint } from '../src/utils/fingerprint.js';

describe('fingerprint primitive', () => {
  it('is deterministic for identical input', () => {
    expect(fingerprint('hello')).toBe(fingerprint('hello'));
    expect(fingerprint({ a: 1, b: 2 })).toBe(fingerprint({ a: 1, b: 2 }));
    expect(fingerprint([1, 'x', true])).toBe(fingerprint([1, 'x', true]));
  });

  it('returns 64-char sha-256 hex', () => {
    expect(fingerprint('x')).toMatch(/^[0-9a-f]{64}$/);
    expect(fingerprint(42)).toMatch(/^[0-9a-f]{64}$/);
    expect(fingerprint({ k: null })).toMatch(/^[0-9a-f]{64}$/);
  });

  it('produces different hashes for materially different strings', () => {
    expect(fingerprint('alpha')).not.toBe(fingerprint('beta'));
  });

  it('is case-sensitive (no normalization)', () => {
    expect(fingerprint('Hello')).not.toBe(fingerprint('hello'));
    expect(fingerprint('HELLO')).not.toBe(fingerprint('hello'));
  });

  it('is whitespace-sensitive (no normalization)', () => {
    expect(fingerprint('a b')).not.toBe(fingerprint('a  b'));
    expect(fingerprint('hello')).not.toBe(fingerprint('hello '));
    expect(fingerprint('a\tb')).not.toBe(fingerprint('a b'));
  });

  it('is punctuation-sensitive (no normalization)', () => {
    expect(fingerprint('hi!')).not.toBe(fingerprint('hi'));
    expect(fingerprint('hi.')).not.toBe(fingerprint('hi!'));
  });

  it('is invariant under object key order', () => {
    const a = fingerprint({ x: 1, y: 2, z: 3 });
    const b = fingerprint({ z: 3, y: 2, x: 1 });
    expect(a).toBe(b);
  });

  it('respects array order', () => {
    expect(fingerprint([1, 2])).not.toBe(fingerprint([2, 1]));
  });

  it('distinguishes primitive types', () => {
    expect(fingerprint(1)).not.toBe(fingerprint('1'));
    expect(fingerprint(1)).not.toBe(fingerprint(true));
    expect(fingerprint('1')).not.toBe(fingerprint(true));
  });

  it('distinguishes null vs undefined vs missing key', () => {
    const fnull = fingerprint({ k: null });
    const fundef = fingerprint({ k: undefined });
    const fmissing = fingerprint({});
    expect(fnull).not.toBe(fundef);
    expect(fundef).not.toBe(fmissing);
    expect(fnull).not.toBe(fmissing);
  });

  it('distinguishes nested arrays from concatenated strings', () => {
    expect(fingerprint(['a', 'b'])).not.toBe(fingerprint('a,b'));
    expect(fingerprint(['a', 'b'])).not.toBe(fingerprint('ab'));
  });

  it('handles deeply nested structures', () => {
    const deep = { a: { b: { c: [1, { d: 'e' }] } } };
    const same = { a: { b: { c: [1, { d: 'e' }] } } };
    const diff = { a: { b: { c: [1, { d: 'E' }] } } };
    expect(fingerprint(deep)).toBe(fingerprint(same));
    expect(fingerprint(deep)).not.toBe(fingerprint(diff));
  });

  it('throws on circular references', () => {
    const a: Record<string, unknown> = {};
    a.self = a;
    expect(() => fingerprint(a as never)).toThrow(/circular/);
  });

  it('handles bigint distinctly from number', () => {
    expect(fingerprint(1n)).not.toBe(fingerprint(1));
  });

  it('handles NaN and Infinity deterministically', () => {
    expect(fingerprint(NaN)).toBe(fingerprint(NaN));
    expect(fingerprint(Infinity)).toBe(fingerprint(Infinity));
    expect(fingerprint(NaN)).not.toBe(fingerprint(Infinity));
    expect(fingerprint(Infinity)).not.toBe(fingerprint(-Infinity));
  });
});
