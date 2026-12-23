-- Rollback of 20261219120000_mot_compliance_v2.sql (see docs/mot-compliance-v2/ROLLBACK.md).
-- Turns the MOT gate, incident alerts and the daily refresh off, and removes client access to the
-- MOT RPCs. Deliberately keeps the evidence, lookup-attempt, resolution and alert tables, their data,
-- their append-only guards and jobs.mot_use_category: audit history is never deleted by a rollback.
-- Re-applying the migration restores everything (it is idempotent).
DELETE FROM public.app_settings WHERE key = 'MOT_COMPLIANCE_V2_MODE';
DROP TRIGGER IF EXISTS trg_jobs_mot_gate ON public.jobs;
DROP TRIGGER IF EXISTS trg_jobs_mot_incidents ON public.jobs;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron')
     AND EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'mot-compliance-alerts') THEN
    PERFORM cron.unschedule('mot-compliance-alerts');
  END IF;
END $$;
REVOKE EXECUTE ON FUNCTION public.get_job_mot_compliance(uuid), public.resolve_job_mot_review(uuid,text,text,text,date),
  public.revoke_job_mot_resolution(uuid,text), public.acknowledge_mot_alert(uuid), public.mot_compliance_reconciliation_report(),
  public.mot_compliance_mode() FROM authenticated;
