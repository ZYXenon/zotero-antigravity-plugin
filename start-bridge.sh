#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

if ! command -v node >/dev/null 2>&1; then
  echo "[ERROR] Node.js not found. Please install Node.js 20+." >&2
  exit 1
fi

BRIDGE_SCRIPT="${SCRIPT_DIR}/bridge/server.mjs"
if [[ ! -f "${BRIDGE_SCRIPT}" && -n "${ZOTERO_ANTIGRAVITY_HOME:-}" ]]; then
  BRIDGE_SCRIPT="${ZOTERO_ANTIGRAVITY_HOME}/bridge/server.mjs"
fi

if [[ ! -f "${BRIDGE_SCRIPT}" ]]; then
  echo "[ERROR] Cannot find bridge/server.mjs." >&2
  echo "Run this script from the repository root, or set ZOTERO_ANTIGRAVITY_HOME to the repo directory." >&2
  exit 1
fi

HOST="${HOST:-127.0.0.1}"
PORT="${PORT:-23199}"
echo "Starting Zotero Antigravity Bridge on http://${HOST}:${PORT} ..."
echo "Script: ${BRIDGE_SCRIPT}"
exec node "${BRIDGE_SCRIPT}"
