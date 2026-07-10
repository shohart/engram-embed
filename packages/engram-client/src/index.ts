/**
 * @cartisien/engram-client — typed HTTP client for Engram Cloud.
 *
 *   import { createClient } from '@cartisien/engram-client';
 *   const engram = createClient({ apiKey: process.env.ENGRAM_API_KEY! });
 *   await engram.remember('session-1', 'The user prefers TypeScript');
 *   const hits = await engram.recall('session-1', 'programming preferences');
 */

import type { MemoryEntry, MemoryRole, SessionStats } from '@cartisien/engram';
import {
  EngramApiError,
  EngramAuthError,
  EngramNetworkError,
  EngramRateLimitError,
  EngramTimeoutError,
  type EngramErrorCode,
} from './errors.js';

export type { MemoryEntry, MemoryRole, MemoryTier, SessionStats, RecallOptions } from '@cartisien/engram';
export {
  EngramApiError,
  EngramAuthError,
  EngramNetworkError,
  EngramRateLimitError,
  EngramTimeoutError,
  type EngramErrorCode,
} from './errors.js';

export interface EngramClientOptions {
  /** Bearer token; typically starts with `ek_live_` or `ek_test_`. */
  apiKey: string;
  /** Defaults to https://api.cartisien.com */
  baseUrl?: string;
  /** Request timeout per attempt, in milliseconds. Default 30000. */
  timeoutMs?: number;
  /** Max retry attempts for 429/5xx. Default 3 (so 1 initial + 3 retries = 4 tries). */
  maxRetries?: number;
  /** Inject a custom fetch (useful for tests, non-global fetch environments). */
  fetch?: typeof fetch;
}

export interface RememberOptions {
  role?: MemoryRole;
  metadata?: Record<string, unknown>;
}

export interface RecallQueryOptions {
  /** Max results. Default 10 (server-side). */
  limit?: number;
  /** Similarity threshold (0–1). Default 0.7 (server-side). */
  threshold?: number;
}

export interface ForgetOptions {
  /** Delete a specific memory by ID. */
  id?: string;
  /** Delete memories older than this date (ISO string or Date). */
  before?: string | Date;
}

export interface EngramClient {
  remember(sessionId: string, content: string, options?: RememberOptions): Promise<MemoryEntry>;
  recall(sessionId: string, query?: string, options?: RecallQueryOptions): Promise<MemoryEntry[]>;
  forget(sessionId: string, options?: ForgetOptions): Promise<{ deleted: number }>;
  stats(sessionId: string): Promise<SessionStats>;
  /** Streaming NDJSON export — yields entries one at a time to avoid buffering large sessions. */
  exportEntries(sessionId: string): AsyncIterable<MemoryEntry>;
}

const DEFAULT_BASE_URL = 'https://api.cartisien.com';
const DEFAULT_TIMEOUT_MS = 30_000;
const DEFAULT_MAX_RETRIES = 3;

export function createClient(options: EngramClientOptions): EngramClient {
  if (!options.apiKey) throw new Error('engram-client: apiKey is required');
  const baseUrl = (options.baseUrl ?? DEFAULT_BASE_URL).replace(/\/+$/, '');
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxRetries = options.maxRetries ?? DEFAULT_MAX_RETRIES;
  const fetchImpl = options.fetch ?? globalThis.fetch;
  if (!fetchImpl) {
    throw new Error('engram-client: global fetch is unavailable; pass options.fetch');
  }

  async function request(path: string, init: RequestInit & { timeoutMs?: number } = {}) {
    const url = `${baseUrl}${path}`;
    const headers: Record<string, string> = {
      Authorization: `Bearer ${options.apiKey}`,
      Accept: 'application/json',
      ...Object.fromEntries(Object.entries((init.headers as Record<string, string>) ?? {})),
    };
    if (init.body !== undefined && !headers['Content-Type']) {
      headers['Content-Type'] = 'application/json';
    }

    let lastError: unknown;
    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      const controller = new AbortController();
      const t = setTimeout(() => controller.abort(), init.timeoutMs ?? timeoutMs);
      try {
        const res = await fetchImpl(url, { ...init, headers, signal: controller.signal });
        clearTimeout(t);
        if (res.ok) return res;

        const requestId = res.headers.get('x-request-id') ?? undefined;
        const retryAfter = res.headers.get('retry-after');
        const bodyText = await res.text().catch(() => '');
        let errCode: EngramErrorCode = 'server_error';
        let errMsg = res.statusText;
        try {
          const parsed = JSON.parse(bodyText) as { error?: string; message?: string };
          errCode = (parsed.error as EngramErrorCode) ?? errCode;
          errMsg = parsed.message ?? errMsg;
        } catch {
          if (bodyText) errMsg = bodyText.slice(0, 500);
        }

        if (res.status === 401 || res.status === 403) {
          throw new EngramAuthError(errMsg, res.status, requestId);
        }
        if (res.status === 429) {
          const retryAfterSeconds = retryAfter ? Number(retryAfter) : undefined;
          if (attempt < maxRetries) {
            await sleep(backoffMs(attempt, retryAfterSeconds));
            continue;
          }
          throw new EngramRateLimitError(errMsg, res.status, retryAfterSeconds, requestId);
        }
        if (res.status >= 500 && attempt < maxRetries) {
          await sleep(backoffMs(attempt));
          continue;
        }
        throw new EngramApiError(errCode, errMsg, res.status, requestId);
      } catch (err) {
        clearTimeout(t);
        if (err instanceof EngramApiError) throw err;
        if ((err as { name?: string }).name === 'AbortError') {
          lastError = new EngramTimeoutError(init.timeoutMs ?? timeoutMs);
        } else {
          lastError = new EngramNetworkError(
            (err as Error).message ?? 'network error',
            err,
          );
        }
        if (attempt < maxRetries) {
          await sleep(backoffMs(attempt));
          continue;
        }
        throw lastError;
      }
    }
    throw lastError ?? new EngramApiError('server_error', 'unknown error', 0);
  }

  return {
    async remember(sessionId, content, opts = {}) {
      const res = await request('/v1/memory', {
        method: 'POST',
        body: JSON.stringify({ sessionId, content, role: opts.role, metadata: opts.metadata }),
      });
      return reviveMemoryEntry((await res.json()) as MemoryEntry);
    },

    async recall(sessionId, query = '', opts = {}) {
      const params = new URLSearchParams({ sessionId, q: query });
      if (opts.limit != null) params.set('limit', String(opts.limit));
      if (opts.threshold != null) params.set('threshold', String(opts.threshold));
      const res = await request(`/v1/memory/recall?${params.toString()}`);
      const entries = (await res.json()) as MemoryEntry[];
      return entries.map(reviveMemoryEntry);
    },

    async forget(sessionId, opts = {}) {
      const body: Record<string, unknown> = { sessionId };
      if (opts.id) body.id = opts.id;
      if (opts.before) body.before = opts.before instanceof Date ? opts.before.toISOString() : opts.before;
      const res = await request('/v1/memory', {
        method: 'DELETE',
        body: JSON.stringify(body),
      });
      return (await res.json()) as { deleted: number };
    },

    async stats(sessionId) {
      const res = await request(`/v1/memory/stats?sessionId=${encodeURIComponent(sessionId)}`);
      return (await res.json()) as SessionStats;
    },

    async *exportEntries(sessionId) {
      const res = await request(`/v1/memory/export?sessionId=${encodeURIComponent(sessionId)}`);
      if (!res.body) return;
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buf = '';
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        let nl: number;
        while ((nl = buf.indexOf('\n')) >= 0) {
          const line = buf.slice(0, nl).trim();
          buf = buf.slice(nl + 1);
          if (line) yield reviveMemoryEntry(JSON.parse(line) as MemoryEntry);
        }
      }
      const tail = buf.trim();
      if (tail) yield reviveMemoryEntry(JSON.parse(tail) as MemoryEntry);
    },
  };
}

function reviveMemoryEntry(entry: MemoryEntry): MemoryEntry {
  if (entry && typeof (entry as unknown as { timestamp: unknown }).timestamp === 'string') {
    return { ...entry, timestamp: new Date(entry.timestamp as unknown as string) };
  }
  return entry;
}

function backoffMs(attempt: number, retryAfterSeconds?: number): number {
  if (retryAfterSeconds != null && Number.isFinite(retryAfterSeconds)) {
    return Math.min(retryAfterSeconds * 1000, 30_000);
  }
  const base = 250 * Math.pow(2, attempt);
  const jitter = Math.random() * 100;
  return Math.min(base + jitter, 8_000);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
