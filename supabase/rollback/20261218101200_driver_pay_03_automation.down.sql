-- Preserve configured pilot and scheduled draft history.
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM driver_pay.automation_settings) OR EXISTS(SELECT 1 FROM driver_pay.settlement_drafts WHERE created_by IS NULL) OR EXISTS(SELECT 1 FROM driver_pay.settlement_periods WHERE created_by IS NULL) THEN
  RAISE EXCEPTION 'DRIVER_PAY_AUTOMATION_HISTORY_REQUIRES_FORWARD_FIX';
 END IF;
 IF EXISTS(SELECT 1 FROM cron.job WHERE jobname='driver-pay-draft-scheduler') THEN PERFORM cron.unschedule('driver-pay-draft-scheduler'); END IF;
END $$;
DROP FUNCTION IF EXISTS public.driver_pay_review_inbox(uuid);
DROP FUNCTION IF EXISTS public.driver_pay_list_automation(uuid);
DROP FUNCTION IF EXISTS driver_pay.run_draft_scheduler();
DROP FUNCTION IF EXISTS driver_pay.prepare_scheduled_draft(driver_pay.automation_settings);
DROP FUNCTION IF EXISTS public.driver_pay_configure_automation(uuid,uuid,boolean,text,date,integer,text,uuid);
DROP TABLE IF EXISTS driver_pay.automation_health;
DROP TABLE IF EXISTS driver_pay.automation_settings;
ALTER TABLE driver_pay.settlement_periods ALTER COLUMN created_by SET NOT NULL;
ALTER TABLE driver_pay.settlement_drafts ALTER COLUMN created_by SET NOT NULL;
DELETE FROM public.role_permission_templates WHERE permission_key IN ('driver_pay.automation.view','driver_pay.automation.configure');
DELETE FROM public.permissions_catalog WHERE key IN ('driver_pay.automation.view','driver_pay.automation.configure');
