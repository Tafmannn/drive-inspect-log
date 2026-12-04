-- Rollback for 20261127200000_client_self_billing.sql
--
-- Removes the self-billing function, the flag guard trigger and the two columns.
-- Deploy the app version from before self-billing FIRST: the current app reads
-- clients.billing_method and invoices.self_billed.
--
-- PRE-CHECK: this script deletes nothing that holds money records. It refuses to run while
--   * any invoice has self_billed = true. Dropping the column would turn the client's own
--     paid invoices into what look like invoices we raised. Keep the forward migration
--     instead, or use the containment option below.
--   * any client has billing_method = 'self_billed'. Without the column, their jobs come
--     back into Invoice Prep and could be invoiced twice. Set them back to 'we_invoice'
--     on purpose first, once nothing of theirs is waiting to be billed.
--
-- CONTAINMENT ONLY (keeps every record; stops new self-billed invoices being recorded):
--   REVOKE EXECUTE ON FUNCTION public.record_self_billed_invoice(uuid,text,date,date,jsonb,text,text,text)
--     FROM PUBLIC, anon, authenticated;
--   Reapply the forward migration later to restore it.
BEGIN;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns
              WHERE table_schema = 'public' AND table_name = 'invoices' AND column_name = 'self_billed') THEN
    IF EXISTS (SELECT 1 FROM public.invoices WHERE self_billed) THEN
      RAISE EXCEPTION 'Self-billed invoices exist: keep the migration (or revoke record_self_billed_invoice only) rather than drop invoices.self_billed';
    END IF;
  END IF;
  IF EXISTS (SELECT 1 FROM information_schema.columns
              WHERE table_schema = 'public' AND table_name = 'clients' AND column_name = 'billing_method') THEN
    IF EXISTS (SELECT 1 FROM public.clients WHERE billing_method = 'self_billed') THEN
      RAISE EXCEPTION 'Self-billing clients exist: set them back to we_invoice deliberately before rolling back';
    END IF;
  END IF;
END $$;

DROP TRIGGER IF EXISTS trg_invoices_self_billed_flag ON public.invoices;
DROP FUNCTION IF EXISTS public.guard_invoice_self_billed_flag();
DROP FUNCTION IF EXISTS public.record_self_billed_invoice(uuid, text, date, date, jsonb, text, text, text);

ALTER TABLE public.invoices DROP COLUMN IF EXISTS self_billed;
ALTER TABLE public.clients DROP CONSTRAINT IF EXISTS clients_billing_method_check;
ALTER TABLE public.clients DROP COLUMN IF EXISTS billing_method;

COMMIT;
