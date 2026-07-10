import { describe, it, expect, afterEach } from 'vitest';
import { Engram } from '../src/index.js';

describe('T-P2-04 — refuse :memory: in production', () => {
  const original = process.env.NODE_ENV;
  afterEach(() => {
    if (original === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = original;
  });

  it('throws when NODE_ENV=production and dbPath is omitted (defaults to :memory:)', () => {
    process.env.NODE_ENV = 'production';
    expect(() => new Engram()).toThrowError(/dbPath=":memory:"/);
  });

  it('throws when NODE_ENV=production and dbPath is explicitly :memory:', () => {
    process.env.NODE_ENV = 'production';
    expect(() => new Engram({ dbPath: ':memory:' })).toThrowError(/dbPath=":memory:"/);
  });

  it('does NOT throw when dbPath is a file path in production', () => {
    process.env.NODE_ENV = 'production';
    expect(() => new Engram({ dbPath: './engram.db' })).not.toThrow();
  });

  it('does NOT throw in dev/test even without a dbPath', () => {
    process.env.NODE_ENV = 'test';
    expect(() => new Engram()).not.toThrow();
  });
});
