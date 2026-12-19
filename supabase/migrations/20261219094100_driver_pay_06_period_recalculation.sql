-- Validate all approved service in the affected day or retainer period.
-- Never post a segment delta alone if another entitlement would change.
CREATE OR REPLACE FUNCTION driver_pay.correction_periods(w driver_pay.work_records, revised jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path='' SET timezone='UTC' AS $$
DECLARE v driver_pay.agreement_versions%ROWTYPE; a driver_pay.earning_events%ROWTYPE;
 e driver_pay.earning_events%ROWTYPE; m jsonb; ctx jsonb; calc jsonb; periods jsonb:='[]';
 need_day boolean; need_retainer boolean; base_delta numeric; item record; leg jsonb; checks jsonb;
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
   IF EXISTS(SELECT 1 FROM driver_pay.earning_events z WHERE z.org_id=w.org_id AND z.related_earning_id IN (a.id,item.earning_id))
   OR EXISTS(SELECT 1 FROM driver_pay.locked_settlement_lines l JOIN driver_pay.settlement_corrections sc ON sc.line_id=l.id
     WHERE l.org_id=w.org_id AND l.source_kind='earning' AND (l.source_id=a.id OR (l.source_id=item.earning_id AND l.source_id<>e.id)))
   THEN RAISE EXCEPTION 'DRIVER_PAY_PERIOD_HAS_RELATED_CORRECTION' USING ERRCODE='22023'; END IF;
  END LOOP;
  ctx:=m->'context';
  IF a.event_kind='day' THEN
   need_day:=false;
   ctx:=ctx||jsonb_build_object('day_fraction',a.calculation_context->'day_fraction',
     'day_other_base_minor',trim_scale((ctx->>'day_other_base_minor')::numeric+base_delta)::text);
  ELSE need_retainer:=false; END IF;
  calc:=driver_pay.calculate_v1(v.rules,v.currency,v.currency_exponent,v.vat_mode,trim_scale(v.vat_rate)::text,ctx);
  IF calc IS DISTINCT FROM a.calculation_result THEN
   RAISE EXCEPTION 'DRIVER_PAY_LINKED_PERIOD_CORRECTION_REQUIRED' USING ERRCODE='22023';
  END IF;
  periods:=periods||jsonb_build_object('id',a.id,'period_kind',m->>'period_kind','period_start',a.period_start,
   'period_end',a.period_end,'source',m->>'fingerprint','checks',checks,'context',ctx,'result',calc);
 END LOOP;
 IF need_day OR need_retainer THEN RAISE EXCEPTION 'DRIVER_PAY_APPROVED_PERIOD_REQUIRED' USING ERRCODE='22023'; END IF;
 RETURN periods;
END $$;
REVOKE ALL ON FUNCTION driver_pay.correction_periods(driver_pay.work_records,jsonb) FROM PUBLIC,anon,authenticated,service_role;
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
 IF NOT FOUND OR EXISTS(SELECT 1 FROM driver_pay.earning_events x WHERE x.org_id=p_org AND x.related_earning_id=e.id)
 THEN RAISE EXCEPTION 'DRIVER_PAY_AGGREGATE_CORRECTION_REVIEW_REQUIRED' USING ERRCODE='22023'; END IF;
 SELECT x.* INTO w FROM driver_pay.work_records x JOIN driver_pay.evidence_approvals a ON a.work_record_id=x.id AND a.org_id=x.org_id
 WHERE a.id=e.approval_id AND x.org_id=p_org;
 IF NOT FOUND OR ROW(w.driver_profile_id,w.agreement_version_id,w.event,w.work_date,w.work_date,w.calculation_context,w.id::text,w.evidence_fingerprint)
 IS DISTINCT FROM ROW(e.driver_profile_id,e.agreement_version_id,e.event_kind,e.period_start,e.period_end,e.calculation_context,e.source_manifest->>'work_record_id',e.source_manifest->>'evidence_fingerprint')
 THEN RAISE EXCEPTION 'DRIVER_PAY_CORRECTION_SOURCE_IDENTITY_CHANGED' USING ERRCODE='22023'; END IF;
 RETURN w;
END $$;

CREATE OR REPLACE FUNCTION driver_pay.earning_correction_snapshot(p_org uuid,p_line uuid,p_facts jsonb,p_document uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path='' SET timezone='UTC' AS $$
DECLARE w driver_pay.work_records%ROWTYPE; v driver_pay.agreement_versions%ROWTYPE;
 d public.evidence_items%ROWTYPE; m jsonb; leg jsonb; periods jsonb; ctx jsonb; calc jsonb;
BEGIN
 w:=driver_pay.earning_correction_work(p_org,p_line);
 m:=driver_pay.evidence_candidate(p_org,w.segment_id);
 -- New supporting documents may be introduced; no changes to the route,
 -- run, original inspections, other work identity, or signed abort terms.
 IF (m-'fingerprint'-'evidence_hashes') IS DISTINCT FROM (w.evidence_manifest-'fingerprint'-'evidence_hashes')
 THEN RAISE EXCEPTION 'DRIVER_PAY_CORRECTION_SOURCE_IDENTITY_CHANGED' USING ERRCODE='22023'; END IF;
 leg:=driver_pay.split_leg_status(p_org,w.segment_id);
 IF leg->>'status' NOT IN ('not_split','verified')
 THEN RAISE EXCEPTION 'DRIVER_PAY_SPLIT_VERIFICATION_REQUIRED' USING ERRCODE='22023'; END IF;
 SELECT * INTO d FROM public.evidence_items WHERE id=p_document AND org_id=p_org AND job_id=w.job_id AND run_id=w.run_id
 AND archived_at IS NULL AND category='document' AND review_status<>'rejected' AND nullif(btrim(storage_path),'') IS NOT NULL
 AND (leg->>'status'='not_split' OR captured_by=(SELECT user_id FROM public.driver_profiles WHERE id=w.driver_profile_id AND org_id=p_org));
 IF NOT FOUND THEN RAISE EXCEPTION 'DRIVER_PAY_CORRECTION_DOCUMENT_REQUIRED' USING ERRCODE='22023'; END IF;
 SELECT * INTO v FROM driver_pay.agreement_versions WHERE id=w.agreement_version_id AND org_id=p_org AND driver_profile_id=w.driver_profile_id;
 ctx:=driver_pay.work_context(m,p_facts);
 calc:=driver_pay.calculate_v1(v.rules,v.currency,v.currency_exponent,v.vat_mode,trim_scale(v.vat_rate)::text,ctx);
 leg:=jsonb_build_object('split_verification',leg);
 periods:=driver_pay.correction_periods(w,calc);
 IF periods<>'[]'::jsonb THEN
  leg:=leg||jsonb_build_object('period_reviews',periods);
 END IF;
 RETURN leg||jsonb_build_object('work_record_id',w.id,'agreement_version_id',v.id,'evidence_fingerprint',m->>'fingerprint',
  'document_id',d.id,'document_hash',driver_pay.pay_hash(to_jsonb(d)),
  'calculation_context',ctx,'calculation_result',calc);
END $$;
