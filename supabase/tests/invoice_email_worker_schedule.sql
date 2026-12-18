-- Rollback-only checks for 20261218020000_invoice_email_worker_schedule.
BEGIN;
DO $$
DECLARE n integer;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'invoice-email-outbox'
                 AND schedule = '* * * * *' AND active
                 AND command = 'select invoice_worker_private.run_invoice_email_worker();') THEN
    RAISE EXCEPTION 'scheduler job missing or changed';
  END IF;
  IF position('secret' IN (SELECT command FROM cron.job WHERE jobname = 'invoice-email-outbox')) > 0 THEN
    RAISE EXCEPTION 'cron command must not carry a secret';
  END IF;
  IF has_schema_privilege('anon', 'invoice_worker_private', 'USAGE')
     OR has_schema_privilege('authenticated', 'invoice_worker_private', 'USAGE')
     OR has_schema_privilege('service_role', 'invoice_worker_private', 'USAGE') THEN
    RAISE EXCEPTION 'private worker schema is reachable by an API role';
  END IF;
  IF has_function_privilege('authenticated', 'invoice_worker_private.run_invoice_email_worker()', 'EXECUTE') THEN
    RAISE EXCEPTION 'API role can run the worker';
  END IF;
  -- Inert while unconfigured: no Vault entries, no request, returns 0.
  DELETE FROM vault.secrets WHERE name IN ('invoice_email_project_url','invoice_email_worker_secret');
  n := invoice_worker_private.run_invoice_email_worker();
  IF n <> 0 THEN RAISE EXCEPTION 'unconfigured worker did work'; END IF;
  -- An invalid target is refused before any request is made.
  PERFORM vault.create_secret('http://localhost:54321', 'invoice_email_project_url');
  PERFORM vault.create_secret(repeat('x', 40), 'invoice_email_worker_secret');
  BEGIN
    PERFORM invoice_worker_private.run_invoice_email_worker();
    RAISE EXCEPTION 'invalid target accepted';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'Invoice worker configuration invalid' THEN RAISE; END IF;
  END;
  RAISE NOTICE 'INVOICE EMAIL WORKER SCHEDULE: ALL CHECKS PASSED';
END $$;
ROLLBACK;
