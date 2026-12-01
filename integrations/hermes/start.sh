#!/bin/bash
# Cartisien/engram MCP server launcher for Hermes Agent.
# Hermes' engram plugin spawns this over stdio (see plugin/tools.py).
# ~/.hermes/plugins/cartisien-engram/start.sh is a symlink to this file.
#
# Secrets (API keys) are NOT kept here: they come from ENGRAM_ENV_FILE
# (default ~/.config/engram/hermes.env, chmod 600; template: hermes.env.example).
# Any variable set in that file overrides the defaults below.

REPO="$(cd "$(dirname "$(readlink -f "${BASH_SOURCE[0]}")")/../.." && pwd)"

export ENGRAM_DB_PATH="$HOME/.engram/cartisien-engram.db"
export ENGRAM_EMBEDDING_PROVIDER="openai"
export ENGRAM_EMBEDDING_URL="http://localhost:11431"
export ENGRAM_EMBEDDING_MODEL="user-bge-m3"
export ENGRAM_RERANKER_URL="http://localhost:11438/v1/rerank"
export ENGRAM_SEMANTIC_SEARCH="true"
export ENGRAM_ENABLE_WAL="true"
export ENGRAM_GRAPH_MEMORY="true"
export ENGRAM_SESSION_ID="*"

# Vector search in Qdrant (one shared collection, SQLite stays the source of truth).
# Rollback to SQLite search: set ENGRAM_VECTOR_BACKEND=sqlite in the env file and
# kill the engram node process (the plugin respawns it) — data is untouched.
export ENGRAM_VECTOR_BACKEND="qdrant"
export ENGRAM_QDRANT_URL="http://localhost:6333"
export ENGRAM_QDRANT_COLLECTION="engram_memories"

ENV_FILE="${ENGRAM_ENV_FILE:-$HOME/.config/engram/hermes.env}"
if [ -f "$ENV_FILE" ]; then
  set -a
  # shellcheck disable=SC1090
  . "$ENV_FILE"
  set +a
else
  echo "[engram start.sh] WARNING: $ENV_FILE not found — embedder/Qdrant keys missing" >&2
fi

# When sourced (e.g. by the Qdrant sync job) only export the environment.
[ "${BASH_SOURCE[0]}" != "$0" ] && return 0

exec node "$REPO/packages/engram-mcp/dist/server.js"
