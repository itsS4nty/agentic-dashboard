#!/usr/bin/env bash
# Coordinator for a run already in progress:  RUN=run_x COORD=term_y ./coordinator.sh
set -euo pipefail
ORCA=${ORCA:-orca}
cd "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
: "${RUN:?RUN is missing}" ; : "${COORD:?COORD is missing}"
# Orca mixes Electron log lines in with the JSON: we keep everything from the first brace on.
json() { python3 -c "
import sys, json
t = sys.stdin.read(); i = t.find('{')
d = json.loads(t[i:]) if i >= 0 else {}
print(eval(sys.argv[1]))" "$1"; }

# Coordinator: prints whatever arrives and answers the questions.
while true; do
  BATCH=$("$ORCA" orchestration check --terminal "$COORD" --run "$RUN" --wait --timeout-ms 900000 --json 2>/dev/null || true)
  if [ -z "$BATCH" ] || ! echo "$BATCH" | grep -q '{'; then echo "· No messages. Done."; break; fi

  echo "$BATCH" | python3 - "$RUN" <<'PY'
import json, sys
t = sys.stdin.read(); i = t.find('{')
d = json.loads(t[i:]) if i >= 0 else {}
for m in (d.get('result') or {}).get('messages', []):
    print(f"\n  [{m.get('type','message')}] {m.get('subject','')}")
    if m.get('body'):
        print("  " + m['body'].replace("\n", "\n  "))
    if m.get('type') == 'question':
        print(f"  (id {m.get('id')}) options: {m.get('options')}")
PY

  QUESTION=$(echo "$BATCH" | json "next((m['id'] for m in (d.get('result') or {}).get('messages',[]) if m.get('type')=='question'), '')" 2>/dev/null || true)
  if [ -n "${QUESTION:-}" ]; then
    echo
    if [ -n "${AUTO_ANSWER:-}" ]; then
      ANSWER="$AUTO_ANSWER"
      echo "  Automatic answer: $ANSWER"
    else
      read -r -p "  Coordinator's answer (for example: approve): " ANSWER
    fi
    "$ORCA" orchestration reply --id "$QUESTION" --body "${ANSWER:-approve}" --from "$COORD" --run "$RUN" --json >/dev/null
    echo "  Answered: ${ANSWER:-approve}"
  fi

  DELIVERY=$(echo "$BATCH" | json "(d.get('result') or {}).get('deliveryId','')" 2>/dev/null || true)
  [ -n "${DELIVERY:-}" ] && "$ORCA" orchestration check --terminal "$COORD" --run "$RUN" --ack "$DELIVERY" --json >/dev/null 2>&1 || true

  if [ -f output/3-internal-summary.md ]; then
    echo
    echo "· Done. Results in output/"
    break
  fi
done
