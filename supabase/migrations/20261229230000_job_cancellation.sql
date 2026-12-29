-- A cancelled booking retains its quote and actual costs. Serialise against
-- both invoice routes using the one-live-invoice lock, including stale drafts.
CREATE OR REPLACE FUNCTION public.guard_cancelled_job_billing()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  target uuid := NEW.job_id;
  expense_job uuid;
BEGIN
  IF TG_TABLE_NAME = 'invoices' THEN
    IF NEW.status = 'cancelled' OR coalesce(NEW.document_type,'invoice') <> 'invoice' THEN RETURN NEW; END IF;
  ELSIF NEW.voided THEN
    RETURN NEW;
  ELSIF TG_TABLE_NAME = 'invoice_expenses' THEN
    SELECT job_id INTO expense_job FROM public.expenses WHERE id = NEW.expense_id;
  END IF;
  FOR target IN SELECT DISTINCT id FROM unnest(ARRAY[NEW.job_id,expense_job]) id WHERE id IS NOT NULL ORDER BY id LOOP
    PERFORM pg_advisory_xact_lock(hashtextextended('invoice-job:' || target::text,0));
    IF EXISTS (SELECT FROM public.jobs WHERE id=target AND status='cancelled') THEN
      RAISE EXCEPTION 'JOB_CANCELLED_NO_CHARGE' USING ERRCODE='23514';
    END IF;
  END LOOP;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.guard_cancelled_job_billing() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS trg_invoices_cancelled_job ON public.invoices;
CREATE TRIGGER trg_invoices_cancelled_job BEFORE INSERT OR UPDATE OF job_id,status,document_type ON public.invoices
  FOR EACH ROW EXECUTE FUNCTION public.guard_cancelled_job_billing();
DROP TRIGGER IF EXISTS trg_items_cancelled_job ON public.invoice_items;
CREATE TRIGGER trg_items_cancelled_job BEFORE INSERT OR UPDATE OF job_id,invoice_id,voided ON public.invoice_items
  FOR EACH ROW EXECUTE FUNCTION public.guard_cancelled_job_billing();
DROP TRIGGER IF EXISTS trg_expenses_cancelled_job ON public.invoice_expenses;
CREATE TRIGGER trg_expenses_cancelled_job BEFORE INSERT OR UPDATE OF job_id,expense_id,invoice_id,voided ON public.invoice_expenses
  FOR EACH ROW EXECUTE FUNCTION public.guard_cancelled_job_billing();

CREATE OR REPLACE FUNCTION public.guard_job_cancellation()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF OLD.status IS NOT DISTINCT FROM NEW.status THEN RETURN NEW; END IF;
  IF OLD.status='cancelled' THEN
    -- A queued inspection must never silently resume a cancelled run.
    IF NOT (coalesce(public.is_super_admin(),false) OR
      (public.is_admin_or_super_admin() AND
       ((NEW.status='ready_for_pickup' AND NEW.current_run_id IS DISTINCT FROM OLD.current_run_id)
         OR (NEW.status='archived' AND NEW.is_hidden)))) IS TRUE THEN
      RAISE EXCEPTION 'REOPEN_CANCELLED_JOB_FIRST' USING ERRCODE='23514';
    END IF;
    NEW.cancellation_reason := NULL;
  END IF;
  IF NEW.status <> 'cancelled' THEN RETURN NEW; END IF;
  IF auth.uid() IS NULL OR public.is_admin_or_super_admin() IS NOT TRUE THEN
    RAISE EXCEPTION 'ADMIN_OR_SUPER_ADMIN_ONLY' USING ERRCODE='42501';
  END IF;
  -- Super-admin status corrections have their own mandatory reason and audit record.
  IF NEW.cancellation_reason IS DISTINCT FROM OLD.cancellation_reason OR public.is_super_admin() IS NOT TRUE THEN
    IF OLD.status NOT IN ('draft','incomplete','new','pending','ready_for_pickup','assigned','pickup_in_progress')
       OR OLD.has_pickup_inspection OR OLD.has_delivery_inspection OR OLD.is_hidden THEN
      RAISE EXCEPTION 'CANCELLATION_AFTER_COLLECTION' USING ERRCODE='23514';
    END IF;
    IF coalesce(NEW.cancellation_reason,'') !~ '^Cancelled by (Axentra|Client)($| — )' THEN
      RAISE EXCEPTION 'CANCELLATION_SOURCE_REQUIRED' USING ERRCODE='23514';
    END IF;
    INSERT INTO public.job_activity_log(job_id,org_id,action,from_status,to_status,notes)
      VALUES (OLD.id,OLD.org_id,'admin_status_change',OLD.status,'cancelled',NEW.cancellation_reason);
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('invoice-job:' || OLD.id::text,0));
  IF EXISTS (SELECT FROM public.invoices WHERE job_id=OLD.id AND status <> 'cancelled' AND coalesce(document_type,'invoice')='invoice')
     OR EXISTS (SELECT FROM public.invoice_items WHERE job_id=OLD.id AND NOT voided)
     OR EXISTS (SELECT FROM public.invoice_expenses WHERE job_id=OLD.id AND NOT voided) THEN
    RAISE EXCEPTION 'JOB_ON_LIVE_INVOICE' USING ERRCODE='23514';
  END IF;
  UPDATE public.job_abort_requests SET status='superseded',resolved_at=now(),resolved_by=auth.uid()
    WHERE job_id=OLD.id AND status='pending';
  UPDATE public.qr_confirmations SET expires_at=now()
    WHERE job_id=OLD.id AND confirmed_at IS NULL AND expires_at>now();
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.guard_job_cancellation() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS trg_jobs_guard_cancellation ON public.jobs;
CREATE TRIGGER trg_jobs_guard_cancellation BEFORE UPDATE OF status ON public.jobs
  FOR EACH ROW EXECUTE FUNCTION public.guard_job_cancellation();
