-- Stops the invoice email fallback scheduler. Set
-- INVOICE_BACKGROUND_EMAIL_ENABLED=false first if the queue must stop too.
-- Leaves pg_cron and http installed; other jobs may use them.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'invoice-email-outbox'
             AND command = 'select invoice_worker_private.run_invoice_email_worker();') THEN
    PERFORM cron.unschedule('invoice-email-outbox');
  END IF;
END $$;
DROP FUNCTION IF EXISTS invoice_worker_private.run_invoice_email_worker();
