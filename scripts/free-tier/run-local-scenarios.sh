#!/usr/bin/env bash
set -euo pipefail
if [[ "$AXENTRA_DISPOSABLE_DB" != YES || "$PGHOST" != 127.0.0.1 || "$PGPORT" != 54322 ]]; then
  echo "REFUSED: tests require disposable local Supabase only" >&2
  exit 2
fi
export PGUSER=postgres PGDATABASE=postgres PGPASSWORD=postgres PGSSLMODE=disable
node "$(dirname "$0")/../env-guard/target-guard.mjs" --mutation --verify-live
echo "Invoice lifecycle SQL scenario"
# invoice_lifecycle.test.sql commits its fixtures by design; wrap it so it never
# leaks rows into the scenarios that follow (or into a reused local database).
{ echo "BEGIN;"; cat supabase/tests/invoice_lifecycle.test.sql; echo; echo "ROLLBACK;"; } | psql -X -v ON_ERROR_STOP=1
echo "Invoice email queue SQL scenario (rollback)"
psql -X -v ON_ERROR_STOP=1 -f supabase/tests/invoice_email_outbox.test.sql
echo "Job Workspace tenant acknowledgement SQL scenario (rollback)"
psql -X -v ON_ERROR_STOP=1 -f supabase/tests/job_workspace_attention_scope.sql
echo "Job Workspace deferred correction SQL scenario (rollback)"
psql -X -v ON_ERROR_STOP=1 -f supabase/tests/job_workspace_deferred_correction.sql
echo "Manual booking creation gates SQL scenario (rollback)"
psql -X -v ON_ERROR_STOP=1 -f supabase/tests/manual_job_creation_gates.sql
echo "Driver pay 00B N-01/F-01 security SQL (rollback)"
(cd supabase/tests && psql -X -v ON_ERROR_STOP=1 -f driver_pay_00b_security.sql)
echo "Driver pay 01 agreement security SQL (rollback)"
(cd supabase/tests && psql -X -v ON_ERROR_STOP=1 -f driver_pay_01_agreements.sql)
echo "Driver pay 01 segments and rate locking SQL (rollback)"
(cd supabase/tests && psql -X -v ON_ERROR_STOP=1 -f driver_pay_01_segments.sql)
echo "Driver pay 01 calculation golden vectors"
node scripts/free-tier/driver-pay-calculation-golden.mjs
echo "Driver pay 01 evidence and earnings (rollback)"
(cd supabase/tests && psql -X -v ON_ERROR_STOP=1 -f driver_pay_01_earnings.sql)
echo "Driver pay 05 feature switch (rollback)"
(cd supabase/tests && psql -X -v ON_ERROR_STOP=1 -f driver_pay_05_feature_switch.sql)
echo "Driver pay 05 partial and replacement corrections (rollback)"
(cd supabase/tests && psql -X -v ON_ERROR_STOP=1 -f driver_pay_05_partial_corrections.sql)
echo "Driver pay 05 finance activity alerts (rollback)"
(cd supabase/tests && psql -X -v ON_ERROR_STOP=1 -f driver_pay_05_finance_alerts.sql)
echo "Driver pay 07 agreement drafts, cancel before start and upcoming jobs (rollback)"
(cd supabase/tests && psql -X -v ON_ERROR_STOP=1 -f driver_pay_07_agreement_workflow.sql)
echo "Driver pay 08 subcontractor terms (rollback)"
(cd supabase/tests && psql -X -v ON_ERROR_STOP=1 -f driver_pay_08_subcontractor_terms.sql)
echo "Driver pay 00B rollback + re-apply rehearsal (rollback)"
(cd supabase/tests && psql -X -v ON_ERROR_STOP=1 -f driver_pay_00b_rollback.sql)
(cd supabase/tests && psql -X -v ON_ERROR_STOP=1 -f api_role_ddl_privileges.sql)
echo "MOT Compliance V2 gate, resolution, visibility and alerts SQL (rollback)"
psql -X -v ON_ERROR_STOP=1 -f supabase/tests/mot_compliance_v2.sql
echo "Abort fees and authorization SQL scenario (rollback)"
psql -X -v ON_ERROR_STOP=1 -f supabase/tests/job_abort_workflow.sql
if ls supabase/migrations/*_digital_id_v2.sql >/dev/null 2>&1; then
  if [[ ! -f supabase/tests/digital_id_v2.integration.sql ]]; then
    echo "BLOCKED: Digital ID SQL integration tests missing" >&2
    exit 3
  fi
  echo "Digital ID issuance, revocation and permissions SQL (rollback)"
  psql -X -v ON_ERROR_STOP=1 -f supabase/tests/digital_id_v2.integration.sql
else
  echo "NOT_APPLICABLE: Digital ID migration not in this branch"
fi

# Opt-in full week on this CI-only branch. Never use a hosted database.
if [[ "${GITHUB_HEAD_REF:-}" == "chatgpt/operational-week-ci" || "${AXENTRA_WEEK_TEST:-}" == "YES" ]]; then
  python3 scripts/free-tier/driver-load.py
  python3 scripts/free-tier/pay200.py
fi
