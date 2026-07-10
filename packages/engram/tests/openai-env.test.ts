import { describe, it, expect, afterEach } from 'vitest';
import { Engram } from '../src/index.js';

const originalEnv = process.env.OPENAI_API_KEY;

describe('T-P3-03 — OPENAI_API_KEY env not read unless allowEnvKeys: true', () => {
  afterEach(() => {
    if (originalEnv === undefined) delete process.env.OPENAI_API_KEY;
    else process.env.OPENAI_API_KEY = originalEnv;
  });

  it('throws on embed when allowEnvKeys is unset, even if OPENAI_API_KEY is in env', async () => {
    process.env.OPENAI_API_KEY = 'sk-test-should-be-ignored';
    const engram = new Engram({
      dbPath: ':memory:',
      embeddingProvider: 'openai',
    });
    await expect(
      (engram as unknown as { embedViaOpenAI: (s: string) => Promise<unknown> }).embedViaOpenAI('x'),
    ).rejects.toThrow(/allowEnvKeys/);
  });

  it('honors the env key when allowEnvKeys: true is passed', async () => {
    process.env.OPENAI_API_KEY = 'sk-test-real';
    // Mock fetch so we can capture the Authorization header.
    let receivedAuth: string | undefined;
    const fakeFetch = async (_url: string, init: RequestInit = {}) => {
      const headers = init.headers as Record<string, string>;
      receivedAuth = headers?.Authorization;
      return new Response(JSON.stringify({ data: [{ embedding: [0.1, 0.2] }] }), {
        status: 200,
      });
    };
    const original = globalThis.fetch;
    globalThis.fetch = fakeFetch as typeof fetch;
    try {
      const engram = new Engram({
        dbPath: ':memory:',
        embeddingProvider: 'openai',
        allowEnvKeys: true,
      });
      const out = await (engram as unknown as {
        embedViaOpenAI: (s: string) => Promise<unknown>;
      }).embedViaOpenAI('x');
      expect(out).toEqual([0.1, 0.2]);
      expect(receivedAuth).toBe('Bearer sk-test-real');
    } finally {
      globalThis.fetch = original;
    }
  });

  it('explicit embeddingApiKey wins over env regardless of allowEnvKeys', async () => {
    process.env.OPENAI_API_KEY = 'env-key';
    let receivedAuth: string | undefined;
    const original = globalThis.fetch;
    globalThis.fetch = (async (_url: string, init: RequestInit = {}) => {
      receivedAuth = (init.headers as Record<string, string>).Authorization;
      return new Response(JSON.stringify({ data: [{ embedding: [1] }] }), { status: 200 });
    }) as typeof fetch;
    try {
      const engram = new Engram({
        dbPath: ':memory:',
        embeddingProvider: 'openai',
        embeddingApiKey: 'explicit-key',
        // allowEnvKeys absent → env still ignored, explicit wins
      });
      await (engram as unknown as {
        embedViaOpenAI: (s: string) => Promise<unknown>;
      }).embedViaOpenAI('x');
      expect(receivedAuth).toBe('Bearer explicit-key');
    } finally {
      globalThis.fetch = original;
    }
  });
});
