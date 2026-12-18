#!/usr/bin/env bash
# Live smoke test. Usage: scripts/smoke.sh https://your-deployment.vercel.app
# Checks: the page opens without a login, the demo case returns eligible with D1, D3, D5,
# and malformed JSON still returns HTTP 200 with a valid body.
set -u

BASE="${1:-${PROOFLINE_URL:-}}"
if [ -z "$BASE" ]; then
  echo "usage: $0 <base-url>" >&2
  exit 2
fi
BASE="${BASE%/}"
API="$BASE/api/context-war"
fail=0

check() { # name, condition-result (0 = pass), detail
  if [ "$2" -eq 0 ]; then echo "PASS  $1  $3"; else echo "FAIL  $1  $3"; fail=1; fi
}

# 1. Page opens with no login (deployment protection answers 401 or redirects to vercel.com/login)
code=$(curl -s -o /dev/null -w '%{http_code}' "$BASE/")
check "page opens without login" "$([ "$code" = "200" ]; echo $?)" "GET / -> HTTP $code"

# 2. Demo case
DEMO='{"case_id":"C-001","question":"Does Asha qualify for the Nexa drive?","documents":[{"id":"D1","text":"Nexa requires a CGPA of at least 7.0 and zero active backlogs."},{"id":"D2","text":"Draft policy: Nexa requires a CGPA of at least 7.5."},{"id":"D3","text":"Official record: Asha, CGPA 7.2."},{"id":"D5","text":"Official record: Asha has no active backlogs."}]}'
start=$(date +%s%N 2>/dev/null || echo 0)
out=$(curl -s -w '\n%{http_code}' -X POST "$API" -H 'Content-Type: application/json' -d "$DEMO")
end=$(date +%s%N 2>/dev/null || echo 0)
code=$(printf '%s' "$out" | tail -n1)
body=$(printf '%s' "$out" | sed '$d')
ids=$(printf '%s' "$body" | grep -o '"D[0-9]*"' | tr -d '"' | sort | tr '\n' ' ')
ok=1
if [ "$code" = "200" ] && printf '%s' "$body" | grep -q '"decision":"eligible"' && [ "$ids" = "D1 D3 D5 " ]; then ok=0; fi
ms=$(( (end - start) / 1000000 ))
check "demo case" "$ok" "HTTP $code ${ms}ms $body"

# Response time: maxDuration is 30 s; the model chain has a 20 s deadline. Require the demo well inside it.
LIMIT_MS=${SMOKE_LIMIT_MS:-10000}
check "response time" "$([ "$ms" -gt 0 ] && [ "$ms" -lt "$LIMIT_MS" ]; echo $?)" "${ms}ms (limit ${LIMIT_MS}ms, maxDuration 30000ms)"

# 3. Malformed JSON still returns a valid body
out=$(curl -s -w '\n%{http_code}' -X POST "$API" -H 'Content-Type: application/json' -d '{"case_id": "C-001", "documents": [ {"id": ')
code=$(printf '%s' "$out" | tail -n1)
body=$(printf '%s' "$out" | sed '$d')
ok=1
if [ "$code" = "200" ] && printf '%s' "$body" | grep -Eq '"decision":"(eligible|ineligible|insufficient_info)"' && printf '%s' "$body" | grep -q '"evidence":\["'; then ok=0; fi
check "malformed JSON" "$ok" "HTTP $code $body"

if [ "$fail" -eq 0 ]; then echo "SMOKE PASS ($BASE)"; else echo "SMOKE FAIL ($BASE)"; fi
exit "$fail"
