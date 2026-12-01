# engram-embed

[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](LICENSE)

Persistent, semantic memory for AI agents with **real embedding search** on self-hosted models.
A fork of [Cartisien/engram](https://www.cartisien.com) (MIT), trimmed to the SDK and the MCP server and extended with:

- **Direct Qdrant backend** (`ENGRAM_VECTOR_BACKEND=qdrant`): one shared collection, vector size taken from the actual
  embeddings (e.g. 1024 for bge-m3), no forced Matryoshka truncation, server-side session filter. SQLite stays the
  source of truth; `packages/engram-mcp/scripts/migrate-qdrant.mjs` backfills/reconciles the index.
- **Small-to-big retrieval**: proposition fragments are matched, but results are their parent memories (no bare snippets).
- **Cross-encoder rerank** in `search`/`recall`, with input truncation safe for llama.cpp rerankers.
- **Batched embeddings** for `remember` (one `/v1/embeddings` call for all fragments), junk fragments skipped.
- **OpenAI-compatible local embedders** (llama.cpp), Cyrillic-friendly FTS5, cross-session (`*`) search.
- **Hermes Agent integration**: [`integrations/hermes`](integrations/hermes/README.md) — memory-provider plugin, launcher,
  installer, nightly SQLite → Qdrant reconcile.

On a 108k-record memory: search ~20 s → ~1 s, `remember` ~10 s → ~0.8 s.

## Layout

```
packages/
├── engram/        Core SDK: SQLite + FTS5 + embeddings, hybrid ranking, graph memory, Qdrant vector backend
└── engram-mcp/    MCP server (stdio) exposing the SDK as tools (remember, recall, search, forget, stats, …)
integrations/
└── hermes/        Hermes Agent memory provider, launcher, installer, systemd reconcile timer
```

## Quick start (SDK)

```typescript
import { Engram } from '@cartisien/engram';

const engram = new Engram({
  dbPath: './memory.db',
  embeddingProvider: 'openai',               // any OpenAI-compatible /v1/embeddings (llama.cpp, vLLM, OpenAI)
  embeddingUrl: 'http://localhost:11431',
  embeddingModel: 'user-bge-m3',
  embeddingApiKey: process.env.EMBED_KEY,
  vectorBackend: 'qdrant',                   // optional; default 'sqlite' (O(N) scan)
  qdrantUrl: 'http://localhost:6333',
  qdrantApiKey: process.env.QDRANT_KEY,
  rerankerUrl: 'http://localhost:11438/v1/rerank',
});
await engram.init();

await engram.remember('session-1', 'User prefers dark mode and TypeScript');
const hits = await engram.recall('session-1', 'UI preferences', { limit: 5, rerank: true });
```

Packages are not published to npm; use them from this repository (workspace) or `npm pack`.

## MCP server

```bash
node packages/engram-mcp/dist/server.js     # stdio
```

Configured through environment variables:

| Variable | Default | Meaning |
|---|---|---|
| `ENGRAM_DB_PATH` | `~/.engram/memory.db` | SQLite database |
| `ENGRAM_SESSION_ID` | `default` | session; `*` searches across all sessions |
| `ENGRAM_EMBEDDING_PROVIDER` / `_URL` / `_MODEL` / `_API_KEY` | `openai` / `http://localhost:11434` / `nomic-embed-text` / — | embedder |
| `ENGRAM_SEMANTIC_SEARCH` | `true` | vector search on/off |
| `ENGRAM_VECTOR_BACKEND` | `sqlite` | `qdrant` for the ANN index |
| `ENGRAM_QDRANT_URL` / `_API_KEY` / `_COLLECTION` | `http://localhost:6333` / — / `engram_memories` | Qdrant |
| `ENGRAM_RERANKER_URL` / `ENGRAM_RERANK_API_KEY` | — | cross-encoder `/v1/rerank` endpoint |
| `ENGRAM_RERANKER_TOPK` / `_MAX_CHARS` | `30` / `800` | rerank candidates / chars per candidate |
| `ENGRAM_GRAPH_MEMORY` | `false` | regex entity graph |
| `ENGRAM_ENABLE_WAL` | `true` | SQLite WAL |

## Search

`recall()` / `search` combine:

1. **Keyword** — FTS5 BM25.
2. **Vector** — Qdrant ANN query (or an O(N) cosine scan with the SQLite backend).
3. **Parent collapse** — hits on proposition fragments are credited to their parent memory.
4. **Hybrid ranking** — semantic 0.50, keyword 0.25, importance 0.15, recency 0.10 (configurable).
5. **Rerank** — optional cross-encoder over the top candidates.

## Development

```bash
pnpm install --ignore-scripts
(cd node_modules/.pnpm/sqlite3@*/node_modules/sqlite3 && npx node-gyp rebuild)
pnpm build        # packages/engram, then packages/engram-mcp
pnpm test
```

`.husky/pre-commit` runs gitleaks on staged changes (`gitleaks.toml`).

## License

MIT — see [`LICENSE`](./LICENSE). Original work © Cartisien Interactive.
