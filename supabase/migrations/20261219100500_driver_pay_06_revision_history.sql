-- Preserve approved versions. A pending proposal must never replace the evidence
-- attached to an earlier posted delta. All writers use the driver ledger lock.
ALTER TABLE driver_pay.settlement_corrections ADD COLUMN IF NOT EXISTS entry_no bigint GENERATED ALWAYS AS IDENTITY;
ALTER TABLE driver_pay.settlement_corrections DROP CONSTRAINT IF EXISTS settlement_corrections_line_id_key;
CREATE UNIQUE INDEX IF NOT EXISTS correction_revision_idx ON driver_pay.settlement_corrections(line_id,entry_no DESC);

CREATE OR REPLACE FUNCTION driver_pay.prior_earning_proposal(org uuid,line uuid)
RETURNS driver_pay.earning_correction_proposals LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT p FROM driver_pay.settlement_corrections c
 JOIN driver_pay.correction_details d ON d.correction_id=c.id AND d.org_id=c.org_id
 JOIN driver_pay.earning_correction_proposals p ON p.line_id=c.line_id AND p.org_id=c.org_id
 AND driver_pay.pay_hash(jsonb_build_object('proposal_id',p.id,'source_snapshot',p.source_snapshot))=d.source_evidence_fingerprint
 WHERE c.line_id=line AND c.org_id=org ORDER BY c.entry_no DESC LIMIT 1
$$;
CREATE OR REPLACE FUNCTION driver_pay.effective_lock_line(org uuid,line uuid)
RETURNS driver_pay.locked_settlement_lines LANGUAGE plpgsql STABLE SET search_path='' AS $$
DECLARE l driver_pay.locked_settlement_lines%ROWTYPE; d driver_pay.correction_details%ROWTYPE;
BEGIN
 SELECT * INTO l FROM driver_pay.locked_settlement_lines WHERE id=line AND org_id=org;
 IF NOT FOUND THEN RAISE EXCEPTION 'DRIVER_PAY_SETTLEMENT_LINE_NOT_FOUND' USING ERRCODE='42501'; END IF;
 SELECT x.* INTO d FROM driver_pay.settlement_corrections c LEFT JOIN driver_pay.correction_details x ON x.correction_id=c.id
 WHERE c.line_id=line AND c.org_id=org ORDER BY c.entry_no DESC LIMIT 1;
 IF FOUND THEN
  IF l.source_kind<>'earning' OR d.source_evidence_fingerprint IS NULL THEN RAISE EXCEPTION 'DRIVER_PAY_LINE_ALREADY_CORRECTED' USING ERRCODE='23505'; END IF;
  l.net_minor:=d.corrected_net_minor; l.vat_minor:=d.corrected_vat_minor; l.gross_minor:=d.corrected_gross_minor;
 END IF;
 RETURN l;
END $$;
REVOKE ALL ON FUNCTION driver_pay.prior_earning_proposal(uuid,uuid),driver_pay.effective_lock_line(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
CREATE OR REPLACE FUNCTION driver_pay.corrected_gross(p_org uuid,p_kind text,p_id uuid,p_original numeric) RETURNS numeric
LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT coalesce((SELECT d.corrected_gross_minor FROM driver_pay.locked_settlement_lines l JOIN driver_pay.settlement_corrections c ON c.line_id=l.id
  JOIN driver_pay.correction_details d ON d.correction_id=c.id WHERE l.org_id=p_org AND l.source_kind=p_kind AND l.source_id=p_id ORDER BY c.entry_no DESC LIMIT 1),p_original)
$$;
CREATE OR REPLACE FUNCTION driver_pay.earning_correction_work(p_org uuid,p_line uuid) RETURNS driver_pay.work_records
LANGUAGE plpgsql STABLE SET search_path='' AS $$
DECLARE l driver_pay.locked_settlement_lines%ROWTYPE; s driver_pay.locked_settlements%ROWTYPE;
 e driver_pay.earning_events%ROWTYPE; w driver_pay.work_records%ROWTYPE; v driver_pay.agreement_versions%ROWTYPE;
BEGIN
 SELECT * INTO l FROM driver_pay.locked_settlement_lines WHERE id=p_line AND org_id=p_org;
 IF NOT FOUND THEN RAISE EXCEPTION 'DRIVER_PAY_SETTLEMENT_LINE_NOT_FOUND' USING ERRCODE='42501'; END IF;
 SELECT * INTO e FROM driver_pay.earning_events WHERE id=l.source_id AND org_id=p_org AND l.source_kind='earning';
 IF NOT FOUND OR e.event_kind NOT IN ('segment','abort') THEN
  RAISE EXCEPTION 'DRIVER_PAY_VERIFIED_EARNING_RECALCULATION_REQUIRED' USING ERRCODE='22023'; END IF;
 SELECT * INTO s FROM driver_pay.locked_settlements WHERE id=l.settlement_id AND org_id=p_org;
 IF ROW(s.driver_profile_id,s.currency,s.currency_exponent,l.net_minor,l.vat_minor,l.gross_minor)
 IS DISTINCT FROM ROW(e.driver_profile_id,e.currency,e.currency_exponent,e.net_minor,e.vat_minor,e.gross_minor)
 THEN RAISE EXCEPTION 'DRIVER_PAY_CORRECTION_LOCK_MISMATCH' USING ERRCODE='22023'; END IF;
 SELECT * INTO v FROM driver_pay.agreement_versions WHERE id=e.agreement_version_id AND org_id=p_org AND driver_profile_id=e.driver_profile_id;
 IF NOT FOUND OR EXISTS(SELECT 1 FROM driver_pay.earning_events x WHERE x.org_id=p_org AND x.related_earning_id=e.id
 AND (x.agreement_version_id<>v.id OR x.event_kind<>'adjustment' OR x.calculation_result IS DISTINCT FROM
 driver_pay.calculate_v1(v.rules,v.currency,v.currency_exponent,v.vat_mode,trim_scale(v.vat_rate)::text,x.calculation_context)))
 THEN RAISE EXCEPTION 'DRIVER_PAY_AGGREGATE_CORRECTION_REVIEW_REQUIRED' USING ERRCODE='22023'; END IF;
 SELECT x.* INTO w FROM driver_pay.work_records x JOIN driver_pay.evidence_approvals a ON a.work_record_id=x.id AND a.org_id=x.org_id
 WHERE a.id=e.approval_id AND x.org_id=p_org;
 IF NOT FOUND OR ROW(w.driver_profile_id,w.agreement_version_id,w.event,w.work_date,w.work_date,w.calculation_context,w.id::text,w.evidence_fingerprint)
 IS DISTINCT FROM ROW(e.driver_profile_id,e.agreement_version_id,e.event_kind,e.period_start,e.period_end,e.calculation_context,e.source_manifest->>'work_record_id',e.source_manifest->>'evidence_fingerprint')
 THEN RAISE EXCEPTION 'DRIVER_PAY_CORRECTION_SOURCE_IDENTITY_CHANGED' USING ERRCODE='22023'; END IF;
 RETURN w;
END $$;
CREATE OR REPLACE FUNCTION driver_pay.correction_evidence_current(p_org uuid,p_correction uuid) RETURNS boolean
LANGUAGE plpgsql STABLE SET search_path='' SET timezone='UTC' AS $$
DECLARE d driver_pay.correction_details%ROWTYPE; target uuid; p driver_pay.earning_correction_proposals%ROWTYPE; w driver_pay.work_records%ROWTYPE; r jsonb; manifest jsonb; checks jsonb;
BEGIN
 SELECT * INTO d FROM driver_pay.correction_details WHERE correction_id=p_correction AND org_id=p_org;
 IF NOT FOUND OR d.source_evidence_fingerprint IS NULL THEN RETURN false; END IF;
 IF d.linked_parent IS NOT NULL THEN
  SELECT * INTO d FROM driver_pay.correction_details WHERE correction_id=d.linked_parent AND org_id=p_org;
  IF NOT FOUND THEN RETURN false; END IF;
 END IF;
 SELECT c.line_id INTO target FROM driver_pay.settlement_corrections c WHERE c.id=d.correction_id AND c.org_id=p_org;
 IF EXISTS(SELECT 1 FROM driver_pay.locked_settlement_lines WHERE id=target AND source_kind='expense') THEN
  RETURN driver_pay.verified_expense_correction(p_org,target,d.corrected_net_minor,d.corrected_vat_minor)=d.source_evidence_fingerprint;
 END IF;
 SELECT x.* INTO p FROM driver_pay.earning_correction_proposals x WHERE x.org_id=p_org AND x.line_id=target
 AND driver_pay.pay_hash(jsonb_build_object('proposal_id',x.id,'source_snapshot',x.source_snapshot))=d.source_evidence_fingerprint;
 IF NOT FOUND THEN RETURN false; END IF;
 w:=driver_pay.earning_correction_work(p_org,target);
 IF driver_pay.evidence_candidate(p_org,w.segment_id)->>'fingerprint' IS DISTINCT FROM p.source_snapshot->>'evidence_fingerprint'
 OR driver_pay.split_leg_status(p_org,w.segment_id) IS DISTINCT FROM p.source_snapshot->'split_verification'
 OR NOT EXISTS(SELECT 1 FROM public.evidence_items doc WHERE doc.id=p.document_id AND doc.org_id=p_org
 AND driver_pay.pay_hash(to_jsonb(doc))=p.source_snapshot->>'document_hash') THEN RETURN false; END IF;
 FOR r IN SELECT value FROM jsonb_array_elements(p.source_snapshot->'period_reviews') LOOP
  manifest:=driver_pay.aggregate_candidate(p_org,w.driver_profile_id,r->>'period_kind',(r->>'period_start')::date);
  SELECT jsonb_agg(driver_pay.split_leg_status(p_org,x.segment_id) ORDER BY x.id) INTO checks
   FROM jsonb_array_elements(manifest->'work_sources') s JOIN driver_pay.work_records x ON x.id=(s->>'work_record_id')::uuid;
  IF manifest->>'fingerprint' IS DISTINCT FROM r->>'source' OR checks IS DISTINCT FROM r->'checks' THEN RETURN false; END IF;
 END LOOP;
 RETURN true;
EXCEPTION WHEN SQLSTATE '22023' OR SQLSTATE '42501' OR SQLSTATE '23505' THEN RETURN false;
END $$;
CREATE OR REPLACE FUNCTION driver_pay.correction_periods(w driver_pay.work_records, revised jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path='' SET timezone='UTC' AS $$
DECLARE v driver_pay.agreement_versions%ROWTYPE; a driver_pay.earning_events%ROWTYPE;
 e driver_pay.earning_events%ROWTYPE; m jsonb; ctx jsonb; calc jsonb; periods jsonb:='[]';
 need_day boolean; need_retainer boolean; base_delta numeric; item record; leg jsonb; checks jsonb; linked jsonb; prior driver_pay.earning_correction_proposals%ROWTYPE; old_line uuid; prior_gross numeric; dep driver_pay.locked_settlement_lines%ROWTYPE;
BEGIN
 SELECT * INTO STRICT v FROM driver_pay.agreement_versions WHERE id=w.agreement_version_id AND org_id=w.org_id;
 SELECT x.* INTO STRICT e FROM driver_pay.earning_events x JOIN driver_pay.evidence_approvals y ON y.id=x.approval_id
 WHERE y.work_record_id=w.id AND x.org_id=w.org_id;
 SELECT bool_or(c->>'kind' IN ('per_day','daily_guarantee')),bool_or(c->>'kind'='retainer')
 INTO need_day,need_retainer FROM jsonb_array_elements(v.rules->'components') c;
 SELECT coalesce(sum(t.sign*(c->>'amount_minor')::numeric),0) INTO base_delta
 FROM (VALUES(1,revised),(-1,e.calculation_result)) t(sign,result)
 CROSS JOIN LATERAL jsonb_array_elements(t.result->'lines') c
 WHERE c->>'kind' IN ('per_mile','per_job','hourly','minimum_job');
 FOR a IN SELECT * FROM driver_pay.earning_events x WHERE x.org_id=w.org_id AND x.driver_profile_id=w.driver_profile_id
 AND x.event_kind IN ('day','retainer') AND w.work_date BETWEEN x.period_start AND x.period_end ORDER BY x.id LOOP
  IF a.agreement_version_id<>v.id OR w.event<>'segment' OR
    (a.event_kind='day' AND NOT need_day) OR (a.event_kind='retainer' AND NOT need_retainer)
  THEN RAISE EXCEPTION 'DRIVER_PAY_AGGREGATE_MIXED_AGREEMENTS' USING ERRCODE='22023'; END IF;
  m:=driver_pay.aggregate_candidate(w.org_id,w.driver_profile_id,a.source_manifest->>'period_kind',a.period_start);
  IF m IS DISTINCT FROM a.source_manifest OR NOT (m->'work_sources' @> jsonb_build_array(jsonb_build_object('earning_id',e.id)))
  THEN RAISE EXCEPTION 'DRIVER_PAY_AGGREGATE_SOURCE_CHANGED' USING ERRCODE='22023'; END IF;
  checks:='[]';
  FOR item IN SELECT x.segment_id,(s->>'earning_id')::uuid earning_id FROM jsonb_array_elements(m->'work_sources') s
   JOIN driver_pay.work_records x ON x.id=(s->>'work_record_id')::uuid AND x.org_id=w.org_id ORDER BY x.id LOOP
   leg:=driver_pay.split_leg_status(w.org_id,item.segment_id);
   IF leg->>'status' NOT IN ('verified','not_split') THEN RAISE EXCEPTION 'DRIVER_PAY_SPLIT_VERIFICATION_REQUIRED' USING ERRCODE='22023'; END IF;
   checks:=checks||jsonb_build_array(leg);
   -- Fixed adjustments are separate entitlements, never guarantee base.
   IF EXISTS(SELECT 1 FROM driver_pay.earning_events z WHERE z.org_id=w.org_id AND z.related_earning_id IN (a.id,item.earning_id)
   AND (z.agreement_version_id<>v.id OR z.event_kind<>'adjustment' OR z.calculation_result IS DISTINCT FROM
    driver_pay.calculate_v1(v.rules,v.currency,v.currency_exponent,v.vat_mode,trim_scale(v.vat_rate)::text,z.calculation_context)))
   THEN RAISE EXCEPTION 'DRIVER_PAY_ADJUSTMENT_REVIEW_REQUIRED' USING ERRCODE='22023'; END IF;
   IF EXISTS(SELECT 1 FROM driver_pay.locked_settlement_lines l JOIN driver_pay.settlement_corrections sc ON sc.line_id=l.id
     WHERE l.org_id=w.org_id AND l.source_kind='earning' AND l.source_id IN (a.id,item.earning_id)
     AND NOT driver_pay.correction_evidence_current(w.org_id,sc.id))
   THEN RAISE EXCEPTION 'DRIVER_PAY_PERIOD_HAS_RELATED_CORRECTION' USING ERRCODE='22023'; END IF;
   IF a.event_kind='day' AND item.earning_id<>e.id THEN
    SELECT id INTO old_line FROM driver_pay.locked_settlement_lines WHERE org_id=w.org_id AND source_kind='earning' AND source_id=item.earning_id;
    prior:=driver_pay.prior_earning_proposal(w.org_id,old_line);
    IF prior.id IS NOT NULL THEN
     SELECT base_delta+coalesce(sum(t.sign*(c->>'amount_minor')::numeric),0) INTO base_delta
     FROM (VALUES(1,prior.source_snapshot->'calculation_result'),(-1,(SELECT calculation_result FROM driver_pay.earning_events WHERE id=item.earning_id))) t(sign,result)
     CROSS JOIN LATERAL jsonb_array_elements(t.result->'lines') c WHERE c->>'kind' IN ('per_mile','per_job','hourly','minimum_job');
    END IF;
   END IF;
  END LOOP;
  ctx:=m->'context';
  IF a.event_kind='day' THEN
   need_day:=false;
   ctx:=ctx||jsonb_build_object('day_fraction',a.calculation_context->'day_fraction',
     'day_other_base_minor',trim_scale((ctx->>'day_other_base_minor')::numeric+base_delta)::text);
  ELSE need_retainer:=false; END IF;
  calc:=driver_pay.calculate_v1(v.rules,v.currency,v.currency_exponent,v.vat_mode,trim_scale(v.vat_rate)::text,ctx);
  linked:='{}';
  prior_gross:=driver_pay.corrected_gross(w.org_id,'earning',a.id,a.gross_minor);
  IF (calc->>'gross_minor')::numeric<>prior_gross THEN
   SELECT l.* INTO dep FROM driver_pay.locked_settlement_lines l JOIN driver_pay.locked_settlements s ON s.id=l.settlement_id AND s.org_id=l.org_id
   WHERE l.org_id=w.org_id AND l.source_kind='earning' AND l.source_id=a.id AND a.event_kind='day'
   AND (s.driver_profile_id,s.currency,s.currency_exponent,l.net_minor,l.vat_minor,l.gross_minor)=
       (w.driver_profile_id,v.currency,v.currency_exponent,a.net_minor,a.vat_minor,a.gross_minor);
   IF NOT FOUND THEN RAISE EXCEPTION 'DRIVER_PAY_LINKED_PERIOD_LOCK_REQUIRED' USING ERRCODE='22023'; END IF;
   dep:=driver_pay.effective_lock_line(w.org_id,dep.id);
   IF ((calc->>'gross_minor')::numeric-dep.gross_minor)*((revised->>'gross_minor')::numeric-driver_pay.corrected_gross(w.org_id,'earning',e.id,e.gross_minor))>=0
   THEN RAISE EXCEPTION 'DRIVER_PAY_PERIOD_REVIEW_REQUIRED' USING ERRCODE='22023'; END IF;
   linked:=jsonb_build_object('linked',jsonb_build_object('line_id',dep.id,'settlement_id',dep.settlement_id,
     'original',jsonb_build_object('net_minor',dep.net_minor::text,'vat_minor',dep.vat_minor::text,'gross_minor',dep.gross_minor::text),
     'corrected',calc,'net_minor',((calc->>'net_minor')::numeric-dep.net_minor)::text,
     'vat_minor',((calc->>'vat_minor')::numeric-dep.vat_minor)::text,'gross_minor',((calc->>'gross_minor')::numeric-dep.gross_minor)::text));
  END IF;
  periods:=periods||(linked||jsonb_build_object('id',a.id,'period_kind',m->>'period_kind','period_start',a.period_start,
   'period_end',a.period_end,'source',m->>'fingerprint','checks',checks,'context',ctx,'result',calc));
 END LOOP;
 IF need_day OR need_retainer THEN RAISE EXCEPTION 'DRIVER_PAY_APPROVED_PERIOD_REQUIRED' USING ERRCODE='22023'; END IF;
 RETURN periods;
END $$;
CREATE OR REPLACE FUNCTION driver_pay.source_current(p_org uuid,p_kind text,p_id uuid) RETURNS text
LANGUAGE plpgsql STABLE SET search_path='' AS $$
DECLARE st text; corrected_id uuid;
BEGIN
 SELECT c.id INTO corrected_id FROM driver_pay.locked_settlement_lines l
 JOIN driver_pay.settlement_corrections c ON c.line_id=l.id AND c.org_id=l.org_id
 JOIN driver_pay.correction_details d ON d.correction_id=c.id
 WHERE l.org_id=p_org AND l.source_kind=p_kind AND l.source_id=p_id ORDER BY driver_pay.correction_evidence_current(p_org,c.id),c.entry_no DESC LIMIT 1;
 IF p_kind='correction' THEN
  SELECT d.correction_id INTO corrected_id FROM driver_pay.correction_details d WHERE d.org_id=p_org AND d.correction_id=p_id;
 END IF;
 IF corrected_id IS NOT NULL THEN
  RETURN CASE WHEN driver_pay.correction_evidence_current(p_org,corrected_id) THEN 'payable' ELSE 'held:DRIVER_PAY_CORRECTION_EVIDENCE_CHANGED' END;
 END IF;
 IF p_kind='earning' THEN SELECT driver_pay.earning_state(e) INTO st FROM driver_pay.earning_events e WHERE e.id=p_id AND e.org_id=p_org;
 ELSIF p_kind='expense' THEN SELECT driver_pay.expense_eligibility(e) INTO st FROM driver_pay.expense_approvals e WHERE e.id=p_id AND e.org_id=p_org;
 ELSIF p_kind='correction' THEN SELECT 'payable' INTO st FROM driver_pay.settlement_corrections e WHERE e.id=p_id AND e.org_id=p_org;
 ELSIF p_kind='opening_balance' THEN SELECT 'payable' INTO st FROM driver_pay.opening_balances e WHERE e.id=p_id AND e.org_id=p_org;
 END IF;
 RETURN coalesce(st,'held:DRIVER_PAY_MISSING_SOURCE');
END $$;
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
CREATE OR REPLACE FUNCTION public.driver_pay_approve_partial_correction(p_org_id uuid,p_line_id uuid,p_corrected_net_minor text,p_corrected_vat_minor text,
 p_fingerprint text,p_evidence_reference text,p_review_reference text,p_reason text,p_request_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE actor record; l driver_pay.locked_settlement_lines%ROWTYPE; s driver_pay.locked_settlements%ROWTYPE; c driver_pay.settlement_corrections%ROWTYPE;
 d driver_pay.correction_details%ROWTYPE; additional driver_pay.locked_settlements%ROWTYPE; m jsonb; bundle jsonb; primary_row driver_pay.settlement_corrections%ROWTYPE;
BEGIN
 SELECT * INTO actor FROM driver_pay.require_agreement_org(p_org_id,'driver_pay.settlements.correct');
 PERFORM driver_pay.require_ledger_request(p_request_id,p_reason);
 IF p_review_reference IS NULL OR length(btrim(p_review_reference)) NOT BETWEEN 1 AND 500 THEN RAISE EXCEPTION 'DRIVER_PAY_REVIEW_REFERENCE_REQUIRED' USING ERRCODE='22023'; END IF;
 IF p_evidence_reference IS NULL OR length(btrim(p_evidence_reference)) NOT BETWEEN 1 AND 500 THEN RAISE EXCEPTION 'DRIVER_PAY_EVIDENCE_REFERENCE_REQUIRED' USING ERRCODE='22023'; END IF;
 SELECT * INTO l FROM driver_pay.locked_settlement_lines WHERE id=p_line_id AND org_id=p_org_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'DRIVER_PAY_SETTLEMENT_LINE_NOT_FOUND' USING ERRCODE='42501'; END IF;
 SELECT * INTO s FROM driver_pay.locked_settlements WHERE id=l.settlement_id AND org_id=p_org_id;
 PERFORM driver_pay.ledger_lock(p_org_id,s.driver_profile_id);
 SELECT * INTO c FROM driver_pay.settlement_corrections WHERE org_id=p_org_id AND request_id=p_request_id;
 IF FOUND THEN
  SELECT * INTO d FROM driver_pay.correction_details WHERE correction_id=c.id;
  IF NOT FOUND OR ROW(c.line_id,d.corrected_net_minor::text,d.corrected_vat_minor::text,d.evidence_reference,c.review_reference,c.reason,CASE WHEN EXISTS(SELECT 1 FROM driver_pay.correction_details child WHERE child.linked_parent=c.id) THEN 'linked:' ELSE '' END||d.review_fingerprint)
   IS DISTINCT FROM ROW(p_line_id,p_corrected_net_minor,p_corrected_vat_minor,btrim(p_evidence_reference),btrim(p_review_reference),btrim(p_reason),p_fingerprint)
  THEN RAISE EXCEPTION 'DRIVER_PAY_REQUEST_CONFLICT' USING ERRCODE='23505'; END IF;
  RETURN driver_pay.correction_result(c);
 END IF;
 -- The older generic correction RPC is also guarded, so it cannot bypass
 -- independent verification by submitting the exact amount directly.
 IF l.source_kind='earning' THEN
  PERFORM driver_pay.require_agreement_org(p_org_id,'driver_pay.earnings.approve');
  IF (driver_pay.latest_earning_correction(p_org_id,p_line_id)).recorded_by=actor.user_id
  THEN RAISE EXCEPTION 'DRIVER_PAY_INDEPENDENT_CORRECTION_CHECK_REQUIRED' USING ERRCODE='42501'; END IF;
  IF p_evidence_reference IS DISTINCT FROM (driver_pay.latest_earning_correction(p_org_id,p_line_id)).document_id::text
   AND (driver_pay.latest_earning_correction(p_org_id,p_line_id)).id IS NOT NULL
  THEN RAISE EXCEPTION 'DRIVER_PAY_CORRECTION_DOCUMENT_REQUIRED' USING ERRCODE='22023'; END IF;
 END IF;
 m:=driver_pay.partial_correction_candidate(p_org_id,p_line_id,p_corrected_net_minor,p_corrected_vat_minor);
 IF (CASE WHEN m ? 'linked' THEN 'linked:' ELSE '' END || (m->>'fingerprint')) IS DISTINCT FROM p_fingerprint THEN RAISE EXCEPTION 'DRIVER_PAY_CORRECTION_REVIEW_CHANGED' USING ERRCODE='22023'; END IF;
 bundle:=m;
 FOR m IN SELECT value FROM jsonb_array_elements(jsonb_build_array(bundle)||CASE WHEN bundle ? 'linked' THEN jsonb_build_array(bundle->'linked') ELSE '[]'::jsonb END) WITH ORDINALITY ORDER BY ordinality LOOP
 l:=driver_pay.effective_lock_line(p_org_id,(m->>'line_id')::uuid);
 SELECT * INTO STRICT s FROM driver_pay.locked_settlements WHERE id=l.settlement_id AND org_id=p_org_id;
 INSERT INTO driver_pay.settlement_corrections(org_id,settlement_id,line_id,net_delta,vat_delta,gross_delta,reduction_minor,reason,review_reference,request_id,created_by)
 VALUES(p_org_id,s.id,l.id,(m->>'net_minor')::numeric,(m->>'vat_minor')::numeric,(m->>'gross_minor')::numeric,(m->>'reduction_minor')::numeric,
  btrim(p_reason),btrim(p_review_reference),CASE WHEN primary_row.id IS NULL THEN p_request_id ELSE gen_random_uuid() END,actor.user_id) RETURNING * INTO c;
 INSERT INTO driver_pay.correction_details(correction_id,org_id,correction_kind,original_net_minor,original_vat_minor,original_gross_minor,
  corrected_net_minor,corrected_vat_minor,corrected_gross_minor,evidence_reference,review_fingerprint,source_evidence_fingerprint,linked_parent)
 VALUES(c.id,p_org_id,m->>'correction_kind',l.net_minor,l.vat_minor,l.gross_minor,(m->'corrected'->>'net_minor')::numeric,(m->'corrected'->>'vat_minor')::numeric,
  (m->'corrected'->>'gross_minor')::numeric,btrim(p_evidence_reference),bundle->>'fingerprint',m->>'source_evidence_fingerprint',primary_row.id);
 IF primary_row.id IS NULL THEN primary_row:=c; END IF;
 IF (m->>'credit_minor')::numeric>0 THEN
  INSERT INTO driver_pay.driver_credits(org_id,driver_profile_id,currency,currency_exponent,source_kind,source_id,amount_minor)
  VALUES(p_org_id,s.driver_profile_id,s.currency,s.currency_exponent,'correction',c.id,(m->>'credit_minor')::numeric);
 ELSIF c.gross_delta>0 THEN
  -- An increase is a separately locked obligation, offset by available credits.
  INSERT INTO driver_pay.locked_settlements(org_id,driver_profile_id,kind,currency,currency_exponent,net_minor,vat_minor,gross_minor,snapshot,review_fingerprint,reason,request_id,approved_by)
  VALUES(p_org_id,s.driver_profile_id,'correction',s.currency,s.currency_exponent,c.net_delta,c.vat_delta,c.gross_delta,m,bundle->>'fingerprint',c.reason,gen_random_uuid(),actor.user_id) RETURNING * INTO additional;
  INSERT INTO driver_pay.locked_settlement_lines(org_id,settlement_id,source_kind,source_id,snapshot,net_minor,vat_minor,gross_minor)
  VALUES(p_org_id,additional.id,'correction',c.id,m,c.net_delta,c.vat_delta,c.gross_delta);

 END IF;
 INSERT INTO driver_pay.audit_events(actor_user_id,actor_role,org_id,entity_type,entity_id,action,reason,new_values)
 VALUES(actor.user_id,actor.role,p_org_id,'settlement_correction',c.id,CASE m->>'correction_kind' WHEN 'partial' THEN 'partially_corrected' ELSE 'replaced' END,c.reason,
  m||jsonb_build_object('review_id',primary_row.id,'correction',to_jsonb(c),'evidence_reference',btrim(p_evidence_reference)));
 END LOOP;
 -- Allocate only after both rows exist so a paid reduction offsets the increase.
 IF additional.id IS NOT NULL THEN PERFORM driver_pay.apply_lock_credits(additional); END IF;
 RETURN driver_pay.correction_result(primary_row);
END $$;
CREATE OR REPLACE FUNCTION public.driver_pay_propose_earning_correction(p_org_id uuid,p_line_id uuid,p_approved_facts jsonb,p_document_id uuid,p_reason text,p_request_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE actor record; w driver_pay.work_records%ROWTYPE; p driver_pay.earning_correction_proposals%ROWTYPE; m jsonb; calc jsonb;
BEGIN
 SELECT * INTO actor FROM driver_pay.require_agreement_org(p_org_id,'driver_pay.settlements.correct');
 PERFORM driver_pay.require_agreement_org(p_org_id,'driver_pay.earnings.record');
 PERFORM driver_pay.require_ledger_request(p_request_id,p_reason);
 w:=driver_pay.earning_correction_work(p_org_id,p_line_id);
 PERFORM driver_pay.ledger_lock(p_org_id,w.driver_profile_id);
 SELECT * INTO p FROM driver_pay.earning_correction_proposals WHERE org_id=p_org_id AND request_id=p_request_id;
 IF FOUND THEN
  IF ROW(p.line_id,p.approved_facts,p.document_id,p.reason,p.recorded_by) IS DISTINCT FROM ROW(p_line_id,p_approved_facts,p_document_id,btrim(p_reason),actor.user_id)
  THEN RAISE EXCEPTION 'DRIVER_PAY_REQUEST_CONFLICT' USING ERRCODE='23505'; END IF;
  RETURN public.driver_pay_get_earning_correction(p_org_id,p_line_id);
 END IF;
 IF EXISTS(SELECT 1 FROM driver_pay.settlement_corrections sc WHERE sc.line_id=p_line_id AND sc.org_id=p_org_id AND NOT driver_pay.correction_evidence_current(p_org_id,sc.id))
 THEN RAISE EXCEPTION 'DRIVER_PAY_LINE_ALREADY_CORRECTED' USING ERRCODE='23505'; END IF;
 m:=driver_pay.earning_correction_snapshot(p_org_id,p_line_id,p_approved_facts,p_document_id);
 calc:=m->'calculation_result';
 INSERT INTO driver_pay.earning_correction_proposals(org_id,line_id,revision,approved_facts,document_id,source_snapshot,reason,recorded_by,request_id)
 VALUES(p_org_id,p_line_id,coalesce((SELECT max(revision) FROM driver_pay.earning_correction_proposals WHERE line_id=p_line_id),0)+1,
 p_approved_facts,p_document_id,m,btrim(p_reason),actor.user_id,p_request_id) RETURNING * INTO p;
 -- Refuse unchanged, zero, stale, or otherwise invalid monetary proposals.
 PERFORM driver_pay.partial_correction_candidate(p_org_id,p_line_id,calc->>'net_minor',calc->>'vat_minor');
 INSERT INTO driver_pay.audit_events(actor_user_id,actor_role,org_id,entity_type,entity_id,action,reason,new_values)
 VALUES(actor.user_id,actor.role,p_org_id,'earning_correction_proposal',p.id,'recalculation_proposed',p.reason,to_jsonb(p));
 RETURN public.driver_pay_get_earning_correction(p_org_id,p_line_id);
END $$;
CREATE OR REPLACE FUNCTION public.driver_pay_get_earning_correction(p_org_id uuid,p_line_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE actor record; w driver_pay.work_records%ROWTYPE; p driver_pay.earning_correction_proposals%ROWTYPE;
 docs jsonb; preview jsonb; issue text; prior driver_pay.earning_correction_proposals%ROWTYPE; calc jsonb;
BEGIN
 SELECT * INTO actor FROM driver_pay.require_agreement_org(p_org_id,'driver_pay.settlements.correct');
 PERFORM driver_pay.require_agreement_org(p_org_id,'driver_pay.earnings.view');
 w:=driver_pay.earning_correction_work(p_org_id,p_line_id);
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',d.id,'filename',d.original_filename,'stage',d.stage,'captured_at',d.captured_at) ORDER BY d.captured_at,d.id),'[]'::jsonb)
 INTO docs FROM public.evidence_items d WHERE d.org_id=p_org_id AND d.job_id=w.job_id AND d.run_id=w.run_id AND d.archived_at IS NULL
 AND d.category='document' AND d.review_status<>'rejected' AND nullif(btrim(d.storage_path),'') IS NOT NULL
 AND (w.evidence_manifest->>'split_proof_id' IS NULL OR d.captured_by=(SELECT user_id FROM public.driver_profiles WHERE id=w.driver_profile_id AND org_id=p_org_id));
 p:=driver_pay.latest_earning_correction(p_org_id,p_line_id);
 prior:=driver_pay.prior_earning_proposal(p_org_id,p_line_id);
 IF prior.id=p.id THEN p:=NULL; END IF;
 IF p.id IS NOT NULL THEN
  calc:=p.source_snapshot->'calculation_result';
  BEGIN
   preview:=driver_pay.partial_correction_candidate(p_org_id,p_line_id,calc->>'net_minor',calc->>'vat_minor');
  EXCEPTION WHEN SQLSTATE '22023' OR SQLSTATE '42501' OR SQLSTATE '23505' THEN issue:=SQLERRM;
  END;
 END IF;
 RETURN jsonb_build_object('job_id',w.job_id,'agreement_version_id',w.agreement_version_id,'unlocked_day',(SELECT jsonb_build_object('date',a.period_start,'id',a.id) FROM driver_pay.earning_events a
 WHERE a.org_id=p_org_id AND a.driver_profile_id=w.driver_profile_id AND a.event_kind='day' AND a.period_start=w.work_date
 AND a.agreement_version_id=w.agreement_version_id AND NOT EXISTS(SELECT 1 FROM driver_pay.locked_settlement_lines l
 WHERE l.org_id=p_org_id AND l.source_kind='earning' AND l.source_id=a.id) LIMIT 1),
 'original_facts',coalesce(prior.approved_facts,w.approved_facts),
 'documents',docs,'proposal',CASE WHEN p.id IS NULL THEN NULL ELSE jsonb_build_object('id',p.id,'document_id',p.document_id,
 'approved_facts',p.approved_facts,'reason',p.reason,'recorded_by',p.recorded_by,'recorded_at',p.recorded_at,'is_own',p.recorded_by=actor.user_id) END,
 'preview',preview,'issue',issue);
END $$;
CREATE OR REPLACE FUNCTION public.driver_pay_list_correction_details(p_org_id uuid,p_settlement_id uuid) RETURNS SETOF jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
BEGIN
 PERFORM driver_pay.require_agreement_org(p_org_id,'driver_pay.settlements.view');
 RETURN QUERY SELECT driver_pay.correction_result(c)||jsonb_build_object('original_gross_minor',coalesce((SELECT d.original_gross_minor FROM driver_pay.correction_details d WHERE d.correction_id=c.id),l.gross_minor)::text)
 FROM driver_pay.settlement_corrections c JOIN driver_pay.locked_settlement_lines l ON l.id=c.line_id
 WHERE c.org_id=p_org_id AND c.settlement_id=p_settlement_id ORDER BY c.created_at,c.id;
END $$;
CREATE OR REPLACE FUNCTION driver_pay.locked_json(s driver_pay.locked_settlements) RETURNS jsonb
LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT to_jsonb(s)||driver_pay.settlement_amounts(s.id)||jsonb_build_object('gross_minor',s.gross_minor::text,'net_minor',s.net_minor::text,'vat_minor',s.vat_minor::text,
 'period',(SELECT to_jsonb(p) FROM driver_pay.settlement_periods p WHERE p.id=s.period_id),
 'lines',coalesce((SELECT jsonb_agg(jsonb_build_object('id',l.id,'source_kind',l.source_kind,'source_id',l.source_id,'source_date',l.snapshot->>'source_date',
 'can_revise',CASE WHEN l.source_kind='earning' THEN (driver_pay.prior_earning_proposal(l.org_id,l.id)).id IS NOT NULL ELSE false END,
 'current_gross_minor',driver_pay.corrected_gross(l.org_id,l.source_kind,l.source_id,l.gross_minor)::text,
 'event_kind',l.snapshot->>'event_kind','gross_minor',l.gross_minor::text,'net_minor',l.net_minor::text,'vat_minor',l.vat_minor::text,
 'state',CASE WHEN EXISTS(SELECT 1 FROM driver_pay.settlement_corrections c WHERE c.line_id=l.id) THEN 'corrected' ELSE driver_pay.source_current(l.org_id,l.source_kind,l.source_id) END) ORDER BY l.id)
 FROM driver_pay.locked_settlement_lines l WHERE l.settlement_id=s.id),'[]'::jsonb),
 'corrections',coalesce((SELECT jsonb_agg(jsonb_build_object('id',c.id,'gross_delta',c.gross_delta::text,'reduction_minor',c.reduction_minor::text,'created_at',c.created_at,'reason',c.reason) ORDER BY c.created_at,c.id) FROM driver_pay.settlement_corrections c WHERE c.settlement_id=s.id),'[]'::jsonb))
$$;
