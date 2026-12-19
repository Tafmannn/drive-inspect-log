-- A bank-confirmed reversal of a consumed advance reopens the affected locks.
-- Original cash and credit allocations remain immutable. Corrections touching
-- any affected settlement still require an explicitly designed reconciliation.
CREATE OR REPLACE FUNCTION driver_pay.settlement_amounts(p_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SET search_path='' AS $$
 WITH sums AS (SELECT s.gross_minor,
  coalesce((SELECT sum(a.amount_minor) FROM driver_pay.payment_allocations a WHERE a.settlement_id=s.id AND NOT EXISTS(SELECT 1 FROM driver_pay.payment_reversals r WHERE r.payment_id=a.payment_id)),0) AS cash,
  coalesce((SELECT sum(a.amount_minor) FROM driver_pay.credit_allocations a
   JOIN driver_pay.driver_credits c ON c.id=a.credit_id AND c.org_id=a.org_id
   WHERE a.settlement_id=s.id AND NOT(c.source_kind='payment' AND EXISTS(SELECT 1 FROM driver_pay.payment_reversals r WHERE r.payment_id=c.source_id))),0) AS credits,
  coalesce((SELECT sum(c.reduction_minor) FROM driver_pay.settlement_corrections c WHERE c.settlement_id=s.id),0) AS reductions
 FROM driver_pay.locked_settlements s WHERE s.id=p_id),
 balances AS (SELECT *, greatest(gross_minor,0)-cash-credits-reductions AS due FROM sums)
 SELECT jsonb_build_object('cash_minor',cash::text,'credit_minor',credits::text,'reduction_minor',reductions::text,'due_minor',due::text,
 'payment_status',CASE WHEN due=0 THEN 'fully_paid' WHEN cash+credits>0 THEN 'partially_paid' ELSE 'unpaid' END,'has_hold',driver_pay.unreversed_hold(p_id)) FROM balances
$$;

CREATE OR REPLACE FUNCTION driver_pay.advance_reversal_candidate(p_org uuid,p_payment uuid,p_date date) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path='' AS $$
DECLARE p driver_pay.external_payments%ROWTYPE; impact jsonb; m jsonb; consumed numeric; unused numeric; cash_total numeric; difference numeric;
BEGIN
 SELECT * INTO p FROM driver_pay.external_payments WHERE org_id=p_org AND id=p_payment;
 IF NOT FOUND THEN RAISE EXCEPTION 'DRIVER_PAY_PAYMENT_NOT_FOUND' USING ERRCODE='42501'; END IF;
 PERFORM driver_pay.ledger_open_date(p_org,p_date);
 IF p_date<p.paid_on THEN RAISE EXCEPTION 'DRIVER_PAY_REVERSAL_BEFORE_PAYMENT' USING ERRCODE='22023'; END IF;
 IF EXISTS(SELECT 1 FROM driver_pay.payment_reversals WHERE payment_id=p.id) THEN RAISE EXCEPTION 'DRIVER_PAY_PAYMENT_ALREADY_REVERSED' USING ERRCODE='23505'; END IF;
 WITH allocations AS (
  SELECT a.settlement_id,a.amount_minor cash,0::numeric credit FROM driver_pay.payment_allocations a WHERE a.org_id=p_org AND a.payment_id=p.id
  UNION ALL SELECT a.settlement_id,0::numeric,a.amount_minor FROM driver_pay.credit_allocations a
  JOIN driver_pay.driver_credits c ON c.id=a.credit_id AND c.org_id=a.org_id WHERE c.org_id=p_org AND c.source_kind='payment' AND c.source_id=p.id
 ), amounts AS (
  SELECT settlement_id,sum(cash) cash,sum(credit) credit FROM allocations GROUP BY settlement_id
 ), review AS (
  SELECT a.*,s.approved_at,s.driver_profile_id,s.currency,s.currency_exponent,
   driver_pay.settlement_amounts(s.id) balance,
   EXISTS(SELECT 1 FROM driver_pay.settlement_corrections c WHERE c.settlement_id=s.id) corrected
  FROM amounts a JOIN driver_pay.locked_settlements s ON s.id=a.settlement_id AND s.org_id=p_org
 )
 SELECT coalesce(jsonb_agg(jsonb_build_object('settlement_id',settlement_id,'cash_reopened_minor',cash::text,'credit_reopened_minor',credit::text,
 'due_before_minor',balance->>'due_minor','due_after_minor',((balance->>'due_minor')::numeric+cash+credit)::text,
 'blocked',corrected OR (balance->>'has_hold')::boolean OR driver_profile_id<>p.driver_profile_id OR currency<>p.currency OR currency_exponent<>p.currency_exponent OR (approved_at AT TIME ZONE 'Europe/London')::date>p_date) ORDER BY settlement_id),'[]'),
 coalesce(sum(cash),0),coalesce(sum(credit),0) INTO impact,cash_total,consumed FROM review;
 IF consumed<=0 THEN RAISE EXCEPTION 'DRIVER_PAY_NO_CONSUMED_ADVANCE' USING ERRCODE='22023'; END IF;
 unused:=p.amount_minor-cash_total-consumed;
 SELECT (r->>'difference_minor')::numeric INTO difference FROM driver_pay.reconcile_finance(p_org,p.driver_profile_id) r
 WHERE r->>'currency'=p.currency AND (r->>'currency_exponent')::integer=p.currency_exponent;
 m:=jsonb_build_object('payment_id',p.id,'currency',p.currency,'currency_exponent',p.currency_exponent,'gross_minor',p.amount_minor::text,'reversed_on',p_date,
 'cash_reopened_minor',cash_total::text,'credit_reopened_minor',consumed::text,'unused_credit_cancelled_minor',unused::text,'impacts',impact,
 'blocked',unused<0 OR difference IS DISTINCT FROM 0 OR EXISTS(SELECT 1 FROM jsonb_array_elements(impact) i WHERE (i->>'blocked')::boolean));
 RETURN m||jsonb_build_object('fingerprint',driver_pay.pay_hash(m));
END $$;
CREATE OR REPLACE FUNCTION public.driver_pay_review_advance_reversal(p_org_id uuid,p_payment_id uuid,p_reversed_on date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
BEGIN
 PERFORM driver_pay.require_agreement_org(p_org_id,'driver_pay.payments.reverse');
 PERFORM driver_pay.require_agreement_org(p_org_id,'driver_pay.payments.view');
 PERFORM driver_pay.require_agreement_org(p_org_id,'driver_pay.settlements.view');
 RETURN driver_pay.advance_reversal_candidate(p_org_id,p_payment_id,p_reversed_on);
END $$;
CREATE OR REPLACE FUNCTION public.driver_pay_approve_advance_reversal(p_org_id uuid,p_payment_id uuid,p_reversed_on date,p_bank_reference text,p_fingerprint text,p_reason text,p_request_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE actor record; p driver_pay.external_payments%ROWTYPE; r driver_pay.payment_reversals%ROWTYPE; m jsonb; ref text;
BEGIN
 SELECT * INTO actor FROM driver_pay.require_agreement_org(p_org_id,'driver_pay.payments.reverse');
 PERFORM driver_pay.require_agreement_org(p_org_id,'driver_pay.payments.view');
 PERFORM driver_pay.require_agreement_org(p_org_id,'driver_pay.settlements.view');
 PERFORM driver_pay.require_ledger_request(p_request_id,p_reason); ref:=driver_pay.payment_reference(p_bank_reference);
 SELECT * INTO p FROM driver_pay.external_payments WHERE id=p_payment_id AND org_id=p_org_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'DRIVER_PAY_PAYMENT_NOT_FOUND' USING ERRCODE='42501'; END IF;
 PERFORM driver_pay.ledger_lock(p_org_id,p.driver_profile_id);
 PERFORM pg_advisory_xact_lock(hashtextextended(p_org_id::text||':cash-ref:'||ref,0));
 SELECT * INTO r FROM driver_pay.payment_reversals WHERE org_id=p_org_id AND request_id=p_request_id;
 IF FOUND THEN
  IF ROW(r.payment_id,r.reversed_on,r.reference_key,r.reason) IS DISTINCT FROM ROW(p.id,p_reversed_on,ref,btrim(p_reason)) OR NOT EXISTS(
   SELECT 1 FROM driver_pay.audit_events a WHERE a.org_id=p_org_id AND a.entity_id=p.id AND a.action='reviewed_advance_reversal' AND a.new_values->>'reversal_id'=r.id::text AND a.new_values->>'fingerprint'=p_fingerprint)
  THEN RAISE EXCEPTION 'DRIVER_PAY_REQUEST_CONFLICT' USING ERRCODE='23505'; END IF;
  RETURN driver_pay.payment_json(p);
 END IF;
 IF EXISTS(SELECT 1 FROM driver_pay.payment_reversals WHERE org_id=p_org_id AND reference_key=ref) OR EXISTS(SELECT 1 FROM driver_pay.external_payments WHERE org_id=p_org_id AND reference_key=ref) THEN RAISE EXCEPTION 'DRIVER_PAY_BANK_REFERENCE_DUPLICATE' USING ERRCODE='23505'; END IF;
 m:=driver_pay.advance_reversal_candidate(p_org_id,p.id,p_reversed_on);
 IF m->>'fingerprint' IS DISTINCT FROM p_fingerprint THEN RAISE EXCEPTION 'DRIVER_PAY_REVERSAL_REVIEW_CHANGED' USING ERRCODE='22023'; END IF;
 IF (m->>'blocked')::boolean THEN RAISE EXCEPTION 'DRIVER_PAY_REVERSAL_RECONCILIATION_REQUIRED' USING ERRCODE='22023'; END IF;
 INSERT INTO driver_pay.payment_reversals(org_id,payment_id,reversed_on,reference_key,bank_reference,reason,request_id,recorded_by)
 VALUES(p_org_id,p.id,p_reversed_on,ref,btrim(p_bank_reference),btrim(p_reason),p_request_id,actor.user_id) RETURNING * INTO r;
 IF EXISTS(SELECT 1 FROM driver_pay.reconcile_finance(p_org_id,p.driver_profile_id) x WHERE x->>'currency'=p.currency AND (x->>'currency_exponent')::integer=p.currency_exponent AND x->>'difference_minor'<>'0') THEN
  RAISE EXCEPTION 'DRIVER_PAY_FINANCE_IMBALANCE' USING ERRCODE='22023'; END IF;
 INSERT INTO driver_pay.audit_events(actor_user_id,actor_role,org_id,entity_type,entity_id,action,reason,new_values)
 VALUES(actor.user_id,actor.role,p_org_id,'external_payment',p.id,'reviewed_advance_reversal',r.reason,m||jsonb_build_object('reversal_id',r.id));
 RETURN driver_pay.payment_json(p);
END $$;
REVOKE ALL ON FUNCTION driver_pay.settlement_amounts(uuid),driver_pay.advance_reversal_candidate(uuid,uuid,date),public.driver_pay_review_advance_reversal(uuid,uuid,date),public.driver_pay_approve_advance_reversal(uuid,uuid,date,text,text,text,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.driver_pay_review_advance_reversal(uuid,uuid,date),public.driver_pay_approve_advance_reversal(uuid,uuid,date,text,text,text,uuid) TO authenticated;
