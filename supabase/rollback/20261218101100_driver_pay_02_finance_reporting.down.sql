DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM driver_pay.opening_balances) OR EXISTS(SELECT 1 FROM driver_pay.issued_statements) OR EXISTS(SELECT 1 FROM driver_pay.finance_closes) THEN
  RAISE EXCEPTION 'DRIVER_PAY_FINANCE_CONTAINS_HISTORY: use forward corrective migration';
 END IF;
END $$;
DROP FUNCTION public.driver_pay_list_finance_closes(uuid);
DROP FUNCTION public.driver_pay_close_finance_period(uuid,date,text,text,uuid);
DROP FUNCTION public.driver_pay_review_finance_close(uuid,date);
DROP FUNCTION driver_pay.close_candidate(uuid,date);
DROP FUNCTION public.driver_pay_reconcile_finance(uuid,uuid);
DROP FUNCTION driver_pay.reconcile_finance(uuid,uuid);
DROP FUNCTION public.driver_pay_finance_export(uuid,date,date);
DROP FUNCTION driver_pay.finance_account_totals(uuid,date,date);
DROP FUNCTION public.driver_pay_list_statements(uuid,uuid);
DROP FUNCTION public.driver_pay_issue_statement(uuid,uuid,uuid);
DROP FUNCTION driver_pay.statement_payload(driver_pay.locked_settlements);
DROP FUNCTION public.driver_pay_list_opening_balances(uuid,uuid);
DROP TRIGGER require_verified_opening ON driver_pay.external_payments;
DROP TRIGGER require_verified_opening ON driver_pay.locked_settlements;
DROP FUNCTION driver_pay.require_opening_balance();
DROP FUNCTION public.driver_pay_verify_opening_balance(uuid,uuid,text,smallint,text,text,text,uuid);
DROP TABLE driver_pay.issued_statements;
DROP TABLE driver_pay.opening_balances;
ALTER TABLE driver_pay.finance_closes DROP COLUMN snapshot;
ALTER TABLE driver_pay.locked_settlements DROP CONSTRAINT locked_settlements_kind_check;
ALTER TABLE driver_pay.locked_settlements ADD CONSTRAINT locked_settlements_kind_check CHECK(kind IN ('regular','urgent_reimbursement','correction'));
ALTER TABLE driver_pay.locked_settlement_lines DROP CONSTRAINT locked_settlement_lines_source_kind_check;
ALTER TABLE driver_pay.locked_settlement_lines ADD CONSTRAINT locked_settlement_lines_source_kind_check CHECK(source_kind IN ('earning','expense','correction'));
CREATE OR REPLACE FUNCTION driver_pay.source_current(p_org uuid,p_kind text,p_id uuid) RETURNS text
LANGUAGE plpgsql STABLE SET search_path='' AS $$
DECLARE st text;
BEGIN
 IF p_kind='earning' THEN SELECT driver_pay.earning_state(e) INTO st FROM driver_pay.earning_events e WHERE e.id=p_id AND e.org_id=p_org;
 ELSIF p_kind='expense' THEN SELECT driver_pay.expense_eligibility(e) INTO st FROM driver_pay.expense_approvals e WHERE e.id=p_id AND e.org_id=p_org;
 ELSIF p_kind='correction' THEN SELECT 'payable' INTO st FROM driver_pay.settlement_corrections e WHERE e.id=p_id AND e.org_id=p_org;
 END IF;
 RETURN coalesce(st,'held:DRIVER_PAY_MISSING_SOURCE');
END $$;
DELETE FROM public.role_permission_templates WHERE permission_key IN ('driver_pay.statements.issue','driver_pay.opening.configure');
DELETE FROM public.permissions_catalog WHERE key IN ('driver_pay.statements.issue','driver_pay.opening.configure');
