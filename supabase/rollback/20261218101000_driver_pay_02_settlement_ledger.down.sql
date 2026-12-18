DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM driver_pay.locked_settlements) OR EXISTS(SELECT 1 FROM driver_pay.external_payments) OR EXISTS(SELECT 1 FROM driver_pay.driver_credits) OR EXISTS(SELECT 1 FROM driver_pay.finance_closes) THEN
  RAISE EXCEPTION 'DRIVER_PAY_LEDGER_CONTAINS_HISTORY: use forward corrective migration';
 END IF;
END $$;
DROP FUNCTION public.driver_pay_list_credits(uuid,uuid);
DROP FUNCTION public.driver_pay_list_payments(uuid,uuid);
DROP FUNCTION public.driver_pay_list_locked_settlements(uuid,uuid);
DROP FUNCTION public.driver_pay_approve_correction(uuid,uuid,text,text,text,uuid);
DROP FUNCTION public.driver_pay_review_correction(uuid,uuid);
DROP FUNCTION public.driver_pay_reverse_payment(uuid,uuid,date,text,text,uuid);
DROP FUNCTION public.driver_pay_record_payment(uuid,uuid,text,smallint,text,date,text,jsonb,boolean,boolean,text,uuid);
DROP FUNCTION public.driver_pay_approve_urgent_reimbursement(uuid,uuid,text,text,uuid);
DROP FUNCTION public.driver_pay_review_urgent_reimbursement(uuid,uuid);
DROP FUNCTION public.driver_pay_approve_settlement(uuid,uuid,text,boolean,text,uuid);
DROP FUNCTION public.driver_pay_review_settlement_lock(uuid,uuid);
DROP TRIGGER settlement_draft_lock_guard ON driver_pay.settlement_drafts;
DROP FUNCTION driver_pay.guard_locked_draft();
DROP FUNCTION driver_pay.locked_json(driver_pay.locked_settlements);
DROP FUNCTION driver_pay.correction_candidate(uuid,uuid);
DROP FUNCTION driver_pay.payment_json(driver_pay.external_payments);
DROP FUNCTION driver_pay.parse_positive_minor(text);
DROP FUNCTION driver_pay.payment_reference(text);
DROP FUNCTION driver_pay.urgent_candidate(uuid,uuid);
DROP FUNCTION driver_pay.lock_candidate(uuid,uuid);
DROP FUNCTION driver_pay.apply_lock_credits(driver_pay.locked_settlements);
DROP FUNCTION driver_pay.credit_preview(uuid,uuid,text,integer,numeric);
DROP FUNCTION driver_pay.available_credits(uuid,uuid,text,integer);
DROP FUNCTION driver_pay.settlement_amounts(uuid);
DROP FUNCTION driver_pay.unreversed_hold(uuid);
DROP FUNCTION driver_pay.source_current(uuid,text,uuid);
DROP FUNCTION driver_pay.require_ledger_request(uuid,text);
DROP FUNCTION driver_pay.ledger_open_date(uuid,date);
DROP FUNCTION driver_pay.ledger_lock(uuid,uuid);
DROP TRIGGER settlement_identity_stamp ON driver_pay.locked_settlements;
DROP FUNCTION driver_pay.stamp_settlement_identity();
-- Restore Batch 01 definitions before removing their Batch 02 dependencies.
CREATE OR REPLACE FUNCTION driver_pay.draft_sources(p_org_id uuid,p_driver_id uuid,p_end date) RETURNS SETOF jsonb
LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT jsonb_build_object('kind','earning','source_id',e.id,'source_date',e.period_end,'service_start',e.period_start,
  'approved_at',e.created_at,'cycle',v.settlement_cycle,'currency',e.currency,'currency_exponent',e.currency_exponent,
  'net_minor',e.net_minor::text,'vat_minor',e.vat_minor::text,'gross_minor',e.gross_minor::text,'eligibility',driver_pay.earning_state(e),'event_kind',e.event_kind)
 FROM driver_pay.earning_events e JOIN driver_pay.agreement_versions v ON v.id=e.agreement_version_id AND v.org_id=e.org_id
 WHERE e.org_id=p_org_id AND e.driver_profile_id=p_driver_id AND e.period_end<p_end
 UNION ALL SELECT driver_pay.draft_expense_sources(p_org_id,p_driver_id,p_end)
$$;
CREATE OR REPLACE FUNCTION public.driver_pay_list_settlement_drafts(p_org_id uuid,p_driver_profile_id uuid DEFAULT NULL) RETURNS SETOF jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
BEGIN
 PERFORM driver_pay.require_agreement_org(p_org_id,'driver_pay.settlements.view');
 RETURN QUERY SELECT to_jsonb(d)||jsonb_build_object('period',to_jsonb(p),'status','draft','latest',d.revision=(SELECT max(x.revision) FROM driver_pay.settlement_drafts x WHERE x.period_id=p.id))
 FROM driver_pay.settlement_drafts d JOIN driver_pay.settlement_periods p ON p.id=d.period_id AND p.org_id=d.org_id
 WHERE d.org_id=p_org_id AND (p_driver_profile_id IS NULL OR p.driver_profile_id=p_driver_profile_id) ORDER BY p.starts_on DESC,d.revision DESC,d.id;
END $$;
DROP TABLE driver_pay.credit_allocations;
DROP TABLE driver_pay.driver_credits;
DROP TABLE driver_pay.settlement_corrections;
DROP TABLE driver_pay.payment_reversals;
DROP TABLE driver_pay.payment_allocations;
DROP TABLE driver_pay.external_payments;
DROP TABLE driver_pay.locked_settlement_lines;
DROP TABLE driver_pay.locked_settlements;
DROP TABLE driver_pay.finance_closes;
DELETE FROM public.role_permission_templates WHERE permission_key IN ('driver_pay.settlements.approve','driver_pay.payments.view','driver_pay.payments.record','driver_pay.payments.reverse','driver_pay.settlements.correct','driver_pay.finance.export','driver_pay.finance.close');
DELETE FROM public.permissions_catalog WHERE key IN ('driver_pay.settlements.approve','driver_pay.payments.view','driver_pay.payments.record','driver_pay.payments.reverse','driver_pay.settlements.correct','driver_pay.finance.export','driver_pay.finance.close');
