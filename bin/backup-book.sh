#!/usr/bin/env bash
# Usage: backup-book.sh <activity> <weekday> [--dry-run]
# Books the next <weekday> class for each profile; already booked counts as success.
# --dry-run only lists bookings and checks availability.
set -uo pipefail
cd "$(dirname "$0")/.."
export TZ=Europe/London
activity=$1 weekday=$2 dry=${3:-}
date=$(date -d "next $weekday" +%F)
failed=0
for profile in ${EACLI_BACKUP_PROFILES:-nick hayley}; do
  ok=0
  for attempt in 1 2 3; do
    if [[ $dry == --dry-run ]]; then
      node dist/index.js bookings list --profile "$profile" --json &&
        node dist/index.js availability list --member "$profile" --activity "$activity" --date "$date" --json && ok=1
    else
      node dist/index.js book-and-verify --member "$profile" --activity "$activity" --date "$date" --json && ok=1
    fi
    ((ok)) && break
    ((attempt < 3)) && sleep 300
  done
  if ((ok)); then
    echo "backup-book OK profile=$profile activity=$activity date=$date $dry"
  else
    echo "backup-book FAILED profile=$profile activity=$activity date=$date"
    failed=1
  fi
done
exit $failed
