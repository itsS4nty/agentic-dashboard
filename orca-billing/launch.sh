#!/usr/bin/env bash
#
# The three billing agents with Orca's orchestration (Codex).
#
#   ./launch.sh
#
# Creates a run, three tasks chained by dependencies and a decision gate that blocks the last one:
# without a person's go-ahead no notice is drafted. Each agent starts as a supervised Orca worker,
# receives its task and reports when it finishes (`worker_done`).
#
# Requirements: Codex installed and signed in (`codex login`), and in Orca, Settings → Agents,
# the Codex argument "--dangerously-bypass-approvals-and-sandbox". Without it the agent cannot
# reply to Orca from inside its sandbox.
#
# With AUTO_ANSWER="approve" the decision is made automatically (useful for testing with nobody there).
set -euo pipefail

ORCA=${ORCA:-orca}
AGENT=${AGENT:-codex}
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$ROOT"
mkdir -p output/3-notices output/mailbox

# Orca mixes Electron log lines in with the JSON: we keep everything from the first brace on.
json() { python3 -c "
import sys, json
t = sys.stdin.read(); i = t.find('{')
d = json.loads(t[i:]) if i >= 0 else {}
print(eval(sys.argv[1]))" "$1"; }

echo "· Checking Orca…"
"$ORCA" status --json >/dev/null

COORD=$("$ORCA" terminal create --worktree current --title "Coordinator" --json | json "d['result']['terminal']['handle']")
RUN=$("$ORCA" orchestration run-create \
  --objective "Review of the September 2026 invoices" \
  --from "$COORD" --json | json "d['result']['run']['id']")
echo "· Run $RUN"

# Orca tabs open at the root of the repository, so each agent is given its folder.
spec() { printf 'Your working folder is %s: move to it before anything else.\n\n%s' "$ROOT" "$(cat "$1")"; }

task() { # <instructions file> <title> [deps json]
  if [ -n "${3:-}" ]; then
    "$ORCA" orchestration task-create --spec "$(spec "$1")" --task-title "$2" --display-name "$2" \
      --deps "$3" --from "$COORD" --run "$RUN" --json | json "d['result']['task']['id']"
  else
    "$ORCA" orchestration task-create --spec "$(spec "$1")" --task-title "$2" --display-name "$2" \
      --from "$COORD" --run "$RUN" --json | json "d['result']['task']['id']"
  fi
}
T1=$(task agents/01-detector.md "1 · Detector")
T2=$(task agents/02-analyst.md "2 · Analyst" "[\"$T1\"]")
T3=$(task agents/03-writer.md "3 · Writer" "[\"$T2\"]")
echo "· Tasks: $T1 → $T2 → $T3"

# The decision gate blocks the Writer until a person resolves it.
GATE=$("$ORCA" orchestration gate-create --task "$T3" \
  --question "Draft the customer notices?" \
  --options '["approve","drafts only","cancel"]' \
  --from "$COORD" --json | json "d['result']['gate']['id']")
echo "· Decision gate $GATE on the Writer's task"

start_worker() { # <task_id>
  "$ORCA" orchestration worker-start --task "$1" --worktree current --agent "$AGENT" \
    --timeout-ms 180000 --from "$COORD" --run "$RUN" --json | json "d['result']['state']"
}
echo "· Starting the Detector ($(start_worker "$T1")). Watch it in Orca."
echo

while true; do
  BATCH=$("$ORCA" orchestration check --terminal "$COORD" --run "$RUN" --wait \
    --types "worker_done,escalation,question" --timeout-ms 900000 --json 2>/dev/null || true)
  if [ -z "$BATCH" ] || ! echo "$BATCH" | grep -q '{'; then echo "· No messages. Done."; break; fi

  echo "$BATCH" | python3 - <<'PY'
import json, sys
t = sys.stdin.read(); i = t.find('{')
d = json.loads(t[i:]) if i >= 0 else {}
for m in (d.get('result') or {}).get('messages', []):
    p = m.get('payload')
    p = json.loads(p) if isinstance(p, str) else (p or {})
    print(f"\n  [{m.get('type')} · {p.get('outcome', '')}] {m.get('subject', '')}")
    if m.get('body'):
        print("  " + m['body'].replace("\n", "\n  "))
PY

  TASKS=$(echo "$BATCH" | json "' '.join((json.loads(m['payload']) if isinstance(m.get('payload'), str) else (m.get('payload') or {})).get('taskId','') for m in (d.get('result') or {}).get('messages', []))")

  case "$TASKS" in
    *"$T1"*)
      echo; echo "· Starting the Analyst ($(start_worker "$T2"))."
      ;;
    *"$T2"*)
      echo
      python3 - <<'PY'
import json
d = json.load(open('output/2-assessment.json'))
rows = [x for x in d.get('assessment', []) if x.get('verdict') == 'confirmed']
print(f"  Assessment: {len(rows)} confirmed findings, €{d.get('totalEur')} at stake")
for x in rows:
    print(f"    · {x.get('customer')} · {x.get('invoice')} · {x.get('action')} · €{x.get('impactEur')}")
PY
      echo
      if [ -n "${AUTO_ANSWER:-}" ]; then
        DECISION="$AUTO_ANSWER"; echo "  Automatic decision: $DECISION"
      else
        read -r -p "  Draft the notices? (approve / drafts only / cancel): " DECISION
      fi
      DECISION="${DECISION:-approve}"
      "$ORCA" orchestration gate-resolve --id "$GATE" --resolution "$DECISION" --from "$COORD" --json >/dev/null
      printf '%s\n' "$DECISION" > output/mailbox/approval.txt
      echo "· Gate resolved: $DECISION. Starting the Writer ($(start_worker "$T3"))."
      ;;
    *"$T3"*)
      echo; echo "· Done. Results in output/"
      break
      ;;
  esac

  DELIVERY=$(echo "$BATCH" | json "(d.get('result') or {}).get('deliveryId','')")
  [ -n "${DELIVERY:-}" ] && "$ORCA" orchestration check --terminal "$COORD" --run "$RUN" --ack "$DELIVERY" --json >/dev/null 2>&1 || true
done
