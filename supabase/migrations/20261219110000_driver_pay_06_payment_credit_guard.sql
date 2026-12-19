-- Batch 06f: review findings on 06e (independent E2E testing, 19 Dec 2026).
--
-- 1. A correction credit is applied straight away to the driver's other
--    outstanding obligations (oldest first), and a payment cannot be allocated
--    to a settlement while an unused correction credit could pay it.
--    Previously a paid line revised up then down left an unpaid +delta
--    obligation beside a larger credit, and that obligation could be paid out
--    in cash. Advance and opening credits keep their existing behaviour (they
--    offset later locks); an admin can apply them now with
--    driver_pay_apply_available_credits.
-- 2. A line that already has a verified revision can be taken to zero through
--    the same verified, independently approved recalculation. Zero is final.
--
-- Forward-only. Rollback: supabase/rollback/20261219110000_driver_pay_06_payment_credit_guard.down.sql

ALTER TABLE driver_pay.correction_details DROP CONSTRAINT IF EXISTS correction_positive_or_linked;
ALTER TABLE driver_pay.correction_details ADD CONSTRAINT correction_positive_or_linked
 CHECK(corrected_gross_minor<>0 OR corrected_net_minor<>0 OR linked_parent IS NOT NULL OR source_evidence_fingerprint IS NOT NULL);

CREATE OR REPLACE FUNCTION driver_pay.partial_correction_candidate(p_org uuid,p_line uuid,p_net text,p_vat text) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path='' AS $$
DECLARE l driver_pay.locked_settlement_lines%ROWTYPE; s driver_pay.locked_settlements%ROWTYPE;
 net numeric; vat numeric; gross numeric; delta numeric; due numeric; reduction numeric; kind text; m jsonb; evidence_fp text; dep jsonb; change numeric;
BEGIN
 SELECT * INTO l FROM driver_pay.locked_settlement_lines WHERE id=p_line AND org_id=p_org;
 IF NOT FOUND THEN RAISE EXCEPTION 'DRIVER_PAY_SETTLEMENT_LINE_NOT_FOUND' USING ERRCODE='42501'; END IF;
 SELECT * INTO s FROM driver_pay.locked_settlements WHERE id=l.settlement_id AND org_id=p_org;
 IF l.source_kind NOT IN ('earning','expense') OR EXISTS(SELECT 1 FROM driver_pay.settlement_corrections sc WHERE sc.line_id=l.id AND (l.source_kind<>'earning' OR NOT driver_pay.correction_evidence_current(p_org,sc.id))) THEN RAISE EXCEPTION 'DRIVER_PAY_LINE_ALREADY_CORRECTED' USING ERRCODE='23505'; END IF;
 l:=driver_pay.effective_lock_line(p_org,p_line);
 -- A verified revision to zero is final: it cannot be revised back up.
 IF l.source_kind='earning' AND l.net_minor=0 AND l.vat_minor=0 AND EXISTS(SELECT 1 FROM driver_pay.settlement_corrections sc WHERE sc.line_id=l.id)
 THEN RAISE EXCEPTION 'DRIVER_PAY_ENTITLEMENT_REVERSED' USING ERRCODE='23505'; END IF;
 net:=driver_pay.parse_signed_minor(p_net); vat:=driver_pay.parse_signed_minor(p_vat); gross:=net+vat;
 -- An unrevised line is reversed with the full-reversal workflow. A line that
 -- already has a verified revision can only be taken to zero through the same
 -- verified, independently approved recalculation (the full-reversal path
 -- refuses corrected lines).
 IF net=0 AND vat=0 AND (l.source_kind<>'earning' OR NOT EXISTS(SELECT 1 FROM driver_pay.settlement_corrections sc WHERE sc.line_id=l.id))
 THEN RAISE EXCEPTION 'DRIVER_PAY_USE_FULL_REVERSAL' USING ERRCODE='22023'; END IF;
 IF net=l.net_minor AND vat=l.vat_minor THEN RAISE EXCEPTION 'DRIVER_PAY_CORRECTION_UNCHANGED' USING ERRCODE='22023'; END IF;
 -- VAT treatment cannot be introduced by a correction; it follows the original line.
 IF l.vat_minor=0 AND vat<>0 THEN RAISE EXCEPTION 'DRIVER_PAY_CORRECTION_VAT_NOT_APPLICABLE' USING ERRCODE='22023'; END IF;
 IF vat<>0 AND net<>0 AND sign(vat)<>sign(net) THEN RAISE EXCEPTION 'DRIVER_PAY_CORRECTION_VAT_SIGN' USING ERRCODE='22023'; END IF;
 evidence_fp:=driver_pay.verified_source_correction(p_org,p_line,net,vat);
 delta:=gross-l.gross_minor;
 due:=(driver_pay.settlement_amounts(s.id)->>'due_minor')::numeric;
 reduction:=least(due,greatest(-delta,0));
 kind:=CASE WHEN (l.gross_minor>0 AND gross>0 AND gross<l.gross_minor) OR (l.gross_minor<0 AND gross<0 AND gross>l.gross_minor) THEN 'partial' ELSE 'replacement' END;
 m:=jsonb_build_object('line_id',l.id,'settlement_id',s.id,'source_kind',l.source_kind,'currency',s.currency,'currency_exponent',s.currency_exponent,
 'correction_kind',kind,
 'original',jsonb_build_object('net_minor',l.net_minor::text,'vat_minor',l.vat_minor::text,'gross_minor',l.gross_minor::text),
 'corrected',jsonb_build_object('net_minor',net::text,'vat_minor',vat::text,'gross_minor',gross::text),
 'gross_minor',delta::text,'net_minor',(net-l.net_minor)::text,'vat_minor',(vat-l.vat_minor)::text,
 'settlement_due_minor',due::text,'reduction_minor',reduction::text,'credit_minor',greatest(-delta-reduction,0)::text,'additional_payable_minor',greatest(delta,0)::text,
 'source_evidence_fingerprint',evidence_fp,'source_state',driver_pay.source_current(p_org,l.source_kind,l.source_id),
 'new_lock_credit',driver_pay.credit_preview(p_org,s.driver_profile_id,s.currency,s.currency_exponent,greatest(delta,0)));
 IF l.source_kind='earning' THEN
  SELECT x->'linked' INTO dep FROM jsonb_array_elements((driver_pay.latest_earning_correction(p_org,p_line)).source_snapshot->'period_reviews') x WHERE x ? 'linked';
  IF dep IS NOT NULL THEN
   change:=(dep->>'gross_minor')::numeric;
   due:=(driver_pay.settlement_amounts((dep->>'settlement_id')::uuid)->>'due_minor')::numeric;
   reduction:=least(due,greatest(-change,0));
   dep:=dep||jsonb_build_object('settlement_due_minor',due::text,'reduction_minor',reduction::text,
    'credit_minor',greatest(-change-reduction,0)::text,'additional_payable_minor',greatest(change,0)::text,
    'correction_kind',CASE WHEN change<0 THEN 'partial' ELSE 'replacement' END,'source_evidence_fingerprint',evidence_fp);
   m:=m||jsonb_build_object('linked',dep,'combined_minor',(delta+change)::text,
    'credit_offset_minor',least(greatest(delta,change), (m->'new_lock_credit'->>'available_minor')::numeric+
      (m->>'credit_minor')::numeric+(dep->>'credit_minor')::numeric)::text);
  END IF;
 END IF;
 RETURN m||jsonb_build_object('fingerprint',driver_pay.pay_hash(m));
END $$;

-- Apply usable credit to outstanding, unheld obligations, oldest first.
CREATE OR REPLACE FUNCTION driver_pay.net_available_credits(p_org uuid,p_driver uuid,p_currency text,p_exp integer,p_corrections_only boolean) RETURNS numeric
LANGUAGE plpgsql SET search_path='' AS $$
DECLARE s driver_pay.locked_settlements%ROWTYPE; c record; due numeric; amt numeric; total numeric:=0;
BEGIN
 FOR s IN SELECT x.* FROM driver_pay.locked_settlements x WHERE x.org_id=p_org AND x.driver_profile_id=p_driver
  AND x.currency=p_currency AND x.currency_exponent=p_exp AND NOT driver_pay.unreversed_hold(x.id) ORDER BY x.approved_at,x.id LOOP
  due:=(driver_pay.settlement_amounts(s.id)->>'due_minor')::numeric;
  CONTINUE WHEN due<=0;
  FOR c IN SELECT a.* FROM driver_pay.available_credits(p_org,p_driver,p_currency,p_exp) a
   WHERE (NOT p_corrections_only OR EXISTS(SELECT 1 FROM driver_pay.driver_credits dc WHERE dc.id=a.id AND dc.source_kind='correction'))
   AND NOT EXISTS(SELECT 1 FROM driver_pay.credit_allocations ca WHERE ca.credit_id=a.id AND ca.settlement_id=s.id) LOOP
   EXIT WHEN due<=0;
   amt:=least(due,c.remaining);
   INSERT INTO driver_pay.credit_allocations VALUES(p_org,c.id,s.id,amt);
   due:=due-amt; total:=total+amt;
  END LOOP;
 END LOOP;
 RETURN total;
END $$;
CREATE OR REPLACE FUNCTION driver_pay.net_correction_credit() RETURNS trigger
LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
 -- A held (stale) correction credit is never spent; leave netting for later.
 BEGIN
  PERFORM driver_pay.net_available_credits(NEW.org_id,NEW.driver_profile_id,NEW.currency,NEW.currency_exponent,true);
 EXCEPTION WHEN SQLSTATE '22023' THEN NULL;
 END;
 RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS correction_credit_netting ON driver_pay.driver_credits;
CREATE TRIGGER correction_credit_netting AFTER INSERT ON driver_pay.driver_credits
 FOR EACH ROW WHEN (NEW.source_kind='correction') EXECUTE FUNCTION driver_pay.net_correction_credit();
CREATE OR REPLACE FUNCTION driver_pay.guard_payment_allocation() RETURNS trigger
LANGUAGE plpgsql SET search_path='' AS $$
DECLARE s driver_pay.locked_settlements%ROWTYPE;
BEGIN
 SELECT * INTO STRICT s FROM driver_pay.locked_settlements WHERE id=NEW.settlement_id AND org_id=NEW.org_id;
 IF EXISTS(SELECT 1 FROM driver_pay.available_credits(s.org_id,s.driver_profile_id,s.currency,s.currency_exponent) a
  JOIN driver_pay.driver_credits dc ON dc.id=a.id AND dc.source_kind='correction'
  WHERE NOT EXISTS(SELECT 1 FROM driver_pay.credit_allocations ca WHERE ca.credit_id=a.id AND ca.settlement_id=s.id))
 THEN RAISE EXCEPTION 'DRIVER_PAY_UNUSED_CREDIT_AVAILABLE' USING ERRCODE='22023',
  HINT='Apply the driver''s available correction credit before recording cash against this settlement.'; END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS payment_allocation_credit_guard ON driver_pay.payment_allocations;
CREATE TRIGGER payment_allocation_credit_guard BEFORE INSERT ON driver_pay.payment_allocations
 FOR EACH ROW EXECUTE FUNCTION driver_pay.guard_payment_allocation();
CREATE OR REPLACE FUNCTION public.driver_pay_apply_available_credits(p_org_id uuid,p_driver_profile_id uuid,p_currency text,p_currency_exponent smallint,p_reason text,p_request_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE actor record; applied numeric; prior jsonb;
BEGIN
 SELECT * INTO actor FROM driver_pay.require_agreement_org(p_org_id,'driver_pay.payments.record');
 PERFORM driver_pay.require_ledger_request(p_request_id,p_reason);
 IF p_currency IS NULL OR p_currency !~ '^[A-Z]{3}$' OR p_currency_exponent IS NULL OR p_currency_exponent NOT BETWEEN 0 AND 4 THEN
  RAISE EXCEPTION 'DRIVER_PAY_INVALID_PAYMENT' USING ERRCODE='22023'; END IF;
 IF NOT EXISTS(SELECT 1 FROM driver_pay.settlement_cutoffs WHERE org_id=p_org_id AND driver_profile_id=p_driver_profile_id) THEN
  RAISE EXCEPTION 'DRIVER_PAY_CUTOFF_REQUIRED' USING ERRCODE='42501'; END IF;
 PERFORM driver_pay.ledger_lock(p_org_id,p_driver_profile_id);
 SELECT a.new_values INTO prior FROM driver_pay.audit_events a WHERE a.org_id=p_org_id AND a.entity_type='credit_netting' AND a.new_values->>'request_id'=p_request_id::text;
 IF FOUND THEN
  IF prior->>'driver_profile_id'<>p_driver_profile_id::text OR prior->>'currency'<>p_currency OR (prior->>'currency_exponent')::int<>p_currency_exponent
  THEN RAISE EXCEPTION 'DRIVER_PAY_REQUEST_CONFLICT' USING ERRCODE='23505'; END IF;
  RETURN prior;
 END IF;
 applied:=driver_pay.net_available_credits(p_org_id,p_driver_profile_id,p_currency,p_currency_exponent,false);
 prior:=jsonb_build_object('request_id',p_request_id,'driver_profile_id',p_driver_profile_id,'currency',p_currency,'currency_exponent',p_currency_exponent,'applied_minor',applied::text);
 INSERT INTO driver_pay.audit_events(actor_user_id,actor_role,org_id,entity_type,entity_id,action,reason,new_values)
 VALUES(actor.user_id,actor.role,p_org_id,'credit_netting',p_driver_profile_id,'credits_applied',btrim(p_reason),prior);
 RETURN prior;
END $$;
REVOKE ALL ON FUNCTION driver_pay.net_available_credits(uuid,uuid,text,integer,boolean),driver_pay.net_correction_credit(),driver_pay.guard_payment_allocation(),
 public.driver_pay_apply_available_credits(uuid,uuid,text,smallint,text,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.driver_pay_apply_available_credits(uuid,uuid,text,smallint,text,uuid) TO authenticated;
