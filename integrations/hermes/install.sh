#!/bin/bash
# Wire engram-embed into Hermes Agent (idempotent, safe to re-run).
#  1. builds the engram + engram-mcp packages (Hermes runs packages/engram-mcp/dist)
#  2. symlinks ~/.hermes/plugins/engram            -> integrations/hermes/plugin
#              ~/.hermes/plugins/cartisien-engram/start.sh -> integrations/hermes/start.sh
#     (an existing real directory/file is moved to ~/.local/share/engram-embed/backups/<ts>/ first)
#  3. creates ~/.config/engram/hermes.env from the template if missing (chmod 600)
#  4. installs the nightly SQLite -> Qdrant reconcile timer
# Afterwards: kill the engram node process (`pkill -f engram-mcp/dist/server.js`);
# the plugin respawns it. Plugin *Python* changes need `systemctl --user restart hermes-gateway`.
set -euo pipefail

HERE="$(cd "$(dirname "$(readlink -f "$0")")" && pwd)"
REPO="$(cd "$HERE/../.." && pwd)"
PLUGINS="$HOME/.hermes/plugins"
TS="$(date +%Y%m%d-%H%M%S)"
BACKUPS="$HOME/.local/share/engram-embed/backups/$TS"

link() {  # link <target> <linkpath>
  local target="$1" path="$2"
  if [ -L "$path" ] && [ "$(readlink -f "$path")" = "$(readlink -f "$target")" ]; then
    echo "ok    $path"; return
  fi
  if [ -e "$path" ] || [ -L "$path" ]; then
    # Back up OUTSIDE ~/.hermes/plugins: Hermes scans that dir and would load a
    # backup copy as a second memory provider.
    local bak="$BACKUPS/${path#"$HOME"/}"
    mkdir -p "$(dirname "$bak")"
    mv "$path" "$bak"; echo "moved $path -> $bak"
  fi
  mkdir -p "$(dirname "$path")"
  ln -s "$target" "$path"; echo "link  $path -> $target"
}

if [ "${SKIP_BUILD:-0}" != 1 ]; then
  (cd "$REPO/packages/engram" && npm run build --silent)
  (cd "$REPO/packages/engram-mcp" && npm run build --silent)
  echo "built engram + engram-mcp"
fi

link "$HERE/plugin" "$PLUGINS/engram"
link "$HERE/start.sh" "$PLUGINS/cartisien-engram/start.sh"

ENV_FILE="$HOME/.config/engram/hermes.env"
if [ ! -f "$ENV_FILE" ]; then
  mkdir -p "$(dirname "$ENV_FILE")"
  install -m 600 "$HERE/hermes.env.example" "$ENV_FILE"
  echo "created $ENV_FILE — fill in the API keys!"
fi
chmod 600 "$ENV_FILE"

UNITS="$HOME/.config/systemd/user"
mkdir -p "$UNITS"
for u in engram-qdrant-sync.service engram-qdrant-sync.timer; do
  link "$HERE/systemd/$u" "$UNITS/$u"
done
systemctl --user daemon-reload
systemctl --user enable --now engram-qdrant-sync.timer
echo "done."
