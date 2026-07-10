#!/usr/bin/env bash
#
# deploy-migrate.sh — Run pending SQL migrations against the engram Postgres DB.
#
# Reads DATABASE_URL from the engram-cloud .env file, creates a
# schema_migrations tracking table if needed, and applies any migration
# files that haven't been run yet. Migrations are applied in filename order
# (0001, 0002, ...) inside a transaction.
#
# Usage:
#   ./scripts/deploy-migrate.sh              # run pending migrations
#   ./scripts/deploy-migrate.sh --dry-run    # show what would run
#   ./scripts/deploy-migrate.sh --status     # show applied migrations

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
MIGRATION_DIR="$REPO_ROOT/services/engram-cloud/drizzle"
ENV_FILE="$REPO_ROOT/services/engram-cloud/.env"

if [ ! -f "$ENV_FILE" ]; then
  echo "FATAL: $ENV_FILE not found" >&2
  exit 1
fi

DB_URL=$(grep ^DATABASE_URL "$ENV_FILE" | head -1 | cut -d= -f2-)
if [ -z "$DB_URL" ]; then
  echo "FATAL: DATABASE_URL not found in $ENV_FILE" >&2
  exit 1
fi

psql_cmd() {
  psql "$DB_URL" "$@"
}

# Create tracking table if needed
psql_cmd -q -c "
CREATE TABLE IF NOT EXISTS schema_migrations (
  version TEXT PRIMARY KEY,
  applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  filename TEXT NOT NULL
);" 2>/dev/null

if [ "${1:-}" = "--status" ]; then
  echo "Applied migrations:"
  psql_cmd -c "SELECT version, filename, applied_at FROM schema_migrations ORDER BY version;"
  exit 0
fi

DRY_RUN=0
if [ "${1:-}" = "--dry-run" ]; then
  DRY_RUN=1
fi

PENDING=0
for f in $(find "$MIGRATION_DIR" -name '*.sql' -type f | sort); do
  BASENAME=$(basename "$f")
  VERSION=$(echo "$BASENAME" | grep -oE '^[0-9]+')

  ALREADY=$(psql_cmd -t -c "SELECT COUNT(*) FROM schema_migrations WHERE version = '$VERSION';" 2>/dev/null | tr -d ' ')
  if [ "$ALREADY" -gt 0 ]; then
    continue
  fi

  PENDING=$((PENDING + 1))

  if [ "$DRY_RUN" -eq 1 ]; then
    echo "[dry-run] Would apply: $BASENAME"
    continue
  fi

  echo "Applying: $BASENAME ..."
  psql_cmd -v ON_ERROR_STOP=1 -f "$f"
  psql_cmd -c "INSERT INTO schema_migrations (version, filename) VALUES ('$VERSION', '$BASENAME');"
  echo "  Done."
done

if [ "$PENDING" -eq 0 ]; then
  echo "All migrations are up to date."
else
  if [ "$DRY_RUN" -eq 1 ]; then
    echo "$PENDING migration(s) pending."
  else
    echo "$PENDING migration(s) applied."
  fi
fi
