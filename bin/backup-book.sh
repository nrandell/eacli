#!/usr/bin/env bash
# Usage: backup-book.sh <activity> <weekday> [--dry-run]
# Books the next <weekday> class for each profile; already booked counts as success.
# A waiting-list place is a failure, so the unit's OnFailure marker fires.
# --dry-run only lists bookings and checks availability.
set -uo pipefail
cd "$(dirname "$0")/.."
export TZ=Europe/London
activity=$1 weekday=$2 dry=${3:-}
date=$(date -d "next $weekday" +%F)
rounds=3
pause=${EACLI_BACKUP_RETRY_PAUSE:-300}
failed=0

cli() {
  timeout -k 30 "${EACLI_BACKUP_ATTEMPT_TIMEOUT:-8m}" node dist/index.js "$@" --json
}

read -ra pending <<<"${EACLI_BACKUP_PROFILES:-nick hayley}"
for ((round = 1; round <= rounds && ${#pending[@]}; round++)); do
  ((round > 1)) && sleep "$pause"
  retry=()
  for profile in "${pending[@]}"; do
    if [[ $dry == --dry-run ]]; then
      out=$(cli bookings list --profile "$profile" &&
        cli availability list --member "$profile" --activity "$activity" --date "$date")
    else
      out=$(cli book-and-verify --member "$profile" --activity "$activity" --date "$date")
    fi
    status=$?
    printf '%s\n' "$out"
    if ((status == 0)); then
      echo "backup-book OK profile=$profile activity=$activity date=$date $dry"
    elif [[ $out == *'"code":"WAITLISTED"'* ]]; then
      echo "backup-book WAITLISTED profile=$profile activity=$activity date=$date"
      failed=1
    else
      retry+=("$profile")
    fi
  done
  pending=("${retry[@]}")
done
for profile in "${pending[@]}"; do
  echo "backup-book FAILED profile=$profile activity=$activity date=$date"
  failed=1
done
exit $failed
