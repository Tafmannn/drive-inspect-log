-- Roll back only with compatible application code. Existing cancellation history and quotes are retained.
DROP TRIGGER IF EXISTS trg_jobs_guard_cancellation ON public.jobs;
DROP TRIGGER IF EXISTS trg_expenses_cancelled_job ON public.invoice_expenses;
DROP TRIGGER IF EXISTS trg_items_cancelled_job ON public.invoice_items;
DROP TRIGGER IF EXISTS trg_invoices_cancelled_job ON public.invoices;
DROP FUNCTION IF EXISTS public.guard_job_cancellation();
DROP FUNCTION IF EXISTS public.guard_cancelled_job_billing();
