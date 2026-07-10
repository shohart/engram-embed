#!/usr/bin/env sh
# Engram MCP installer
# Usage:
#   curl -fsSL https://api.cartisien.com/install.sh | TOKEN=<key> WORKSPACE=<ws> sh

set -eu

TOKEN="${TOKEN:-}"
WORKSPACE="${WORKSPACE:-}"
MCP_HOST="${MCP_HOST:-mcp.cartisien.com}"

err() { printf '\033[31m✗\033[0m %s\n' "$1" >&2; }
ok()  { printf '\033[32m✓\033[0m %s\n' "$1"; }
info() { printf '  %s\n' "$1"; }

if [ -z "$TOKEN" ] || [ -z "$WORKSPACE" ]; then
  err "TOKEN and WORKSPACE are required"
  info "Usage: curl -fsSL https://api.cartisien.com/install.sh | TOKEN=<key> WORKSPACE=<ws> sh"
  exit 1
fi

MCP_URL="https://${MCP_HOST}/${WORKSPACE}?key=${TOKEN}"

have() { command -v "$1" >/dev/null 2>&1; }

case "$(uname -s 2>/dev/null || echo unknown)" in
  Darwin*)               DESKTOP_CFG="$HOME/Library/Application Support/Claude/claude_desktop_config.json" ;;
  Linux*)                DESKTOP_CFG="$HOME/.config/Claude/claude_desktop_config.json" ;;
  MINGW*|MSYS*|CYGWIN*)  DESKTOP_CFG="${APPDATA:-$HOME/AppData/Roaming}/Claude/claude_desktop_config.json" ;;
  *)                     DESKTOP_CFG="" ;;
esac

CURSOR_CFG="$HOME/.cursor/mcp.json"

merge_mcp() {
  cfg="$1"
  label="$2"
  [ -z "$cfg" ] && return 0

  cfg_dir="$(dirname "$cfg")"
  mkdir -p "$cfg_dir"

  if [ -f "$cfg" ]; then
    cp "$cfg" "$cfg.bak.$(date +%s)" 2>/dev/null || true
  fi

  if have node; then
    CFG="$cfg" URL="$MCP_URL" node -e '
      var fs = require("fs");
      var p = process.env.CFG;
      var j = {};
      try { j = JSON.parse(fs.readFileSync(p, "utf8")); } catch (_) {}
      j.mcpServers = j.mcpServers || {};
      j.mcpServers.engram = { url: process.env.URL };
      fs.writeFileSync(p, JSON.stringify(j, null, 2) + "\n");
    ' || { err "$label: node merge failed"; return 1; }
  elif have python3; then
    CFG="$cfg" URL="$MCP_URL" python3 - <<'PY'
import os, json, pathlib
p = pathlib.Path(os.environ["CFG"])
try:
    j = json.loads(p.read_text())
except Exception:
    j = {}
j.setdefault("mcpServers", {})["engram"] = {"url": os.environ["URL"]}
p.write_text(json.dumps(j, indent=2) + "\n")
PY
  else
    cat > "$cfg" <<JSON
{
  "mcpServers": {
    "engram": { "url": "$MCP_URL" }
  }
}
JSON
    info "$label: no node/python3 found — wrote minimal config (existing servers backed up as .bak.*)"
  fi

  ok "$label → $cfg"
}

printf '\n  Installing Engram MCP for workspace %s\n\n' "$WORKSPACE"

if [ -n "$DESKTOP_CFG" ]; then
  merge_mcp "$DESKTOP_CFG" "Claude Desktop" || true
fi

merge_mcp "$CURSOR_CFG" "Cursor" || true

if have claude; then
  claude mcp remove engram --scope user >/dev/null 2>&1 || true
  if claude mcp add --scope user --transport http engram "$MCP_URL" >/dev/null 2>&1; then
    ok "Claude Code CLI (user scope)"
  else
    info "Claude Code CLI found but 'claude mcp add' returned non-zero — add manually:"
    info "  claude mcp add --scope user --transport http engram \"$MCP_URL\""
  fi
else
  info "Claude Code CLI not on PATH — skip"
fi

printf '\n  Done. Restart Claude Desktop / Cursor to pick up the new server.\n\n'
