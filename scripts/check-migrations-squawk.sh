#!/usr/bin/env bash
# Advisory Squawk review of the migrations changed between two commits.
# Usage: bash scripts/check-migrations-squawk.sh [base] [head]
# Findings are reported but never fail; failing to run Squawk at all does.
set -euo pipefail

base="${1:-origin/main}"
head="${2:-HEAD}"
squawk="squawk-cli@2.77.0"
summary="${GITHUB_STEP_SUMMARY:-/dev/null}"

# Own assignment so a bad commit range stops the script.
changed="$(git diff --name-only --diff-filter=AMR "$base...$head" -- 'supabase/migrations/*.sql')"
if [ -z "$changed" ]; then
  echo "Squawk: no migrations changed." | tee -a "$summary"
  exit 0
fi
mapfile -t files <<<"$changed"

npx -y "$squawk" --version

# Timeout and integer-size rules are off: they fire on nearly every migration.
if output="$(npx -y "$squawk" --reporter=gcc \
  --exclude=require-statement-timeout,require-lock-timeout,prefer-bigint-over-int,prefer-bigint-over-smallint \
  "${files[@]}" 2>&1)"; then
  echo "Squawk: no concerns in ${#files[@]} changed migration(s)." | tee -a "$summary"
  exit 0
fi

echo "$output"
if [ "${GITHUB_ACTIONS:-}" = "true" ]; then
  echo "::warning title=Squawk::Review the migration advice in this job's log. It does not block the PR."
fi
{
  echo "### Squawk migration advice (does not block)"
  echo "CREATE INDEX CONCURRENTLY cannot run inside a transaction, so check how the migration is applied before following that advice."
  echo '```'
  echo "$output"
  echo '```'
} >>"$summary"
