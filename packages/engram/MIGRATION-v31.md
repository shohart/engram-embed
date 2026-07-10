# Migration Guide: v0.7 → v0.8 (Trinity / Qdrant integration)

> **Correction note (T-P1-04):** Earlier revisions of this doc claimed support for `embeddingProvider: 'extensa'` and `extensaMode: 'critical'`. **Neither config option exists** in `packages/engram/src/types.ts` or the runtime — they were planning artifacts that never shipped. The current Qdrant integration lives on a different surface (`vectorBackend: 'qdrant'`), and the embedding provider remains `'ollama' | 'openai'`. The corrected guidance is below.

## What actually changed in v0.8

- **`vectorBackend` config option** added. Values: `'sqlite'` (default — cosine similarity over stored embeddings, no new deps) or `'qdrant'` (delegates vector search to Qdrant via the optional `@cartisien/extensa` peer dep).
- **Optional `@cartisien/extensa` peer dependency.** Loaded dynamically when `vectorBackend === 'qdrant'`. Falls back gracefully when not installed.
- **`extensaInstructionPrefix` config option** added for BGE-M3 instruction prefixes. Optional; ignored when using nomic-embed-text (the default).
- **Embedding provider unchanged** — still `'ollama' | 'openai'`. Auto-detected from `embeddingModel` when not set.

## How to opt in to Qdrant vector search

```typescript
const engram = new Engram({
  dbPath: './engram.db',
  embeddingProvider: 'ollama',      // unchanged
  embeddingModel: 'nomic-embed-text',
  vectorBackend: 'qdrant',          // new in v0.8
  qdrantUrl: 'http://localhost:6333',
  qdrantApiKey: process.env.QDRANT_API_KEY, // optional
  qdrantCollection: 'engram-{sessionId}',   // optional; {sessionId} is expanded
});
```

SQLite remains the metadata + FTS5 + dedup store. Qdrant only handles vector ANN.

## Default (SQLite vector backend)

The default behavior is unchanged from v0.7:

```typescript
const engram = new Engram({
  dbPath: './engram.db',
  embeddingProvider: 'ollama',
  embeddingUrl: 'http://localhost:11434',
  embeddingModel: 'nomic-embed-text',
});
```

No Qdrant required. Vector similarity runs in SQLite via stored embeddings + cosine distance.

## Fallback / install hints

If you opt in to `vectorBackend: 'qdrant'` but `@cartisien/extensa` is not installed, `engram.init()` throws with a clear message asking you to install it. To install:

```bash
npm install @cartisien/extensa@^0.1.0
```

## What is `extensa`?

`@cartisien/extensa` is a thin wrapper around Qdrant that handles collection management, BGE-M3 instruction prefixes, and batch upserts. It is **optional** — Engram works without it.

## What was removed from this doc

References to `embeddingProvider: 'extensa'`, `extensaMode: 'critical' | 'interactive' | 'background'`, and `embeddingDimensions` — none of these are real config options. See `packages/engram/src/types.ts` for the authoritative `EngramConfig` shape.
