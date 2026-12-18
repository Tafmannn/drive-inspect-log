#!/usr/bin/env bash
# Guarded wrapper for Supabase CLI commands that can change a database
# (Batch 00B, N-02). Use instead of calling `supabase` directly in development:
#
#   scripts/supabase-safe.sh db push            # refused for production/unknown
#   scripts/supabase-safe.sh db reset           # local only (AXENTRA_DISPOSABLE_DB=YES)
#   scripts/supabase-safe.sh migration repair … # same rules as push
#
# The target is resolved from --db-url, --project-ref, or the linked project
# (supabase/.temp/project-ref); --local / no link means the loopback stack.
# Production releases do NOT use this wrapper: .github/workflows/production-release.yml
# links production explicitly behind its own environment approval.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
args=("$@")
joined=" ${*} "
mutating=0
case "$joined" in
  *" db push "*|*" db reset "*|*" migration up "*|*" migration repair "*|*" migration squash "*|*" db seed "*|*" seed "*|*" db execute "*) mutating=1 ;;
esac
if [[ $mutating -eq 0 ]]; then exec supabase "${args[@]}"; fi

db_url=""; ref=""; local_flag=0; linked_flag=0
for ((i=0; i<${#args[@]}; i++)); do
  a="${args[$i]}"
  case "$a" in
    --db-url) db_url="${args[$((i+1))]:-}" ;;
    --db-url=*) db_url="${a#--db-url=}" ;;
    --project-ref) ref="${args[$((i+1))]:-}" ;;
    --project-ref=*) ref="${a#--project-ref=}" ;;
    --local) local_flag=1 ;;
    --linked) linked_flag=1 ;;
  esac
done
linked_ref=""
[[ -f "$ROOT/supabase/.temp/project-ref" ]] && linked_ref="$(tr -d '[:space:]' < "$ROOT/supabase/.temp/project-ref")"

guard_env=(AXENTRA_TARGET_DB_URL="" SUPABASE_DB_URL="" DATABASE_URL="" STAGING_DB_URL="")
if [[ -n "$db_url" ]]; then
  guard_env=(AXENTRA_TARGET_DB_URL="$db_url")
elif [[ -n "$ref" || ( $local_flag -eq 0 && ( $linked_flag -eq 1 || "$joined" == *" db push "* || "$joined" == *" migration "* ) ) ]]; then
  r="${ref:-$linked_ref}"
  if [[ -z "$r" ]]; then echo "REFUSED: no --project-ref/--db-url and no linked project; nothing to verify" >&2; exit 2; fi
  guard_env=(AXENTRA_TARGET_DB_URL="postgresql://postgres@db.${r}.supabase.co:5432/postgres")
else
  guard_env=(AXENTRA_TARGET_DB_URL="" PGHOST="127.0.0.1" PGPORT="${PGPORT:-54322}")
fi
env "${guard_env[@]}" node "$ROOT/scripts/env-guard/target-guard.mjs" --mutation
exec supabase "${args[@]}"
