-- Rollback of 20261219110000_driver_pay_06_payment_credit_guard.sql.
-- Refuses if a verified zero revision exists (the restored constraint forbids it).
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM driver_pay.correction_details WHERE corrected_gross_minor=0 AND corrected_net_minor=0 AND linked_parent IS NULL) THEN
  RAISE EXCEPTION 'DRIVER_PAY_ROLLBACK_REFUSED: verified zero revisions exist'; END IF;
END $$;
DROP TRIGGER IF EXISTS payment_allocation_credit_guard ON driver_pay.payment_allocations;
DROP TRIGGER IF EXISTS correction_credit_netting ON driver_pay.driver_credits;
DROP FUNCTION IF EXISTS public.driver_pay_apply_available_credits(uuid,uuid,text,smallint,text,uuid);
DROP FUNCTION IF EXISTS driver_pay.guard_payment_allocation();
DROP FUNCTION IF EXISTS driver_pay.net_correction_credit();
DROP FUNCTION IF EXISTS driver_pay.net_available_credits(uuid,uuid,text,integer,boolean);
ALTER TABLE driver_pay.correction_details DROP CONSTRAINT IF EXISTS correction_positive_or_linked;
ALTER TABLE driver_pay.correction_details ADD CONSTRAINT correction_positive_or_linked CHECK(corrected_gross_minor<>0 OR corrected_net_minor<>0 OR linked_parent IS NOT NULL);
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
 net:=driver_pay.parse_signed_minor(p_net); vat:=driver_pay.parse_signed_minor(p_vat); gross:=net+vat;
 IF net=0 AND vat=0 THEN RAISE EXCEPTION 'DRIVER_PAY_USE_FULL_REVERSAL' USING ERRCODE='22023'; END IF;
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
