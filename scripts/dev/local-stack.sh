#!/usr/bin/env bash
# Local Axentra backend: real Supabase sign-in, REST and Storage on this
# computer, with Axentra's schema and synthetic data only.
#
#   scripts/dev/local-stack.sh start    start it (first run also builds the schema and test users)
#   scripts/dev/local-stack.sh status   say what is running and prove its identity
#   scripts/dev/local-stack.sh stop     stop it, keep the local data
#   scripts/dev/local-stack.sh reset    delete the local data (asks first; --yes to skip)
#
# Then run the app against it:  node scripts/dev/app.mjs local
#
# Safety:
#   * Its own project id ("axentra-local") and work folder, so the Supabase CLI
#     is never linked to, or run against, staging or production.
#   * Every write goes through scripts/env-guard/target-guard.mjs, which refuses
#     anything but a loopback database marked "axentra-local-disposable".
#   * It never moves or edits files in supabase/migrations.
#
# Needs: a running Docker, psql, node and the Supabase CLI. Set AXENTRA_SUPABASE_BIN
# if the CLI isn't on PATH, and SUPABASE_INTERNAL_IMAGE_REGISTRY=docker.io if the
# default image registry is blocked or rate limited.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
WORK="$ROOT/supabase/.temp/axentra-local" # git-ignored
SB="${AXENTRA_SUPABASE_BIN:-supabase}"
PG_IMAGE_VERSION="17.6.1.063" # production's version (docs/ai/RELEASE_STATUS.md)
# The app needs Postgres, Auth, REST, Storage and the gateway. The rest is skipped.
SKIP="studio,imgproxy,edge-runtime,logflare,vector,supavisor,mailpit,postgres-meta,realtime"

die() { echo "ERROR: $*" >&2; exit 1; }
need() { command -v "$1" >/dev/null 2>&1 || die "$2"; }

# The only database this script can ever talk to.
export AXENTRA_DISPOSABLE_DB=YES PGHOST=127.0.0.1 PGPORT=54322 PGUSER=postgres PGDATABASE=postgres PGPASSWORD=postgres PGSSLMODE=disable
unset AXENTRA_TARGET_DB_URL SUPABASE_DB_URL DATABASE_URL STAGING_DB_URL SUPABASE_ACCESS_TOKEN SUPABASE_PROJECT_ID

preflight() {
  need docker "Docker is not installed (or not on PATH)."
  docker info >/dev/null 2>&1 || die "Docker is installed but not running. Start it, then try again."
  need psql "psql is missing. On a Mac: brew install libpq, then add it to PATH."
  need node "Node is missing. See .nvmrc for the version."
  need "$SB" "The Supabase CLI is missing. On a Mac: brew install supabase/tap/supabase"
}

running() { [[ -n "$(docker ps -q --filter "name=^supabase_db_axentra-local$" 2>/dev/null)" ]]; }

write_config() {
  mkdir -p "$WORK/supabase/.temp"
  sed 's/^project_id = .*/project_id = "axentra-local"/' "$ROOT/supabase/config.toml" > "$WORK/supabase/config.toml"
  grep -q '^project_id = "axentra-local"$' "$WORK/supabase/config.toml" || die "could not write an isolated local config"
  echo "$PG_IMAGE_VERSION" > "$WORK/supabase/.temp/postgres-version"
}

start() {
  preflight
  if running; then
    echo "Already running."
  else
    write_config
    mkdir -p "$WORK/logs"
    echo "Starting the local stack (the first run downloads images)…"
    # The CLI prints local keys on success, so keep its output in the log.
    "$SB" start --workdir "$WORK" -x "$SKIP" > "$WORK/logs/start.log" 2>&1 \
      || { grep -iE "error|failed|already allocated" "$WORK/logs/start.log" | tail -5 >&2; die "the stack did not start. Full log: $WORK/logs/start.log"; }
  fi
  if [[ "$(psql -X -Atqc "select to_regclass('public.jobs') is not null")" != t ]]; then
    echo "Building the schema (approved baseline, then newer migrations)…"
    bash "$ROOT/scripts/env-guard/mark-local-disposable.sh"
    bash "$ROOT/scripts/free-tier/restore-production-baseline.sh" > "$WORK/logs/schema.log" 2>&1 \
      || { grep -E "ERROR|BLOCKED|REFUSED" "$WORK/logs/schema.log" | tail -5 >&2; die "the schema did not build. Run '$0 reset' before trying again. Full log: $WORK/logs/schema.log"; }
    tail -1 "$WORK/logs/schema.log"
  fi
  seed
  status
}

seed() {
  node "$ROOT/scripts/env-guard/target-guard.mjs" --mutation --verify-live >/dev/null
  local vars
  vars="$("$SB" status --workdir "$WORK" -o env 2>/dev/null | grep -E '^(API_URL|SERVICE_ROLE_KEY)=' | tr -d '"')"
  # shellcheck disable=SC2086 # one NAME=value per line, no spaces in either
  env $vars node "$ROOT/scripts/dev/local-users.mjs"
  psql -X -q -v ON_ERROR_STOP=1 -f "$ROOT/scripts/dev/local-seed.sql" >/dev/null
}

status() {
  need docker "Docker is not installed (or not on PATH)."
  if ! running; then echo "Local stack: not running"; return 3; fi
  # Proves loopback + the disposable marker, not just the port number.
  node "$ROOT/scripts/env-guard/target-guard.mjs" --mutation --verify-live
  psql -X -Atq -F ' ' -c "select 'Postgres', current_setting('server_version')" \
    -c "select 'Migrations recorded:', count(*) from supabase_migrations.schema_migrations" \
    -c "select 'Users:', count(*) from auth.users"
  echo "Local stack: running at http://127.0.0.1:54321"
  echo "Sign in with driver@axentra.test, admin@axentra.test or owner@axentra.test (password: axentra-local-only)"
}

stop() {
  need "$SB" "The Supabase CLI is missing."
  [[ -d "$WORK" ]] || { echo "Local stack: nothing to stop"; return 0; }
  "$SB" stop --workdir "$WORK" >/dev/null 2>&1 || die "could not stop the local stack"
  echo "Local stack: stopped (data kept)"
}

reset() {
  need "$SB" "The Supabase CLI is missing."
  [[ -d "$WORK" ]] || { echo "Local stack: nothing to reset"; return 0; }
  if [[ "${1:-}" != --yes ]]; then
    read -r -p "Delete ALL data in the local Axentra stack on this computer? Type yes: " answer
    [[ "$answer" == yes ]] || { echo "Nothing was deleted."; return 1; }
  fi
  # --workdir limits this to the axentra-local containers and volumes.
  "$SB" stop --workdir "$WORK" --no-backup >/dev/null 2>&1 || die "could not reset the local stack"
  echo "Local stack: stopped and its data deleted"
}

case "${1:-}" in
  start) start ;;
  status) status ;;
  stop) stop ;;
  reset) reset "${2:-}" ;;
  *) sed -n '2,11p' "$0" | sed 's/^# \{0,1\}//'; exit 2 ;;
esac
