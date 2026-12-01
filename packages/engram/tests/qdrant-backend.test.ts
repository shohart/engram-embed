import { describe, it, expect, afterEach, beforeEach } from 'vitest';
import { Engram } from '../src/index.js';
import { QdrantStore, isJunkProposition } from '../src/vector/qdrant-store.js';

/**
 * Fake HTTP world: an OpenAI-compatible embeddings endpoint (bag-of-words
 * vectors, so similar texts are similar) and an in-memory Qdrant.
 */
const DIMS = 64;
const EMB = 'http://emb.test';
const QD = 'http://qdrant.test';
const originalFetch = globalThis.fetch;

function vec(text: string): number[] {
  const v = new Array(DIMS).fill(0);
  for (const w of text.toLowerCase().match(/\p{L}+/gu) ?? []) {
    let h = 0;
    for (const ch of w) h = (h * 31 + ch.codePointAt(0)!) >>> 0;
    v[h % DIMS] += 1;
  }
  const n = Math.hypot(...v) || 1;
  return v.map(x => x / n);
}
const cos = (a: number[], b: number[]) => a.reduce((s, x, i) => s + x * b[i]!, 0);

interface World {
  embedCalls: Array<string | string[]>;
  collections: Map<string, { size: number; points: Map<string, { vector: number[]; payload: any }> }>;
  searches: any[];
  failUpsert: boolean;
}
let world: World;

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

function matches(payload: any, filter: any): boolean {
  if (!filter?.must) return true;
  return filter.must.every((c: any) => payload?.[c.key] === c.match.value);
}

beforeEach(() => {
  world = { embedCalls: [], collections: new Map(), searches: [], failUpsert: false };
  globalThis.fetch = (async (url: string, init: RequestInit = {}) => {
    const u = new URL(url);
    const body = init.body ? JSON.parse(String(init.body)) : undefined;
    if (url.startsWith(EMB)) {
      world.embedCalls.push(body.input);
      const inputs: string[] = Array.isArray(body.input) ? body.input : [body.input];
      return json({ data: inputs.map((t, index) => ({ index, embedding: vec(t) })) });
    }
    if (url.startsWith('http://rr.test')) {
      // Mimic llama.cpp: reject the whole batch if any doc is too long.
      if (body.documents.some((d: string) => d.length > 450)) return json({ error: 'input too large' }, 500);
      return json({ results: body.documents.map((d: string, index: number) => ({ index, relevance_score: d.includes('Reranker') ? 5 : -5 })) });
    }
    if (url.startsWith(QD)) {
      const m = u.pathname.match(/^\/collections\/([^/]+)(\/.*)?$/);
      const name = decodeURIComponent(m![1]!);
      const rest = m![2] ?? '';
      const col = world.collections.get(name);
      if (rest === '' && init.method === 'GET') {
        return col ? json({ result: { config: { params: { vectors: { size: col.size } } } } }) : json({ status: 'not found' }, 404);
      }
      if (rest === '' && init.method === 'PUT') {
        world.collections.set(name, { size: body.vectors.size, points: new Map() });
        return json({ result: true });
      }
      if (!col) return json({ status: 'not found' }, 404);
      if (rest === '/index') return json({ result: true });
      if (rest === '/points' && init.method === 'PUT') {
        if (world.failUpsert) return json({ status: 'boom' }, 500);
        for (const p of body.points) col.points.set(p.id, { vector: p.vector, payload: p.payload });
        return json({ result: true });
      }
      if (rest === '/points/search') {
        world.searches.push(body);
        const hits = [...col.points.entries()]
          .filter(([, p]) => matches(p.payload, body.filter))
          .map(([id, p]) => ({ id, score: cos(body.vector, p.vector), payload: p.payload }))
          .sort((a, b) => b.score - a.score)
          .slice(0, body.limit);
        return json({ result: hits });
      }
      if (rest === '/points/delete') {
        if (body.points) for (const id of body.points) col.points.delete(id);
        if (body.filter) for (const [id, p] of col.points) if (matches(p.payload, body.filter)) col.points.delete(id);
        return json({ result: true });
      }
      if (rest === '/points/count') return json({ result: { count: col.points.size } });
    }
    throw new Error('unexpected fetch ' + url);
  }) as unknown as typeof fetch;
});

afterEach(() => {
  globalThis.fetch = originalFetch;
});

function engram(extra: Record<string, unknown> = {}) {
  return new Engram({
    dbPath: ':memory:',
    embeddingProvider: 'openai',
    embeddingUrl: EMB,
    embeddingApiKey: 'k',
    embeddingModel: 'test',
    vectorBackend: 'qdrant',
    qdrantUrl: QD,
    qdrantCollection: 'mem',
    ...extra,
  });
}

const DOC = [
  'Engram stores memories in SQLite.',
  '**Where**: the Qdrant backend keeps vectors for fast search.',
  '- Reranker reorders candidates by relevance score.',
  '- ^^^^^^^^^^^^',
].join('\n');

describe('Qdrant backend', () => {
  it('remember: one batched embeddings call for all fragments, junk skipped, parent_id in payload', async () => {
    const e = engram();
    const entry = await e.remember('s1', DOC, 'assistant');

    const batched = world.embedCalls.filter(c => Array.isArray(c));
    expect(batched).toHaveLength(1);
    expect((batched[0] as string[]).some(t => t.includes('^^^^'))).toBe(false);

    const pts = [...world.collections.get('mem')!.points.values()];
    expect(world.collections.get('mem')!.size).toBe(DIMS);
    expect(pts.filter(p => p.payload.type === 'memory')).toHaveLength(1);
    const frags = pts.filter(p => p.payload.type === 'proposition');
    expect(frags.length).toBe(3);
    expect(frags.every(p => p.payload.parent_id === entry.id && p.payload.session_id === 's1')).toBe(true);
  });

  it('recall maps fragment hits back to the parent memory, once', async () => {
    const e = engram();
    const parent = await e.remember('s1', DOC, 'assistant');
    await e.remember('s1', 'Completely unrelated note about cooking pasta with tomatoes.', 'user');

    const res = await e.recall('s1', 'reranker relevance candidates', { limit: 5, threshold: 0.1 });
    expect(res[0]!.id).toBe(parent.id);
    expect(res[0]!.content).toBe(DOC);
    expect(res.filter(m => m.id === parent.id)).toHaveLength(1);
    expect(res.every(m => (m.metadata as any)?.type !== 'proposition')).toBe(true);
  });

  it("filters by session server-side, and not at all for '*'", async () => {
    const e = engram();
    await e.remember('s1', DOC, 'assistant');
    const other = await e.remember('s2', 'Qdrant backend vectors in another session for fast search.', 'assistant');

    await e.recall('s1', 'qdrant vectors', { threshold: 0.1 });
    expect(world.searches.at(-1).filter).toEqual({ must: [{ key: 'session_id', match: { value: 's1' } }] });
    const all = await e.recall('*', 'qdrant vectors', { threshold: 0.1 });
    expect(world.searches.at(-1).filter).toBeUndefined();
    expect(all.some(m => m.id === other.id)).toBe(true);
  });

  it('keeps the memory in SQLite when the Qdrant upsert fails', async () => {
    const e = engram();
    world.failUpsert = true;
    const entry = await e.remember('s1', DOC, 'assistant');
    const recent = await e.recall('s1');
    expect(recent.some(m => m.id === entry.id)).toBe(true);
  });

  it('migrateToQdrant backfills from SQLite and skips junk fragments', async () => {
    // Write with the SQLite backend first (no Qdrant involved) ...
    const dbPath = `/tmp/engram-qdrant-test-${process.pid}-${Date.now()}.db`;
    const a = engram({ vectorBackend: 'sqlite', dbPath });
    await a.remember('s1', DOC, 'assistant');
    // ... inject a junk fragment the old code would have stored.
    await (a as any).db.run(
      `INSERT INTO memories (id, session_id, content, role, timestamp, tier, content_hash, embedding, importance, metadata)
       VALUES ('00000000-0000-4000-8000-000000000001','s1','- ^^^^^^^^','assistant',?, 'working','h',?,0.5,?)`,
      [new Date().toISOString(), JSON.stringify(vec('x')), JSON.stringify({ type: 'proposition', parentId: 'p' })]
    );
    expect(world.collections.size).toBe(0);

    const b = engram({ dbPath });
    const r = await b.migrateToQdrant({ batchSize: 2 });
    expect(r).toEqual({ migrated: 4, skipped: 1 });
    expect(world.collections.get('mem')!.points.size).toBe(4);
  });

  it('forget removes the memory and its fragments from Qdrant', async () => {
    const e = engram();
    const entry = await e.remember('s1', DOC, 'assistant');
    expect(world.collections.get('mem')!.points.size).toBe(4);
    await e.forget('s1', { id: entry.id });
    expect(world.collections.get('mem')!.points.size).toBe(0);
  });
});

describe('Reranker', () => {
  it('truncates candidates and retries with half the budget when the reranker rejects the batch', async () => {
    const e = engram({ rerankerUrl: 'http://rr.test/v1/rerank', rerankerMaxChars: 800 });
    const long = 'Reranker reorders candidates by relevance score. ' + 'filler text '.repeat(80);
    const target = await e.remember('s1', long, 'assistant');
    await e.remember('s1', 'Qdrant keeps vectors for candidates and relevance.', 'assistant');
    const res = await e.recall('s1', 'reranker relevance candidates', { threshold: 0.05, rerank: true });
    expect(res[0]!.id).toBe(target.id);
    expect(res[0]!.rerankScore).toBe(5);
  });
});

describe('SQLite backend', () => {
  it('also returns parents instead of fragments', async () => {
    const e = engram({ vectorBackend: 'sqlite' });
    const parent = await e.remember('s1', DOC, 'assistant');
    const res = await e.recall('s1', 'reranker relevance candidates', { limit: 5, threshold: 0.1 });
    expect(res[0]!.id).toBe(parent.id);
    expect(res.every(m => (m.metadata as any)?.type !== 'proposition')).toBe(true);
  });
});

describe('QdrantStore', () => {
  it('refuses to write into a collection with a different vector size', async () => {
    world.collections.set('mem', { size: 768, points: new Map() });
    const s = new QdrantStore({ url: QD, collection: 'mem' });
    await expect(s.upsert([{ id: 'a', vector: new Array(1024).fill(0.1), payload: {} }])).rejects.toThrow(/vector size 768/);
  });

  it('flags junk fragments', () => {
    expect(isJunkProposition('- ^^^^^^^^^^^^')).toBe(true);
    expect(isJunkProposition('SHA: 9f72')).toBe(true);
    expect(isJunkProposition('Суд: Арбитражный суд г')).toBe(false);
  });
});
