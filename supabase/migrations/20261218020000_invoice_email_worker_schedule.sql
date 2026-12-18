-- Durable fallback scheduler for the invoice email outbox (20261216161000).
--
-- The queue function dispatches each request immediately after it is queued
-- (EdgeRuntime.waitUntil). This job is the durable fallback: it picks up
-- retry_wait rows and reclaims expired leases once a minute.
--
-- Safety properties:
-- * Inert until configured. It does nothing while either Vault entry
--   (invoice_email_project_url, invoice_email_worker_secret) is missing, and
--   the queue function refuses drains (HTTP 403) while
--   INVOICE_BACKGROUND_EMAIL_ENABLED is not "true".
-- * The worker secret is read from Vault at run time. It never appears in the
--   cron command, in this migration or in any log line we emit.
-- * Uses the synchronous http extension in a private schema, not pg_net,
--   whose request and response tables are readable by broad roles.
-- * Does not replace an existing job of the same name (staging keeps its own
--   identity-guarded job).

CREATE EXTENSION IF NOT EXISTS pg_cron;
CREATE SCHEMA IF NOT EXISTS invoice_worker_private;
CREATE EXTENSION IF NOT EXISTS http WITH SCHEMA invoice_worker_private;

REVOKE ALL ON SCHEMA invoice_worker_private FROM PUBLIC;
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon','authenticated','service_role'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON SCHEMA invoice_worker_private FROM %I', r);
      EXECUTE format('REVOKE ALL ON ALL FUNCTIONS IN SCHEMA invoice_worker_private FROM %I', r);
    END IF;
  END LOOP;
END $$;

CREATE OR REPLACE FUNCTION invoice_worker_private.run_invoice_email_worker()
RETURNS integer
LANGUAGE plpgsql
SET search_path = pg_catalog, invoice_worker_private
AS $fn$
DECLARE
  target text;
  worker_secret text;
  response invoice_worker_private.http_response;
  processed integer := 0;
  started timestamptz := clock_timestamp();
BEGIN
  SELECT decrypted_secret INTO target FROM vault.decrypted_secrets WHERE name = 'invoice_email_project_url';
  SELECT decrypted_secret INTO worker_secret FROM vault.decrypted_secrets WHERE name = 'invoice_email_worker_secret';
  -- Not configured yet: stay silent so an unconfigured project logs nothing.
  IF target IS NULL OR worker_secret IS NULL THEN
    RETURN 0;
  END IF;
  IF target !~ '^https://[a-z0-9]{20}\.supabase\.co$' OR length(worker_secret) < 32 THEN
    RAISE EXCEPTION 'Invoice worker configuration invalid';
  END IF;

  PERFORM set_config('http.curlopt_timeout_msec', '45000', true);
  PERFORM set_config('http.curlopt_connecttimeout_msec', '5000', true);
  PERFORM set_config('http.curlopt_followlocation', '0', true);

  -- Each drain claims at most one request. Bound the work per run so a run
  -- finishes well inside the one-minute schedule.
  WHILE processed < 3 AND clock_timestamp() - started < interval '30 seconds' LOOP
    BEGIN
      response := invoice_worker_private.http((
        'POST',
        target || '/functions/v1/invoice-email-queue',
        ARRAY[invoice_worker_private.http_header('x-invoice-worker-secret', worker_secret)],
        'application/json',
        '{"action":"drain"}'
      )::invoice_worker_private.http_request);
    EXCEPTION WHEN OTHERS THEN
      RAISE EXCEPTION 'Invoice worker transport failed';
    END;
    IF response.status IS DISTINCT FROM 200 THEN
      RAISE EXCEPTION 'Invoice worker did not return HTTP 200 (status %)', response.status;
    END IF;
    EXIT WHEN coalesce((response.content::jsonb ->> 'processed')::boolean, false) IS NOT TRUE;
    processed := processed + 1;
  END LOOP;
  RETURN processed;
END
$fn$;

REVOKE ALL ON FUNCTION invoice_worker_private.run_invoice_email_worker() FROM PUBLIC;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'invoice-email-outbox') THEN
    PERFORM cron.schedule(
      'invoice-email-outbox',
      '* * * * *',
      'select invoice_worker_private.run_invoice_email_worker();'
    );
  END IF;
END $$;
