# MOT Compliance V2 — rollback

The release is additive. Nothing existing is altered or deleted, apart from three things:
- a new `jobs.mot_use_category` column (default `standard`)
- two new triggers on `jobs`
- the `vehicle-lookup` function writing evidence

Choose the lightest step that fixes the problem.

## 1. Stop blocking (seconds, no deploy)
Enforcement is a single setting. Shadow mode records alerts and blocks nothing.
```sql
-- super admin (audited app_settings write)
UPDATE public.app_settings SET value = '"shadow"'::jsonb WHERE key = 'MOT_COMPLIANCE_V2_MODE';
```
If the setting is missing or holds any value other than exactly `"enforce"`, the mode is shadow.

## 2. Remove the database gate entirely (keeps all evidence and audit)
```sql
DROP TRIGGER IF EXISTS trg_jobs_mot_gate ON public.jobs;
DROP TRIGGER IF EXISTS trg_jobs_mot_incidents ON public.jobs;
SELECT cron.unschedule('mot-compliance-alerts') WHERE EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'mot-compliance-alerts');
```
To restore the gate, re-run the trigger and cron sections of
`supabase/migrations/20261219120000_mot_compliance_v2.sql`. Every statement is idempotent.

The full scripted rollback lives in `supabase/rollback/` and runs newest first:
`20261219130000_…delivery_arrival.down.sql`, then `20261219120200_…review_fixes.down.sql`, then `20261219120100_…search_path.down.sql`, then
`20261219120000_mot_compliance_v2.down.sql`. It also revokes client access to the MOT RPCs. It keeps
every table, row, append-only guard and `jobs.mot_use_category`. To restore, re-apply the four
migrations in order. This round trip passes the full MOT SQL test locally.

## 3. Front end / Edge Function
- Front end: revert the release commit on `main`. The UI tolerates the tables being absent: Attention Center MOT alerts read empty, and the admin panel shows a load error.
- `vehicle-lookup`: redeploy the previous version. The new version still returns every previous field. Evidence writes are best-effort: if one fails, the lookup is still served with `compliance: null`.

## Never do
- Never delete or update `vehicle_mot_evidence`, `vehicle_mot_lookup_attempts` or `mot_compliance_resolutions` rows. They are the audit trail, and triggers refuse it, including for the service role.
- Never drop the tables during a rollback. Leaving them costs nothing.

## Verification after rollback
```sql
SELECT public.mot_compliance_mode();                                       -- 'shadow'
SELECT tgname FROM pg_trigger WHERE tgrelid = 'public.jobs'::regclass AND tgname LIKE 'trg_jobs_mot%';  -- none after step 2
```
