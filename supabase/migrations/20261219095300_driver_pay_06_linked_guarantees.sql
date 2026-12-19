-- Two immutable entries share one review and transaction. Only an independently
-- recalculated dependent line may reach zero through this path.
ALTER TABLE driver_pay.correction_details ADD COLUMN IF NOT EXISTS linked_parent uuid UNIQUE REFERENCES driver_pay.correction_details(correction_id);
DO $$ DECLARE k text; BEGIN
 SELECT conname INTO k FROM pg_constraint WHERE conrelid='driver_pay.correction_details'::regclass AND contype='c'
 AND pg_get_constraintdef(oid) LIKE '%corrected_gross_minor <>%OR%corrected_net_minor <>%' AND pg_get_constraintdef(oid) NOT LIKE '%linked_parent%';
 IF k IS NOT NULL THEN EXECUTE format('ALTER TABLE driver_pay.correction_details DROP CONSTRAINT %I',k); END IF;
END $$;
ALTER TABLE driver_pay.correction_details DROP CONSTRAINT IF EXISTS correction_positive_or_linked;
ALTER TABLE driver_pay.correction_details ADD CONSTRAINT correction_positive_or_linked CHECK(corrected_gross_minor<>0 OR corrected_net_minor<>0 OR linked_parent IS NOT NULL);
CREATE OR REPLACE FUNCTION driver_pay.correction_periods(w driver_pay.work_records, revised jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path='' SET timezone='UTC' AS $$
DECLARE v driver_pay.agreement_versions%ROWTYPE; a driver_pay.earning_events%ROWTYPE;
 e driver_pay.earning_events%ROWTYPE; m jsonb; ctx jsonb; calc jsonb; periods jsonb:='[]';
 need_day boolean; need_retainer boolean; base_delta numeric; item record; leg jsonb; checks jsonb; linked jsonb; dep driver_pay.locked_settlement_lines%ROWTYPE;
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
     WHERE l.org_id=w.org_id AND l.source_kind='earning' AND ((l.source_id=a.id AND NOT EXISTS(
      SELECT 1 FROM driver_pay.correction_details cd JOIN driver_pay.settlement_corrections parent ON parent.id=cd.linked_parent
      JOIN driver_pay.locked_settlement_lines pl ON pl.id=parent.line_id
      WHERE cd.correction_id=sc.id AND pl.source_kind='earning' AND pl.source_id=e.id AND pl.org_id=w.org_id)) OR (l.source_id=item.earning_id AND l.source_id<>e.id)))
   THEN RAISE EXCEPTION 'DRIVER_PAY_PERIOD_HAS_RELATED_CORRECTION' USING ERRCODE='22023'; END IF;
  END LOOP;
  ctx:=m->'context';
  IF a.event_kind='day' THEN
   need_day:=false;
   ctx:=ctx||jsonb_build_object('day_fraction',a.calculation_context->'day_fraction',
     'day_other_base_minor',trim_scale((ctx->>'day_other_base_minor')::numeric+base_delta)::text);
  ELSE need_retainer:=false; END IF;
  calc:=driver_pay.calculate_v1(v.rules,v.currency,v.currency_exponent,v.vat_mode,trim_scale(v.vat_rate)::text,ctx);
  linked:='{}';
  IF calc IS DISTINCT FROM a.calculation_result THEN
   SELECT l.* INTO dep FROM driver_pay.locked_settlement_lines l JOIN driver_pay.locked_settlements s ON s.id=l.settlement_id AND s.org_id=l.org_id
   WHERE l.org_id=w.org_id AND l.source_kind='earning' AND l.source_id=a.id AND a.event_kind='day'
   AND (s.driver_profile_id,s.currency,s.currency_exponent,l.net_minor,l.vat_minor,l.gross_minor)=
       (w.driver_profile_id,v.currency,v.currency_exponent,a.net_minor,a.vat_minor,a.gross_minor);
   IF NOT FOUND OR ((calc->>'gross_minor')::numeric-a.gross_minor)*((revised->>'gross_minor')::numeric-e.gross_minor)>=0
   THEN RAISE EXCEPTION 'DRIVER_PAY_LINKED_PERIOD_LOCK_REQUIRED' USING ERRCODE='22023'; END IF;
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
CREATE OR REPLACE FUNCTION driver_pay.correction_evidence_current(p_org uuid,p_correction uuid) RETURNS boolean
LANGUAGE plpgsql STABLE SET search_path='' AS $$
DECLARE d driver_pay.correction_details%ROWTYPE; line_id uuid;
BEGIN
 SELECT * INTO d FROM driver_pay.correction_details WHERE correction_id=p_correction AND org_id=p_org;
 IF NOT FOUND OR d.source_evidence_fingerprint IS NULL THEN RETURN false; END IF;
 IF d.linked_parent IS NOT NULL THEN
  SELECT * INTO d FROM driver_pay.correction_details WHERE correction_id=d.linked_parent AND org_id=p_org;
  IF NOT FOUND THEN RETURN false; END IF;
 END IF;
 SELECT c.line_id INTO line_id FROM driver_pay.settlement_corrections c WHERE c.id=d.correction_id AND c.org_id=p_org;
 RETURN driver_pay.verified_source_correction(p_org,line_id,d.corrected_net_minor,d.corrected_vat_minor)=d.source_evidence_fingerprint;
EXCEPTION WHEN SQLSTATE '22023' OR SQLSTATE '42501' OR SQLSTATE '23505' THEN RETURN false;
END $$;
CREATE OR REPLACE FUNCTION driver_pay.partial_correction_candidate(p_org uuid,p_line uuid,p_net text,p_vat text) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path='' AS $$
DECLARE l driver_pay.locked_settlement_lines%ROWTYPE; s driver_pay.locked_settlements%ROWTYPE;
 net numeric; vat numeric; gross numeric; delta numeric; due numeric; reduction numeric; kind text; m jsonb; evidence_fp text; dep jsonb; change numeric;
BEGIN
 SELECT * INTO l FROM driver_pay.locked_settlement_lines WHERE id=p_line AND org_id=p_org;
 IF NOT FOUND THEN RAISE EXCEPTION 'DRIVER_PAY_SETTLEMENT_LINE_NOT_FOUND' USING ERRCODE='42501'; END IF;
 SELECT * INTO s FROM driver_pay.locked_settlements WHERE id=l.settlement_id AND org_id=p_org;
 IF l.source_kind NOT IN ('earning','expense') OR EXISTS(SELECT 1 FROM driver_pay.settlement_corrections WHERE line_id=l.id) THEN RAISE EXCEPTION 'DRIVER_PAY_LINE_ALREADY_CORRECTED' USING ERRCODE='23505'; END IF;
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
 SELECT * INTO STRICT l FROM driver_pay.locked_settlement_lines WHERE id=(m->>'line_id')::uuid AND org_id=p_org_id;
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
