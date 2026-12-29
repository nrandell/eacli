#!/bin/bash
# book-with-retry.sh - Robust booking wrapper for eacli
# Usage: book-with-retry.sh --member "Nick Randell" --activity "combat" --date "next sunday"

set -euo pipefail

MEMBER=""
ACTIVITY=""
DATE=""

while [[ $# -gt 0 ]]; do
  case $1 in
    --member) MEMBER="$2"; shift 2 ;;
    --activity) ACTIVITY="$2"; shift 2 ;;
    --date) DATE="$2"; shift 2 ;;
    *) echo "Unknown option: $1"; exit 1 ;;
  esac
done

if [[ -z "$MEMBER" || -z "$ACTIVITY" || -z "$DATE" ]]; then
  echo "Usage: $0 --member <name> --activity <combat|hiit> --date <date>"
  exit 1
fi

echo "=== Booking $MEMBER for $ACTIVITY on $DATE ==="

for attempt in 1 2; do
  echo "[Attempt $attempt/2]"
  result=$(cd ~/eacli && node dist/index.js book --member "$MEMBER" --activity "$ACTIVITY" --date "$DATE" --json 2>&1 || echo '{"error":"command_failed"}')
  echo "$result"

  if echo "$result" | grep -q '"status":"confirmed"'; then
    echo "${MEMBER%% *}_SUCCESS"
    exit 0
  fi

  if [ $attempt -eq 2 ]; then
    echo "${MEMBER%% *}_FAILED:$result"
    exit 1
  fi

  echo "Retrying in 8s..."
  sleep 8
done
