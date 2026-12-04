#!/usr/bin/env bash
#
# Sets up a new machine to run these agents.
#
#   ./setup-machine.sh
#
# Installs whatever is missing, registers this folder in Orca and tells you what is left for you to do.
# It does not sign in to your account or change security settings: that is your decision.
set -uo pipefail

FOLDER="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PENDING=()
ok()   { printf '  \033[32m✓\033[0m %s\n' "$1"; }
todo() { printf '  \033[33m•\033[0m %s\n' "$1"; PENDING+=("$1"); }
fail() { printf '  \033[31m✗\033[0m %s\n' "$1"; PENDING+=("$1"); }

echo "Setting up: $FOLDER"
echo

echo "1. Node 22 or later"
if command -v node >/dev/null 2>&1 && [ "$(node -p 'parseInt(process.versions.node)')" -ge 22 ]; then
  ok "node $(node --version)"
else
  if command -v brew >/dev/null 2>&1; then
    echo "   installing…"; brew install node >/dev/null 2>&1 && ok "node $(node --version 2>/dev/null)" || fail "node could not be installed; do it by hand"
  else
    fail "install Node 22+ (or Homebrew) by hand"
  fi
fi

echo "2. Orca"
if command -v orca >/dev/null 2>&1; then
  ok "orca $(orca --version 2>/dev/null | head -1)"
else
  if command -v brew >/dev/null 2>&1; then
    echo "   installing…"; brew install --cask stablyai/orca/orca >/dev/null 2>&1 && ok "Orca installed" || fail "install Orca by hand: brew install --cask stablyai/orca/orca"
  else
    fail "install Homebrew and then Orca"
  fi
fi

echo "3. Codex"
if command -v codex >/dev/null 2>&1; then
  ok "codex $(codex --version 2>/dev/null)"
else
  echo "   installing…"; npm install -g @openai/codex >/dev/null 2>&1 && ok "codex $(codex --version 2>/dev/null)" || fail "install Codex by hand: npm install -g @openai/codex"
fi

echo "4. Codex session"
if command -v codex >/dev/null 2>&1 && codex login status 2>&1 | grep -qi "logged in"; then
  ok "signed in"
else
  todo "sign in yourself: codex login"
fi

echo "5. Orca running"
if command -v orca >/dev/null 2>&1; then
  orca status --json >/dev/null 2>&1 || orca open >/dev/null 2>&1
  for _ in $(seq 1 20); do orca status --json 2>/dev/null | grep -q '"state": "ready"' && break; sleep 2; done
  if orca status --json 2>/dev/null | grep -q '"state": "ready"'; then ok "Orca responds"; else todo "open Orca and finish its welcome screen"; fi
fi

echo "6. This folder registered in Orca"
if command -v orca >/dev/null 2>&1 && orca status --json >/dev/null 2>&1; then
  # Only if the folder is not already inside a repository: Orca works better with one.
  git -C "$FOLDER" rev-parse --show-toplevel >/dev/null 2>&1 || git -C "$FOLDER" init -q 2>/dev/null
  if orca repo list 2>/dev/null | grep -qF "$FOLDER"; then
    ok "already registered"
  else
    orca repo add --path "$FOLDER" --json >/dev/null 2>&1 && ok "registered" || todo "register it: orca repo add --path \"$FOLDER\""
  fi
fi

echo "7. Codex argument in Orca"
SETTINGS="$HOME/Library/Application Support/orca/profiles/local-default/orca-data.json"
if [ -f "$SETTINGS" ] && python3 -c "
import json,sys
a=json.load(open(sys.argv[1]))['settings']['agentDefaultArgs']
sys.exit(0 if 'bypass' in (a.get('codex') or '') else 1)" "$SETTINGS" 2>/dev/null; then
  ok "Codex starts without a sandbox (it can talk to Orca)"
else
  todo "in Orca, Settings → Agents → Codex, enter: --dangerously-bypass-approvals-and-sandbox"
fi

echo "8. Billing database"
if command -v docker >/dev/null 2>&1 && docker info >/dev/null 2>&1; then
  if docker ps --format '{{.Names}}' 2>/dev/null | grep -q '^billing-demo$'; then
    ok "container running"
  else
    echo "   starting…"
    (cd "$FOLDER/db" && docker compose up -d >/dev/null 2>&1) && ok "container started (port 5434)" || todo "start it: cd db && docker compose up -d"
  fi
else
  todo "start Docker and then: cd db && docker compose up -d"
fi

echo "9. Database connector for the agent"
CODEX_CFG="$HOME/.codex/config.toml"
if [ -f "$CODEX_CFG" ] && grep -q "mcp_servers.billing" "$CODEX_CFG"; then
  ok "connector registered in Codex"
else
  todo "add to ~/.codex/config.toml the [mcp_servers.billing] block shown in the README"
fi

echo
if [ ${#PENDING[@]} -eq 0 ]; then
  echo "All set. Open an agent tab in Orca and paste in the contents of agents/00-coordinator.md"
else
  echo "Still for you to do:"
  for p in "${PENDING[@]}"; do echo "  - $p"; done
fi
