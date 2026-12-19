DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM driver_pay.payment_reversals r JOIN driver_pay.driver_credits c ON c.source_kind='payment' AND c.source_id=r.payment_id JOIN driver_pay.credit_allocations a ON a.credit_id=c.id) THEN RAISE EXCEPTION 'DRIVER_PAY_REVIEWED_REVERSAL_HISTORY_REQUIRES_FORWARD_FIX'; END IF;
END $$;
DROP FUNCTION IF EXISTS public.driver_pay_approve_advance_reversal(uuid,uuid,date,text,text,text,uuid);
DROP FUNCTION IF EXISTS public.driver_pay_review_advance_reversal(uuid,uuid,date);
DROP FUNCTION IF EXISTS driver_pay.advance_reversal_candidate(uuid,uuid,date);
CREATE OR REPLACE FUNCTION driver_pay.settlement_amounts(p_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SET search_path='' AS $$
 WITH sums AS (SELECT s.gross_minor,
  coalesce((SELECT sum(a.amount_minor) FROM driver_pay.payment_allocations a WHERE a.settlement_id=s.id AND NOT EXISTS(SELECT 1 FROM driver_pay.payment_reversals r WHERE r.payment_id=a.payment_id)),0) AS cash,
  coalesce((SELECT sum(a.amount_minor) FROM driver_pay.credit_allocations a WHERE a.settlement_id=s.id),0) AS credits,
  coalesce((SELECT sum(c.reduction_minor) FROM driver_pay.settlement_corrections c WHERE c.settlement_id=s.id),0) AS reductions
 FROM driver_pay.locked_settlements s WHERE s.id=p_id),
 balances AS (SELECT *, greatest(gross_minor,0)-cash-credits-reductions AS due FROM sums)
 SELECT jsonb_build_object('cash_minor',cash::text,'credit_minor',credits::text,'reduction_minor',reductions::text,'due_minor',due::text,
 'payment_status',CASE WHEN due=0 THEN 'fully_paid' WHEN cash+credits>0 THEN 'partially_paid' ELSE 'unpaid' END,'has_hold',driver_pay.unreversed_hold(p_id)) FROM balances
$$;
