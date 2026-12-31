#!/usr/bin/env bash
# Local rehearsal of the CI database job WITHOUT the Supabase CLI images:
# disposable Postgres container on 127.0.0.1:54322 + platform shim, then the
# same restore / verify / scenario steps as .github/workflows/free-tier-db.yml.
# Uses Supabase's Postgres at production's version: 20261218020000 needs pg_cron
# and http, which plain postgres:17 does not have. Port 54322 must be free
# (scripts/dev/local-stack.sh stop).
# Destroys and recreates the container "axentra-rehearsal" on every run.
set -euo pipefail
cd "$(dirname "$0")/../.."
docker rm -fv axentra-rehearsal >/dev/null 2>&1 || true
docker run -d --name axentra-rehearsal -e POSTGRES_PASSWORD=postgres -p 127.0.0.1:54322:5432 "${AXENTRA_REHEARSAL_IMAGE:-supabase/postgres:17.6.1.063}" >/dev/null
[[ "${KEEP_REHEARSAL:-}" == 1 ]] || trap 'docker rm -fv axentra-rehearsal >/dev/null 2>&1 || true' EXIT
export AXENTRA_DISPOSABLE_DB=YES PGHOST=127.0.0.1 PGPORT=54322 PGUSER=postgres PGDATABASE=postgres PGPASSWORD=postgres
# The image restarts Postgres once while it initialises, so wait for a steady answer.
steady=0
for _ in $(seq 1 90); do
  if psql -X -Atqc "select 1" >/dev/null 2>&1; then steady=$((steady + 1)); else steady=0; fi
  [[ $steady -ge 3 ]] && break
  sleep 1
done
bash scripts/env-guard/mark-local-disposable.sh
# Clear the image's partial auth/storage skeleton so the shim can build its own,
# and give this throwaway container's postgres role the rights the shim expects.
psql -X -q -U supabase_admin -v ON_ERROR_STOP=1 \
  -c "SET client_min_messages = warning; ALTER ROLE postgres SUPERUSER; DROP SCHEMA IF EXISTS auth CASCADE; DROP SCHEMA IF EXISTS storage CASCADE;"
psql -X -q -v ON_ERROR_STOP=1 -f scripts/free-tier/platform-shim.sql 2>/dev/null
bash scripts/free-tier/restore-production-baseline.sh
node scripts/free-tier/verify-local-db.mjs | tail -3
bash scripts/free-tier/run-local-scenarios.sh
echo "REHEARSAL PASS"
