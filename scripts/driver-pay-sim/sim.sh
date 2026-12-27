#!/usr/bin/env bash
# Pays a simulated fleet through the real database code and compares every penny with a separate calculation.
# Disposable local containers only. See README.md.
set -euo pipefail
HERE=$(cd "$(dirname "$0")" && pwd); ROOT=$(cd "$HERE/../.." && pwd)
export SIM_WORK=${SIM_WORK:-${TMPDIR:-/tmp}/axentra-pay-sim} AXENTRA_DISPOSABLE_DB=YES PGHOST=127.0.0.1 PGPORT=54322 PGUSER=postgres PGDATABASE=postgres PGPASSWORD=postgres
DB=axentra-paysim-db API=axentra-paysim-api BASE=axentra-paysim-base
PG=(-c config_file=/etc/postgresql/postgresql.conf -c max_connections=400 -c shared_buffers=1GB -c max_locks_per_transaction=256 -c cron.launch_active_jobs=off)
# The database cannot reach the internet by name, so nothing it queues can leave this machine.
NET=(--shm-size=1g --dns 127.0.0.1 -p 127.0.0.1:54322:5432)
down() { docker rm -f $DB $API >/dev/null 2>&1 || true; }
ready() { for _ in $(seq 1 90); do psql -X -Atqc "select 1" >/dev/null 2>&1 && return; sleep 1; done; echo "database did not start" >&2; exit 1; }

build() {  # production baseline + every migration, saved as a local image
  down; mkdir -p "$SIM_WORK/clock"
  docker run -d --name $DB "${NET[@]}" -e POSTGRES_PASSWORD=postgres supabase/postgres:17.6.1.178 postgres "${PG[@]}" >/dev/null
  ready; sleep 4; ready
  cd "$ROOT"; bash scripts/env-guard/mark-local-disposable.sh
  PGUSER=supabase_admin psql -X -q -v ON_ERROR_STOP=1 -f scripts/free-tier/platform-shim.sql
  PGUSER=supabase_admin psql -X -q -v ON_ERROR_STOP=1 <<'SQL'
ALTER TABLE auth.users ADD COLUMN IF NOT EXISTS is_sso_user boolean NOT NULL DEFAULT false, ADD COLUMN IF NOT EXISTS deleted_at timestamptz, ADD COLUMN IF NOT EXISTS is_anonymous boolean NOT NULL DEFAULT false, ADD COLUMN IF NOT EXISTS email_confirmed_at timestamptz;
GRANT ALL ON ALL TABLES IN SCHEMA auth TO postgres; GRANT ALL ON SCHEMA auth, storage TO postgres;
ALTER TABLE storage.objects OWNER TO supabase_storage_admin; ALTER TABLE storage.buckets OWNER TO supabase_storage_admin;
GRANT ALL ON storage.objects, storage.buckets TO postgres;
ALTER ROLE authenticator PASSWORD 'postgres';  -- the local API's login
SQL
  bash scripts/free-tier/restore-production-baseline.sh > "$SIM_WORK/build.log" 2>&1 || { tail -20 "$SIM_WORK/build.log" >&2; exit 1; }
  docker commit $DB $BASE >/dev/null; down; echo "built $BASE"
}

up() {  # a fresh copy whose clock the simulation can move
  docker image inspect $BASE >/dev/null 2>&1 || build
  down; mkdir -p "$SIM_WORK/clock"; cd "$SIM_WORK/clock"
  gcc -shared -fPIC -O2 -o libsimclock.so "$HERE/clock.c"; head -c 8 /dev/zero > offset.bin
  printf '%s\n' '#!/bin/sh' 'exec env LD_PRELOAD=/paysim/libsimclock.so "$(readlink -f /nix/var/nix/profiles/default/bin/postgres)" "$@"' > pg.sh; chmod 755 pg.sh libsimclock.so
  docker run -d --name $DB "${NET[@]}" -v "$SIM_WORK/clock:/paysim:ro" --user postgres --entrypoint /paysim/pg.sh $BASE "${PG[@]}" >/dev/null; ready
  docker run -d --name $API --network host -e PGRST_DB_URI="postgres://authenticator:postgres@127.0.0.1:54322/postgres" -e PGRST_DB_SCHEMAS=public -e PGRST_DB_ANON_ROLE=anon \
    -e PGRST_JWT_SECRET=synthetic-disposable-secret-for-local-pay-simulation -e PGRST_DB_POOL=200 -e PGRST_DB_POOL_ACQUISITION_TIMEOUT=30 -e PGRST_DB_MAX_ROWS=1000 \
    -e PGRST_SERVER_HOST=127.0.0.1 -e PGRST_SERVER_PORT=54324 -e PGRST_LOG_LEVEL=error postgrest/postgrest:v13.0.7 >/dev/null
  for _ in $(seq 1 60); do [ "$(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:54324/)" = 200 ] && return; sleep 0.5; done; echo "API did not start" >&2; exit 1
}

case "${1:-}" in
  build) build ;;
  run) up; cd "$HERE"; python3 run.py; python3 compare.py ;;
  mutate) cd "$HERE"; python3 mutate.py ;;
  down) down ;;
  *) echo "usage: sim.sh build | run | mutate | down" >&2; exit 2 ;;
esac
