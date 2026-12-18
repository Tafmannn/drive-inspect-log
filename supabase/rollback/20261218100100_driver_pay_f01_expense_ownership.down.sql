-- Rollback of 20261218100100_driver_pay_f01_expense_ownership.sql
-- Restores the pre-00B expense/receipt/storage access rules EXACTLY (including
-- the reassignment weakness) and removes the ownership triggers/helpers.
-- DATA IS PRESERVED: the new expense columns and driver_pay.expense_ownership_events
-- are kept (financial provenance is never deleted by a rollback). Columns stay
-- harmless: ownership_source regains a default so inserts keep working.
-- Apply BEFORE the N-01 rollback (this file depends on driver_pay functions).
DROP TRIGGER IF EXISTS expenses_enforce_ownership ON public.expenses;
DROP TRIGGER IF EXISTS expenses_record_ownership_event ON public.expenses;
DROP FUNCTION IF EXISTS driver_pay.enforce_expense_ownership();
DROP FUNCTION IF EXISTS driver_pay.record_expense_ownership_event();
ALTER TABLE public.expenses ALTER COLUMN ownership_source SET DEFAULT 'legacy_unattributed';

DROP POLICY IF EXISTS expenses_select_scoped ON public.expenses;
DROP POLICY IF EXISTS expenses_insert_scoped ON public.expenses;
DROP POLICY IF EXISTS expenses_update_scoped ON public.expenses;
DROP POLICY IF EXISTS expenses_delete_scoped ON public.expenses;
DROP POLICY IF EXISTS expense_receipts_insert_scoped ON public.expense_receipts;
DROP POLICY IF EXISTS expense_receipts_update_scoped ON public.expense_receipts;
DROP POLICY IF EXISTS expense_receipts_delete_scoped ON public.expense_receipts;
-- Original definitions (verified production baseline, 26 Nov 2026):
CREATE POLICY expense_receipts_delete_scoped ON public.expense_receipts AS PERMISSIVE FOR DELETE TO authenticated USING ((public.is_super_admin() OR (public.is_admin_or_super_admin() AND (EXISTS ( SELECT 1
   FROM public.expenses e
  WHERE ((e.id = expense_receipts.expense_id) AND (e.org_id = public.user_org_id()))))) OR (public.driver_can_access_expense((expense_id)::text) AND (NOT public.expense_is_invoiced(expense_id)))));
CREATE POLICY expense_receipts_insert_scoped ON public.expense_receipts AS PERMISSIVE FOR INSERT TO authenticated WITH CHECK ((public.is_super_admin() OR (public.is_admin_or_super_admin() AND (EXISTS ( SELECT 1
   FROM public.expenses e
  WHERE ((e.id = expense_receipts.expense_id) AND (e.org_id = public.user_org_id()))))) OR public.driver_can_access_expense((expense_id)::text)));
CREATE POLICY expense_receipts_update_scoped ON public.expense_receipts AS PERMISSIVE FOR UPDATE TO authenticated USING ((public.is_super_admin() OR (public.is_admin_or_super_admin() AND (EXISTS ( SELECT 1
   FROM public.expenses e
  WHERE ((e.id = expense_receipts.expense_id) AND (e.org_id = public.user_org_id()))))) OR (public.driver_can_access_expense((expense_id)::text) AND (NOT public.expense_is_invoiced(expense_id))))) WITH CHECK ((public.is_super_admin() OR (public.is_admin_or_super_admin() AND (EXISTS ( SELECT 1
   FROM public.expenses e
  WHERE ((e.id = expense_receipts.expense_id) AND (e.org_id = public.user_org_id()))))) OR public.driver_can_access_expense((expense_id)::text)));
CREATE POLICY expenses_delete_scoped ON public.expenses AS PERMISSIVE FOR DELETE TO authenticated USING ((public.is_super_admin() OR ((org_id = public.user_org_id()) AND (public.is_admin_or_super_admin() OR (public.driver_owns_job(job_id) AND (NOT public.expense_is_invoiced(id)))))));
CREATE POLICY expenses_insert_scoped ON public.expenses AS PERMISSIVE FOR INSERT TO authenticated WITH CHECK ((public.is_super_admin() OR ((org_id = public.user_org_id()) AND (public.is_admin_or_super_admin() OR public.driver_owns_job(job_id)))));
CREATE POLICY expenses_select_scoped ON public.expenses AS PERMISSIVE FOR SELECT TO authenticated USING ((public.is_super_admin() OR ((org_id = public.user_org_id()) AND (public.is_admin_or_super_admin() OR public.driver_owns_job(job_id)))));
CREATE POLICY expenses_update_scoped ON public.expenses AS PERMISSIVE FOR UPDATE TO authenticated USING ((public.is_super_admin() OR ((org_id = public.user_org_id()) AND (public.is_admin_or_super_admin() OR (public.driver_owns_job(job_id) AND (NOT public.expense_is_invoiced(id))))))) WITH CHECK ((public.is_super_admin() OR ((org_id = public.user_org_id()) AND (public.is_admin_or_super_admin() OR public.driver_owns_job(job_id)))));
CREATE OR REPLACE FUNCTION public.driver_can_access_expense(p_expense_id text)
 RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  SELECT EXISTS (
    SELECT 1
    FROM public.expenses e
    WHERE e.id::text = p_expense_id
      AND public.driver_owns_job(e.job_id)
  )
$function$;
DROP POLICY IF EXISTS expense_receipts_delete_org ON storage.objects; CREATE POLICY expense_receipts_delete_org ON storage.objects AS PERMISSIVE FOR DELETE TO authenticated USING (((bucket_id = 'expense-receipts'::text) AND (public.is_super_admin() OR (public.is_admin_or_super_admin() AND (EXISTS ( SELECT 1
   FROM public.expenses e
  WHERE (((e.id)::text = split_part(objects.name, '/'::text, 1)) AND (e.org_id = public.user_org_id()))))) OR public.driver_can_access_expense(split_part(name, '/'::text, 1)))));
DROP POLICY IF EXISTS expense_receipts_insert_org ON storage.objects; CREATE POLICY expense_receipts_insert_org ON storage.objects AS PERMISSIVE FOR INSERT TO authenticated WITH CHECK (((bucket_id = 'expense-receipts'::text) AND (public.is_super_admin() OR (public.is_admin_or_super_admin() AND (EXISTS ( SELECT 1
   FROM public.expenses e
  WHERE (((e.id)::text = split_part(objects.name, '/'::text, 1)) AND (e.org_id = public.user_org_id()))))) OR public.driver_can_access_expense(split_part(name, '/'::text, 1)))));
DROP FUNCTION IF EXISTS public.driver_can_modify_expense_text(text);
DROP FUNCTION IF EXISTS public.driver_can_modify_expense(uuid);
DROP FUNCTION IF EXISTS public.driver_can_read_expense(uuid);
DROP FUNCTION IF EXISTS public.caller_driver_profile_id();
-- Re-grant what the baseline granted (anon/authenticated table privileges).
GRANT ALL ON TABLE public.expenses TO anon;
GRANT ALL ON TABLE public.expense_receipts TO anon;
GRANT TRUNCATE, TRIGGER, REFERENCES ON TABLE public.expenses TO authenticated;
GRANT TRUNCATE, TRIGGER, REFERENCES ON TABLE public.expense_receipts TO authenticated;
