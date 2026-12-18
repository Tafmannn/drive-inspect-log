-- Only after disabling the worker flag and scheduler, with no pending
-- or uncertain dispatches. Preserve history via reviewed export first.
BEGIN;
LOCK TABLE public.invoice_email_outbox IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.invoice_email_outbox WHERE status IN
    ('awaiting_pack','queued','sending','retry_wait','review_required')) THEN
    RAISE EXCEPTION 'Rollback refused: unresolved invoice email requests';
  END IF;
END $$;
DROP TRIGGER IF EXISTS trg_invoice_email_guard ON public.invoices;
DROP TRIGGER IF EXISTS trg_invoice_email_items_guard ON public.invoice_items;
DROP TRIGGER IF EXISTS trg_invoice_email_expenses_guard ON public.invoice_expenses;
DROP FUNCTION IF EXISTS public.invoice_email_guard_invoice();
DROP FUNCTION IF EXISTS public.invoice_email_guard_lines();
DROP FUNCTION IF EXISTS public.enqueue_invoice_email(uuid,uuid,uuid,text,text,text,text[],text[]);
DROP FUNCTION IF EXISTS public.claim_invoice_email(uuid,uuid);
DROP FUNCTION IF EXISTS public.finish_invoice_email(uuid,uuid,text,text,text);
DROP FUNCTION IF EXISTS public.cancel_queued_invoice_email(uuid,uuid);
DROP FUNCTION IF EXISTS public.invoice_email_pack_valid(text,uuid,uuid);
DROP TABLE public.invoice_email_outbox;
COMMIT;
