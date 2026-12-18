#!/usr/bin/env bash
# Mark a FRESH loopback database as Axentra's disposable local test database
# (COMMENT ON DATABASE 'axentra-local-disposable'), so target-guard.mjs
# --verify-live can positively identify it before any write.
# Refuses unless: loopback host, AXENTRA_DISPOSABLE_DB=YES, the database does
# not already carry the staging marker, and the migration ledger is empty or
# absent (i.e. a just-started container, never a populated hosted database).
set -euo pipefail
if [[ "${AXENTRA_DISPOSABLE_DB:-}" != YES ]]; then echo "REFUSED: AXENTRA_DISPOSABLE_DB=YES required" >&2; exit 2; fi
case "${PGHOST:-}" in 127.0.0.1|localhost|::1) ;; *) echo "REFUSED: PGHOST must be loopback (got '${PGHOST:-}')" >&2; exit 2;; esac
for v in AXENTRA_TARGET_DB_URL SUPABASE_DB_URL DATABASE_URL STAGING_DB_URL; do
  if [[ -n "${!v:-}" ]]; then echo "REFUSED: $v is set; unset hosted connection strings first" >&2; exit 2; fi
done
marker="$(psql -X -A -t -v ON_ERROR_STOP=1 -c "select coalesce(shobj_description(oid,'pg_database'),'') from pg_database where datname=current_database()")"
if [[ "$marker" == axentra-staging:* || "$marker" == axentra-production:* ]]; then echo "REFUSED: database is marked as staging/production" >&2; exit 2; fi
if [[ "$marker" == axentra-local-disposable ]]; then echo "already marked: axentra-local-disposable"; exit 0; fi
ledger=0
if [[ "$(psql -X -A -t -v ON_ERROR_STOP=1 -c "select to_regclass('supabase_migrations.schema_migrations') is not null")" == t ]]; then
  ledger="$(psql -X -A -t -v ON_ERROR_STOP=1 -c "select count(*) from supabase_migrations.schema_migrations")"
fi
if [[ "$ledger" != 0 ]]; then echo "REFUSED: migration ledger already has $ledger rows; only a fresh container may be marked" >&2; exit 2; fi
psql -X -q -v ON_ERROR_STOP=1 -c "DO \$m\$ BEGIN EXECUTE format('COMMENT ON DATABASE %I IS %L', current_database(), 'axentra-local-disposable'); END \$m\$;"
echo "marked: axentra-local-disposable"
