-- Driver Pay Batch 05d — unusual finance activity alerts (super admin only).
-- Read-only and computed on request from the immutable ledger: nothing is
-- stored, sent, blocked or changed. No email or push notification. Each alert
-- is a prompt to review, not a finding of wrongdoing. Thresholds below are
-- branch-only defaults pending owner/accountant review.
--   payment_reversed            high    a recorded bank transfer was reversed
--   correction_after_payment    high    a correction on a settlement that had already received cash
--   pay_increased_after_lock    high    a post-lock correction raised pay
--   same_day_repeat_payment     medium  more than one transfer to a driver, same day and currency
--   unusually_large_payment     medium  > 3x the median of the driver's previous transfers (needs 3+)
--   large_correction            medium  a reduction of at least half of the original line
--   advance_or_overpayment      medium  unallocated cash recorded as an advance/overpayment
--   same_person_approved_and_paid medium the approver of a settlement also recorded its transfer
--   out_of_hours_activity       low     approval or transfer recorded 22:00–06:00 Europe/London

INSERT INTO public.permissions_catalog(key,label,category,description,is_sensitive,created_at)
VALUES('driver_pay.alerts.view','View unusual finance activity','driver_pay','Super-admin review prompts computed from the driver pay ledger',true,now())
ON CONFLICT(key) DO NOTHING;
INSERT INTO public.role_permission_templates(role,permission_key,is_allowed,created_at)
SELECT r.role,'driver_pay.alerts.view',r.role='super_admin',now() FROM (VALUES('admin'),('super_admin'),('driver')) r(role)
ON CONFLICT DO NOTHING;

CREATE OR REPLACE FUNCTION driver_pay.finance_alerts(p_org uuid,p_from date,p_to date) RETURNS SETOF jsonb
LANGUAGE sql STABLE SET search_path='' AS $$
WITH pays AS (
 SELECT p.*,(p.recorded_at AT TIME ZONE 'Europe/London') local_at,
  EXISTS(SELECT 1 FROM driver_pay.payment_reversals r WHERE r.payment_id=p.id) reversed
 FROM driver_pay.external_payments p WHERE p.org_id=p_org
), alerts AS (
 SELECT 'payment_reversed' code,'high' severity,r.recorded_at occurred_at,p.driver_profile_id,'external_payment' entity_type,p.id entity_id,
  p.currency,p.currency_exponent,p.amount_minor amount,jsonb_build_object('reversed_on',r.reversed_on,'paid_on',p.paid_on) detail
 FROM driver_pay.payment_reversals r JOIN pays p ON p.id=r.payment_id WHERE r.reversed_on BETWEEN p_from AND p_to
 UNION ALL
 SELECT 'same_day_repeat_payment','medium',max(p.recorded_at),p.driver_profile_id,'driver_day',NULL,p.currency,p.currency_exponent,sum(p.amount_minor),
  jsonb_build_object('paid_on',p.paid_on,'payments',count(*),'payment_ids',jsonb_agg(p.id ORDER BY p.recorded_at,p.id))
 FROM pays p WHERE NOT p.reversed AND p.paid_on BETWEEN p_from AND p_to GROUP BY p.driver_profile_id,p.currency,p.currency_exponent,p.paid_on HAVING count(*)>1
 UNION ALL
 SELECT 'unusually_large_payment','medium',p.recorded_at,p.driver_profile_id,'external_payment',p.id,p.currency,p.currency_exponent,p.amount_minor,
  jsonb_build_object('previous_median_minor',trunc(h.median)::text,'previous_payments',h.n)
 FROM pays p CROSS JOIN LATERAL(
  SELECT count(*) n,percentile_cont(0.5) WITHIN GROUP(ORDER BY q.amount_minor) median FROM pays q
  WHERE q.driver_profile_id=p.driver_profile_id AND q.currency=p.currency AND q.currency_exponent=p.currency_exponent AND NOT q.reversed
  AND (q.paid_on,q.recorded_at,q.id)<(p.paid_on,p.recorded_at,p.id)) h
 WHERE NOT p.reversed AND p.paid_on BETWEEN p_from AND p_to AND h.n>=3 AND p.amount_minor>3*h.median
 UNION ALL
 SELECT 'advance_or_overpayment','medium',c.created_at,c.driver_profile_id,'external_payment',c.source_id,c.currency,c.currency_exponent,c.amount_minor,'{}'::jsonb
 FROM driver_pay.driver_credits c JOIN pays p ON p.id=c.source_id
 WHERE c.org_id=p_org AND c.source_kind='payment' AND NOT p.reversed AND p.paid_on BETWEEN p_from AND p_to
 UNION ALL
 SELECT CASE WHEN c.gross_delta>0 THEN 'pay_increased_after_lock' ELSE 'large_correction' END,CASE WHEN c.gross_delta>0 THEN 'high' ELSE 'medium' END,
  c.created_at,s.driver_profile_id,'settlement_correction',c.id,s.currency,s.currency_exponent,c.gross_delta,
  jsonb_build_object('settlement_id',s.id,'original_gross_minor',l.gross_minor::text,'correction_kind',coalesce(d.correction_kind,'full_reversal'))
 FROM driver_pay.settlement_corrections c JOIN driver_pay.locked_settlements s ON s.id=c.settlement_id JOIN driver_pay.locked_settlement_lines l ON l.id=c.line_id
 LEFT JOIN driver_pay.correction_details d ON d.correction_id=c.id
 WHERE c.org_id=p_org AND (c.created_at AT TIME ZONE 'Europe/London')::date BETWEEN p_from AND p_to
 AND (c.gross_delta>0 OR (c.gross_delta<0 AND 2*abs(c.gross_delta)>=abs(l.gross_minor)))
 UNION ALL
 SELECT 'correction_after_payment','high',c.created_at,s.driver_profile_id,'settlement_correction',c.id,s.currency,s.currency_exponent,c.gross_delta,
  jsonb_build_object('settlement_id',s.id)
 FROM driver_pay.settlement_corrections c JOIN driver_pay.locked_settlements s ON s.id=c.settlement_id
 WHERE c.org_id=p_org AND (c.created_at AT TIME ZONE 'Europe/London')::date BETWEEN p_from AND p_to
 AND EXISTS(SELECT 1 FROM driver_pay.payment_allocations a JOIN pays p ON p.id=a.payment_id WHERE a.settlement_id=s.id AND NOT p.reversed AND p.recorded_at<c.created_at)
 UNION ALL
 SELECT DISTINCT ON(p.id) 'same_person_approved_and_paid','medium',p.recorded_at,p.driver_profile_id,'external_payment',p.id,p.currency,p.currency_exponent,p.amount_minor,
  jsonb_build_object('settlement_id',s.id,'actor_user_id',p.recorded_by)
 FROM pays p JOIN driver_pay.payment_allocations a ON a.payment_id=p.id JOIN driver_pay.locked_settlements s ON s.id=a.settlement_id
 WHERE NOT p.reversed AND p.paid_on BETWEEN p_from AND p_to AND s.approved_by=p.recorded_by
 UNION ALL
 SELECT 'out_of_hours_activity','low',p.recorded_at,p.driver_profile_id,'external_payment',p.id,p.currency,p.currency_exponent,p.amount_minor,
  jsonb_build_object('local_time',to_char(p.local_at,'HH24:MI'))
 FROM pays p WHERE p.local_at::date BETWEEN p_from AND p_to AND (extract(hour FROM p.local_at)>=22 OR extract(hour FROM p.local_at)<6)
 UNION ALL
 SELECT 'out_of_hours_activity','low',s.approved_at,s.driver_profile_id,'locked_settlement',s.id,s.currency,s.currency_exponent,s.gross_minor,
  jsonb_build_object('local_time',to_char(s.approved_at AT TIME ZONE 'Europe/London','HH24:MI'))
 FROM driver_pay.locked_settlements s WHERE s.org_id=p_org AND s.kind<>'correction'
 AND (s.approved_at AT TIME ZONE 'Europe/London')::date BETWEEN p_from AND p_to
 AND (extract(hour FROM s.approved_at AT TIME ZONE 'Europe/London')>=22 OR extract(hour FROM s.approved_at AT TIME ZONE 'Europe/London')<6)
)
SELECT jsonb_build_object('code',code,'severity',severity,'occurred_at',occurred_at,'driver_profile_id',driver_profile_id,'entity_type',entity_type,
 'entity_id',entity_id,'currency',currency,'currency_exponent',currency_exponent,'amount_minor',amount::text,'detail',detail)
FROM alerts ORDER BY CASE severity WHEN 'high' THEN 0 WHEN 'medium' THEN 1 ELSE 2 END,occurred_at DESC,code,entity_id
$$;

CREATE OR REPLACE FUNCTION public.driver_pay_finance_alerts(p_org_id uuid,p_from date,p_to date) RETURNS SETOF jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE actor record;
BEGIN
 SELECT * INTO actor FROM driver_pay.require_agreement_org(p_org_id,'driver_pay.alerts.view');
 -- Super admin only, even if the permission were mis-granted to an admin.
 IF actor.role<>'super_admin' THEN RAISE EXCEPTION 'DRIVER_PAY_SUPER_ADMIN_ONLY' USING ERRCODE='42501'; END IF;
 IF p_from IS NULL OR p_to IS NULL OR NOT isfinite(p_from) OR NOT isfinite(p_to) OR p_from>p_to OR p_to-p_from>366 THEN
  RAISE EXCEPTION 'DRIVER_PAY_INVALID_ALERT_RANGE' USING ERRCODE='22023';
 END IF;
 RETURN QUERY SELECT driver_pay.finance_alerts(p_org_id,p_from,p_to);
END $$;

REVOKE ALL ON FUNCTION driver_pay.finance_alerts(uuid,date,date),public.driver_pay_finance_alerts(uuid,date,date) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.driver_pay_finance_alerts(uuid,date,date) TO authenticated;
