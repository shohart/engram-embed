# Migrating from `@cartisien/engram@0.2.0` → `@cartisien/engram@2.0.0`

`@cartisien/engram@0.2.0` (published from the legacy `engram-package` repo) and `@cartisien/engram@2.0.0` (this monorepo) share a package name but have **incompatible APIs**. This guide enumerates the breaking changes and shows the migration path.

> **Ticket:** T-P1-03 (closes risk R007 — silent breakage on `npm upgrade`).

---

## TL;DR — what changed

| Area | v0.2.0 | v2.0.0 |
|---|---|---|
| `recall()` signature | positional `limit` arg | options object with `{ limit, before, after, role, threshold, … }` |
| `history()` | available | **removed** — use `recall({ before, after })` or `export()` |
| Embedding URL default | `http://192.168.68.73:11434` *(fixed in v0.2.1: `http://localhost:11434`)* | `http://localhost:11434` |
| Embedding provider | Ollama only | Ollama **or** OpenAI (`Engram.openai()`) |
| Vector backend | SQLite only | SQLite **or** Qdrant (`vectorBackend: 'qdrant'`) |
| Graph memory | not present | optional (`graphMemory: true`) |
| Hybrid scoring | not present | FTS5 + semantic + recency + importance |
| FTS5 | not present | enabled by default |
| Namespace accessors | not present | `engram.wiki.*`, `engram.collision.*`, `engram.skills.*` |
| `dbPath` default | `':memory:'` | `':memory:'`, but **throws** if `NODE_ENV=production` and `dbPath` isn't overridden (T-P2-04) |

---

## 1. `recall()` — third positional `limit` argument removed

The v0.2 signature took `limit` as the third positional argument:

```ts
// v0.2.0
const results = await engram.recall(sessionId, query, 5)
```

In v2.0.0 the third argument is an **options object**:

```ts
// v2.0.0
const results = await engram.recall(sessionId, query, { limit: 5 })

// With more controls:
const results = await engram.recall(sessionId, query, {
  limit: 5,
  before: new Date('2026-01-01'),
  role: 'user',
  threshold: 0.7,
  rerank: true,
})
```

**Migration:** wrap the third argument in `{ limit: … }`. TypeScript will catch this at compile time.

---

## 2. `history()` is gone

The v0.2 `engram.history(sessionId)` method has no v2 equivalent.

```ts
// v0.2.0
const all = await engram.history(sessionId)

// v2.0.0
const all = await engram.recall(sessionId, '', { limit: Infinity })
// or, for full-fidelity export:
const jsonl = await engram.export(sessionId)
```

`engram.export()` returns JSONL (one memory per line) and is what `history()` should have been.

---

## 3. Embedding URL default

v0.2.0 (pre-patch) defaulted to `http://192.168.68.73:11434` — a developer's private LAN. This is fixed in the legacy repo (T-P1-01) and is `http://localhost:11434` in v2.0.0.

If you relied on the broken default to "do nothing" (no Ollama running), v2 will still attempt to connect to `localhost:11434`. To **disable** embedding/semantic search:

```ts
new Engram({ dbPath: './engram.db', semanticSearch: false })
```

To use **OpenAI** instead (zero local infra):

```ts
Engram.openai({ apiKey: process.env.OPENAI_API_KEY, dbPath: './engram.db' })
```

---

## 4. `dbPath: ':memory:'` in production now throws

v0.2.0 silently accepted `:memory:` and shipped an agent that lost its memory on every process restart. v2.0.0 (T-P2-04) **throws** on construct/init if `NODE_ENV=production` and `dbPath` was not explicitly overridden to a real file path.

```ts
// v0.2.0 — silently broken
new Engram() // dbPath = ':memory:' — no persistence

// v2.0.0 — must set dbPath explicitly in production
new Engram({ dbPath: './engram.db' })

// v2.0.0 — still works in dev (NODE_ENV !== 'production')
new Engram() // OK in tests / scratch
```

---

## 5. New namespace accessors

v2.0.0 exposes:

- `engram.wiki` — digest / wiki registry (v0.8)
- `engram.collision` — collision-detection engine (v0.8)
- `engram.skills` — skill registry (v0.8)

These are noops on v0.2.0 because the features did not exist. No migration required if you didn't use them.

---

## 6. Provider auto-detection

v2 auto-detects the embedding provider from the model name. Anything starting with `text-embedding-` is treated as OpenAI; everything else as Ollama. To force a provider:

```ts
new Engram({
  embeddingProvider: 'openai',       // explicit
  embeddingModel: 'text-embedding-3-small',
  embeddingApiKey: process.env.OPENAI_API_KEY,
})
```

> Note: in v2.0.0 the `OPENAI_API_KEY` env var is **not read by default** (T-P3-03). You must pass `embeddingApiKey` explicitly, or set `allowEnvKeys: true` in your `EngramConfig`.

---

## 7. Stale references to `extensaMode` / `embeddingProvider: 'extensa'`

The previously published `packages/engram/MIGRATION-v31.md` referenced an `'extensa'` embedding provider and an `extensaMode` config option. **Neither was implemented.** The current implementation supports `embeddingProvider: 'ollama' | 'openai'` only. The Qdrant integration in v0.8 lives on `vectorBackend: 'qdrant'`, not on the embedding provider. See `MIGRATION-v31.md` for the corrected guidance.

---

## 8. `Engram.local()` and `Engram.openai()` presets

v2 ships ergonomic presets:

```ts
// Self-hosted Ollama
const engram = Engram.local({ dbPath: './engram.db' })

// OpenAI-hosted
const engram = Engram.openai({
  apiKey: process.env.OPENAI_API_KEY,
  dbPath: './engram.db',
})
```

Use these instead of hand-rolling the `new Engram({ … })` constructor for typical setups.

---

## Verification

After upgrading:

```bash
npm install @cartisien/engram@^2.0.0
```

Run a smoke test:

```ts
import { Engram } from '@cartisien/engram'

const engram = Engram.local({ dbPath: './engram.db' })
await engram.init()
await engram.remember('test', 'hello world', { role: 'user' })
const out = await engram.recall('test', 'hello', { limit: 1 })
console.log(out)
await engram.close?.()
```

If `recall` returns the just-stored memory, the upgrade worked.

---

## Reporting issues

If you hit a breaking change not listed here, please open an issue at https://github.com/Cartisien/engram/issues with:
- v0.2.0 code that worked
- v2.0.0 error or unexpected behavior
- Node version and OS
