DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM driver_pay.expense_approvals) OR EXISTS(SELECT 1 FROM driver_pay.audit_events WHERE entity_type='expense_approval') THEN
  RAISE EXCEPTION 'DRIVER_PAY_EXPENSE_CONTAINS_HISTORY: use forward corrective migration';
 END IF;
END $$;
DROP FUNCTION public.driver_pay_list_expense_reviews(uuid,uuid);
DROP FUNCTION public.driver_pay_approve_expense(uuid,uuid,uuid,text,text,text,uuid);
DROP FUNCTION public.driver_pay_review_expense(uuid,uuid,uuid);
CREATE OR REPLACE FUNCTION driver_pay.draft_expense_sources(p_org_id uuid,p_driver_id uuid,p_end date) RETURNS SETOF jsonb
 LANGUAGE sql STABLE SET search_path='' AS $$ SELECT NULL::jsonb WHERE false $$;
CREATE OR REPLACE FUNCTION driver_pay.draft_expense_exceptions(p_org_id uuid,p_driver_id uuid,p_start date,p_end date) RETURNS SETOF jsonb
 LANGUAGE sql STABLE SET search_path='' AS $$ SELECT NULL::jsonb WHERE false $$;
DROP FUNCTION driver_pay.expense_eligibility(driver_pay.expense_approvals);
DROP FUNCTION driver_pay.expense_candidate(uuid,uuid,uuid);
DROP TABLE driver_pay.expense_approvals;
DELETE FROM public.role_permission_templates WHERE permission_key IN ('driver_pay.expenses.view','driver_pay.expenses.approve');
DELETE FROM public.permissions_catalog WHERE key IN ('driver_pay.expenses.view','driver_pay.expenses.approve');
