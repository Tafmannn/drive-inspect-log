DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM driver_pay.settlement_cutoffs) OR EXISTS(SELECT 1 FROM driver_pay.settlement_periods) OR EXISTS(SELECT 1 FROM driver_pay.settlement_drafts) OR EXISTS(SELECT 1 FROM driver_pay.audit_events WHERE entity_type IN ('settlement_cutoff','settlement_draft')) THEN
  RAISE EXCEPTION 'DRIVER_PAY_SETTLEMENT_CONTAINS_HISTORY: use forward corrective migration';
 END IF;
END $$;
DROP FUNCTION public.driver_pay_list_settlement_drafts(uuid,uuid);
DROP FUNCTION public.driver_pay_prepare_settlement_draft(uuid,uuid,text,date,text,text,uuid);
DROP FUNCTION public.driver_pay_review_settlement_draft(uuid,uuid,text,date);
DROP FUNCTION driver_pay.draft_candidate(uuid,uuid,text,date);
DROP FUNCTION driver_pay.draft_sources(uuid,uuid,date);
DROP FUNCTION driver_pay.draft_expense_exceptions(uuid,uuid,date,date);
DROP FUNCTION driver_pay.draft_expense_sources(uuid,uuid,date);
DROP FUNCTION driver_pay.period_bounds(text,date);
DROP FUNCTION public.driver_pay_set_pilot_cutoff(uuid,uuid,date,text,text,uuid);
DROP TABLE driver_pay.settlement_drafts;
DROP TABLE driver_pay.settlement_periods;
DROP TABLE driver_pay.settlement_cutoffs;
DELETE FROM public.role_permission_templates WHERE permission_key IN ('driver_pay.settlements.view','driver_pay.settlements.prepare','driver_pay.settlements.cutoff');
DELETE FROM public.permissions_catalog WHERE key IN ('driver_pay.settlements.view','driver_pay.settlements.prepare','driver_pay.settlements.cutoff');
