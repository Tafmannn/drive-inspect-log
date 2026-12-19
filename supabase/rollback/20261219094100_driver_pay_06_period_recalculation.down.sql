DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM driver_pay.earning_correction_proposals WHERE source_snapshot ? 'period_reviews')
 THEN RAISE EXCEPTION 'DRIVER_PAY_ROLLBACK_CORRECTION_HISTORY_EXISTS'; END IF;
END $$;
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
 IF NOT FOUND OR EXISTS(SELECT 1 FROM jsonb_array_elements(v.rules->'components') c WHERE c->>'kind' IN ('per_day','daily_guarantee','retainer'))
 OR EXISTS(SELECT 1 FROM driver_pay.earning_events x WHERE x.org_id=p_org AND x.driver_profile_id=e.driver_profile_id
  AND (x.related_earning_id=e.id OR (x.event_kind IN ('day','retainer') AND x.period_start<=e.period_end AND x.period_end>=e.period_start)))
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
 d public.evidence_items%ROWTYPE; m jsonb; leg jsonb; ctx jsonb; calc jsonb;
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
 RETURN jsonb_build_object('work_record_id',w.id,'agreement_version_id',v.id,'evidence_fingerprint',m->>'fingerprint',
  'split_verification',leg,'document_id',d.id,'document_hash',driver_pay.pay_hash(to_jsonb(d)),
  'calculation_context',ctx,'calculation_result',calc);
END $$;

DROP FUNCTION driver_pay.correction_periods(driver_pay.work_records,jsonb);
