import { describe, it, expect, vi, afterEach } from 'vitest';
import { Engram } from '../src/index.js';

const originalFetch = globalThis.fetch;

describe('T-P2-07 — embed AbortSignal.timeout', () => {
  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it('aborts a never-resolving Ollama request within the configured timeout', async () => {
    // Mock fetch to a Promise that resolves only when the AbortSignal fires.
    globalThis.fetch = vi.fn(async (_url, init: RequestInit | undefined = {}) => {
      const signal = init.signal!;
      return await new Promise<Response>((_resolve, reject) => {
        signal.addEventListener('abort', () => {
          const e = new DOMException('aborted', 'AbortError');
          reject(e);
        });
      });
    }) as unknown as typeof fetch;

    const engram = new Engram({
      dbPath: ':memory:',
      embeddingProvider: 'ollama',
      embeddingTimeoutMs: 100, // 100ms for the test
    });

    const start = Date.now();
    // embed() catches the abort and returns null per the existing error path.
    const out = await (engram as unknown as {
      embed: (s: string) => Promise<unknown>;
    }).embed('hello');
    const elapsed = Date.now() - start;

    expect(out).toBeNull();
    // 100ms timeout + some slack for the abort wiring; well under 16s.
    expect(elapsed).toBeLessThan(2_000);
  });
});
