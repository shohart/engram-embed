# engram-api

Production Bun + Hono API service that wraps `@cartisien/engram` with auth, usage enforcement, and per-workspace SQLite isolation.

## Environment variables

| Variable | Required | Default | Description |
|---|---|---|---|
| `DATABASE_URL` | Yes | — | Postgres connection string, e.g. `postgresql://user:pass@host:5432/engram` |
| `DATA_DIR` | No | `/data/workspaces` | Directory where per-workspace SQLite files are stored |
| `PORT` | No | `3001` | HTTP port to listen on |
| `CORS_ORIGINS` | **Yes** | — | Comma-separated allow-list of CORS origins (e.g. `https://app.cartisien.com,https://app.engram.dev`). The service **fails to boot** if this is empty or contains invalid URLs (T-P3-05). |
| `STRIPE_PAST_DUE_GRACE_DAYS` | No | `7` | Days a `past_due` subscription is still served before 402 (T-P2-02). |
| `RATE_LIMIT_TRIAL` | No | `60` | Per-API-key rate limit (rpm) for trial plans (T-P2-06). |
| `RATE_LIMIT_PAID` | No | `600` | Per-API-key rate limit (rpm) for paid plans (T-P2-06). |
| `RATE_LIMIT_IP` | No | `200` | Per-IP rate limit (rpm) (T-P2-06). |

## Local development

```bash
# From the monorepo root, pnpm install handles workspace resolution
# automatically. Inside this service, just run dev:
pnpm install   # at monorepo root
cd services/engram-api
bun run dev    # hot reload
```

> For **standalone use** outside the monorepo, install
> `@cartisien/engram@^2.0.0` from npm — the workspace `"*"` placeholder is
> only meaningful inside the monorepo.

## Deploy (Railway)

1. Add a Postgres service and copy the `DATABASE_URL` into the environment.
2. Attach a persistent volume mounted at `/data` — SQLite workspace databases live here.
3. Set `DATA_DIR=/data/workspaces`.
4. Deploy. Railway will run `bun run start`.

## API surface

| Method | Path | Auth | Op cost | Description |
|---|---|---|---|---|
| `GET` | `/health` | None | Free | Liveness check |
| `GET` | `/v1/workspaces/me` | Bearer | Free | Workspace + usage summary |
| `POST` | `/v1/memory` | Bearer | 1 | Store a memory |
| `GET` | `/v1/memory/recall` | Bearer | 1 | Recall memories |
| `DELETE` | `/v1/memory` | Bearer | 1 | Forget memories |
| `GET` | `/v1/memory/stats` | Bearer | Free | Session statistics |
| `GET` | `/v1/memory/export` | Bearer | Free | Export all as JSONL |
| `GET` | `/mcp/:workspace_id` | `?key=` | — | MCP SSE stream |
| `POST` | `/mcp/:workspace_id` | `?key=` | — | MCP message |

All errors follow: `{ error: string, message: string, statusCode: number }`.

Usage limit responses (402): `{ error: "usage_limit_exceeded", limit, used, plan, upgradeUrl }`.

## Notes

- Inside the monorepo, `pnpm install` handles workspace resolution automatically. For standalone use, install `@cartisien/engram@^2.0.0` from npm.
- SQLite WAL mode is enabled per-workspace. Single-process Railway deploy handles write serialization naturally via the in-process LRU instance cache (T-P2-05).
- MCP routes accept the API key via **`Authorization: Bearer ek_live_...`** header (preferred, T-P3-02) or `?key=` query param (deprecated; returns a `Sunset` response header). The custom logger middleware scrubs `?key=` from all log output.
