#!/usr/bin/env sh
# Marina installer (Linux / macOS)
# Usage: sh scripts/install.sh [--link] [--skip-adapters] [--include-gpl] [--force-adapters]
set -eu
if ! command -v node >/dev/null 2>&1; then
  echo "Node.js >= 20 is required: https://nodejs.org" >&2
  exit 1
fi
major=$(node --version | sed 's/^v//' | cut -d. -f1)
if [ "$major" -lt 20 ]; then
  echo "Node.js >= 20 required (found $(node --version))" >&2
  exit 1
fi

LINK=0
SKIP_ADAPTERS=0
INCLUDE_GPL=0
FORCE_ADAPTERS=0
for arg in "$@"; do
  case "$arg" in
    --link) LINK=1 ;;
    --skip-adapters) SKIP_ADAPTERS=1 ;;
    --include-gpl) INCLUDE_GPL=1 ;;
    --force-adapters) FORCE_ADAPTERS=1 ;;
    *) echo "Unknown option: $arg" >&2; exit 2 ;;
  esac
done

ROOT=$(cd "$(dirname "$0")/.." && pwd)
cd "$ROOT"
if [ "$LINK" = "1" ]; then
  npm link
else
  tgz=$(npm pack --silent | tail -n 1)
  npm install -g "$tgz"
  rm -f "$tgz"
fi

if [ "$SKIP_ADAPTERS" = "0" ]; then
  echo ""
  echo "Installing MCP adapter dependencies into \$MARINA_HOME/adapters..."
  set -- install-adapters --best-effort
  if [ "$INCLUDE_GPL" = "1" ]; then set -- "$@" --include-gpl; fi
  if [ "$FORCE_ADAPTERS" = "1" ]; then set -- "$@" --force; fi
  if node "$ROOT/bin/marina.js" "$@"; then
    echo "Adapter dependencies installed (permissive external adapters; GPL remains opt-in)."
  else
    echo "Some adapter dependencies could not be installed. Retry later with: marina install-adapters" >&2
  fi
else
  echo ""
  echo "Skipped adapter dependency installation (--skip-adapters). Run: marina install-adapters"
fi

echo ""
echo "Marina installed."
echo "  marina init      # create marina.config.json in your project"
echo "  marina start     # local dashboard http://127.0.0.1:4310"
echo "  marina doctor    # check prerequisites + adapters"
echo "  marina install-adapters --dry-run   # preview adapter dependencies"
