-- Removes the Movex import. Jobs, prices and invoices it already created stay as they are.
BEGIN;
DROP FUNCTION IF EXISTS public.movex_import_accepted(uuid, jsonb), public.movex_import_cancelled(uuid, text, timestamptz),
  public.movex_import_invoice(uuid, jsonb), public.movex_intake_seen(uuid), public.movex_save_settings(uuid, numeric, numeric),
  public.movex_new_intake_key(), public.movex_stop_intake(), public.movex_link_job(uuid, uuid, uuid),
  public.movex_save_draft(uuid, jsonb, jsonb, numeric, boolean, timestamptz), public.movex_confirm_invoice(uuid, uuid, uuid),
  public.movex_dismiss_invoice(uuid), public.movex_use_movex_price(uuid);
DROP FUNCTION IF EXISTS axentra_private.movex_try_invoice(uuid, boolean), axentra_private.movex_record_invoice(uuid, boolean),
  axentra_private.movex_candidates(public.movex_jobs, uuid, boolean), axentra_private.movex_new_draft(public.movex_jobs, uuid, boolean),
  axentra_private.movex_set_price(public.movex_jobs, numeric), axentra_private.movex_known_place(uuid, text),
  axentra_private.movex_admin_org(), axentra_private.movex_fees(numeric, numeric, numeric), axentra_private.movex_key(text);
DROP TABLE IF EXISTS public.movex_problems, public.movex_invoices, public.movex_jobs, public.movex_settings;
COMMIT;
