import { describe, it, expect, afterEach } from 'vitest';
import { loadConfig } from '../src/config.js';

const ORIG = process.env.ENGRAM_GRAPH_MEMORY;

describe('T-P3-06 — graphMemory default OFF', () => {
  afterEach(() => {
    if (ORIG === undefined) delete process.env.ENGRAM_GRAPH_MEMORY;
    else process.env.ENGRAM_GRAPH_MEMORY = ORIG;
  });

  it('graphMemory is false when env is unset', () => {
    delete process.env.ENGRAM_GRAPH_MEMORY;
    expect(loadConfig().graphMemory).toBe(false);
  });

  it('graphMemory is true when env is "true"', () => {
    process.env.ENGRAM_GRAPH_MEMORY = 'true';
    expect(loadConfig().graphMemory).toBe(true);
  });

  it('graphMemory accepts truthy aliases', () => {
    for (const v of ['1', 'yes', 'TRUE', 'True']) {
      process.env.ENGRAM_GRAPH_MEMORY = v;
      expect(loadConfig().graphMemory).toBe(true);
    }
  });

  it('graphMemory stays false on garbage values', () => {
    process.env.ENGRAM_GRAPH_MEMORY = 'sure';
    expect(loadConfig().graphMemory).toBe(false);
  });
});
