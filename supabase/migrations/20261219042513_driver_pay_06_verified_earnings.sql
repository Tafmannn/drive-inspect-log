-- Verified recalculation of individual locked segment/abort entitlements.
-- The administrator supplies facts, never a replacement amount or rate.
-- A second administrator reviews the document and exact server calculation.
-- Aggregate entitlements, related adjustments and route changes remain held.
CREATE TABLE IF NOT EXISTS driver_pay.earning_correction_proposals (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 org_id uuid NOT NULL, line_id uuid NOT NULL,
 revision integer NOT NULL CHECK(revision>0),
 approved_facts jsonb NOT NULL CHECK(jsonb_typeof(approved_facts)='object'),
 document_id uuid NOT NULL,
 source_snapshot jsonb NOT NULL CHECK(jsonb_typeof(source_snapshot)='object'),
 reason text NOT NULL CHECK(length(btrim(reason)) BETWEEN 1 AND 1000),
 recorded_by uuid NOT NULL, recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 request_id uuid NOT NULL,
 FOREIGN KEY(line_id,org_id) REFERENCES driver_pay.locked_settlement_lines(id,org_id) ON DELETE RESTRICT,
 UNIQUE(line_id,revision), UNIQUE(org_id,request_id)
);
ALTER TABLE driver_pay.earning_correction_proposals ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON driver_pay.earning_correction_proposals FROM PUBLIC,anon,authenticated,service_role;
DROP TRIGGER IF EXISTS earning_correction_proposals_immutable ON driver_pay.earning_correction_proposals;
CREATE TRIGGER earning_correction_proposals_immutable BEFORE UPDATE OR DELETE ON driver_pay.earning_correction_proposals
 FOR EACH ROW EXECUTE FUNCTION driver_pay.reject_agreement_mutation();
DROP TRIGGER IF EXISTS earning_correction_proposals_no_truncate ON driver_pay.earning_correction_proposals;
CREATE TRIGGER earning_correction_proposals_no_truncate BEFORE TRUNCATE ON driver_pay.earning_correction_proposals
 FOR EACH STATEMENT EXECUTE FUNCTION driver_pay.reject_agreement_mutation();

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

CREATE OR REPLACE FUNCTION driver_pay.latest_earning_correction(p_org uuid,p_line uuid) RETURNS driver_pay.earning_correction_proposals
LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT p FROM driver_pay.earning_correction_proposals p WHERE p.org_id=p_org AND p.line_id=p_line ORDER BY p.revision DESC LIMIT 1
$$;

CREATE OR REPLACE FUNCTION driver_pay.verified_source_correction(p_org uuid,p_line uuid,p_net numeric,p_vat numeric) RETURNS text
LANGUAGE plpgsql STABLE SET search_path='' AS $$
DECLARE l driver_pay.locked_settlement_lines%ROWTYPE; p driver_pay.earning_correction_proposals%ROWTYPE; m jsonb;
BEGIN
 SELECT * INTO l FROM driver_pay.locked_settlement_lines WHERE id=p_line AND org_id=p_org;
 IF NOT FOUND THEN RAISE EXCEPTION 'DRIVER_PAY_SETTLEMENT_LINE_NOT_FOUND' USING ERRCODE='42501'; END IF;
 IF l.source_kind='expense' THEN RETURN driver_pay.verified_expense_correction(p_org,p_line,p_net,p_vat); END IF;
 p:=driver_pay.latest_earning_correction(p_org,p_line);
 IF p.id IS NULL THEN RAISE EXCEPTION 'DRIVER_PAY_VERIFIED_EARNING_RECALCULATION_REQUIRED' USING ERRCODE='22023'; END IF;
 m:=driver_pay.earning_correction_snapshot(p_org,p_line,p.approved_facts,p.document_id);
 IF m IS DISTINCT FROM p.source_snapshot THEN RAISE EXCEPTION 'DRIVER_PAY_CORRECTION_EVIDENCE_CHANGED' USING ERRCODE='22023'; END IF;
 IF p_net IS DISTINCT FROM (m->'calculation_result'->>'net_minor')::numeric OR p_vat IS DISTINCT FROM (m->'calculation_result'->>'vat_minor')::numeric
 THEN RAISE EXCEPTION 'DRIVER_PAY_CORRECTION_AMOUNT_NOT_VERIFIED' USING ERRCODE='22023'; END IF;
 RETURN driver_pay.pay_hash(jsonb_build_object('proposal_id',p.id,'source_snapshot',m));
END $$;

CREATE OR REPLACE FUNCTION driver_pay.correction_evidence_current(p_org uuid,p_correction uuid) RETURNS boolean
LANGUAGE plpgsql STABLE SET search_path='' AS $$
DECLARE d driver_pay.correction_details%ROWTYPE; line_id uuid;
BEGIN
 SELECT * INTO d FROM driver_pay.correction_details WHERE correction_id=p_correction AND org_id=p_org;
 IF NOT FOUND OR d.source_evidence_fingerprint IS NULL THEN RETURN false; END IF;
 SELECT c.line_id INTO line_id FROM driver_pay.settlement_corrections c WHERE c.id=p_correction AND c.org_id=p_org;
 RETURN driver_pay.verified_source_correction(p_org,line_id,d.corrected_net_minor,d.corrected_vat_minor)=d.source_evidence_fingerprint;
EXCEPTION WHEN SQLSTATE '22023' OR SQLSTATE '42501' OR SQLSTATE '23505' THEN RETURN false;
END $$;

CREATE OR REPLACE FUNCTION driver_pay.partial_correction_candidate(p_org uuid,p_line uuid,p_net text,p_vat text) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path='' AS $$
DECLARE l driver_pay.locked_settlement_lines%ROWTYPE; s driver_pay.locked_settlements%ROWTYPE;
 net numeric; vat numeric; gross numeric; delta numeric; due numeric; reduction numeric; kind text; m jsonb; evidence_fp text;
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
 RETURN m||jsonb_build_object('fingerprint',driver_pay.pay_hash(m));
END $$;

CREATE OR REPLACE FUNCTION public.driver_pay_approve_partial_correction(p_org_id uuid,p_line_id uuid,p_corrected_net_minor text,p_corrected_vat_minor text,
 p_fingerprint text,p_evidence_reference text,p_review_reference text,p_reason text,p_request_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE actor record; l driver_pay.locked_settlement_lines%ROWTYPE; s driver_pay.locked_settlements%ROWTYPE; c driver_pay.settlement_corrections%ROWTYPE;
 d driver_pay.correction_details%ROWTYPE; additional driver_pay.locked_settlements%ROWTYPE; m jsonb;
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
  IF NOT FOUND OR ROW(c.line_id,d.corrected_net_minor::text,d.corrected_vat_minor::text,d.evidence_reference,c.review_reference,c.reason,d.review_fingerprint)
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
 IF m->>'fingerprint' IS DISTINCT FROM p_fingerprint THEN RAISE EXCEPTION 'DRIVER_PAY_CORRECTION_REVIEW_CHANGED' USING ERRCODE='22023'; END IF;
 INSERT INTO driver_pay.settlement_corrections(org_id,settlement_id,line_id,net_delta,vat_delta,gross_delta,reduction_minor,reason,review_reference,request_id,created_by)
 VALUES(p_org_id,s.id,l.id,(m->>'net_minor')::numeric,(m->>'vat_minor')::numeric,(m->>'gross_minor')::numeric,(m->>'reduction_minor')::numeric,
  btrim(p_reason),btrim(p_review_reference),p_request_id,actor.user_id) RETURNING * INTO c;
 INSERT INTO driver_pay.correction_details(correction_id,org_id,correction_kind,original_net_minor,original_vat_minor,original_gross_minor,
  corrected_net_minor,corrected_vat_minor,corrected_gross_minor,evidence_reference,review_fingerprint,source_evidence_fingerprint)
 VALUES(c.id,p_org_id,m->>'correction_kind',l.net_minor,l.vat_minor,l.gross_minor,(m->'corrected'->>'net_minor')::numeric,(m->'corrected'->>'vat_minor')::numeric,
  (m->'corrected'->>'gross_minor')::numeric,btrim(p_evidence_reference),p_fingerprint,m->>'source_evidence_fingerprint');
 IF (m->>'credit_minor')::numeric>0 THEN
  INSERT INTO driver_pay.driver_credits(org_id,driver_profile_id,currency,currency_exponent,source_kind,source_id,amount_minor)
  VALUES(p_org_id,s.driver_profile_id,s.currency,s.currency_exponent,'correction',c.id,(m->>'credit_minor')::numeric);
 ELSIF c.gross_delta>0 THEN
  -- An increase is a separately locked obligation, offset by available credits.
  INSERT INTO driver_pay.locked_settlements(org_id,driver_profile_id,kind,currency,currency_exponent,net_minor,vat_minor,gross_minor,snapshot,review_fingerprint,reason,request_id,approved_by)
  VALUES(p_org_id,s.driver_profile_id,'correction',s.currency,s.currency_exponent,c.net_delta,c.vat_delta,c.gross_delta,m,p_fingerprint,c.reason,gen_random_uuid(),actor.user_id) RETURNING * INTO additional;
  INSERT INTO driver_pay.locked_settlement_lines(org_id,settlement_id,source_kind,source_id,snapshot,net_minor,vat_minor,gross_minor)
  VALUES(p_org_id,additional.id,'correction',c.id,m,c.net_delta,c.vat_delta,c.gross_delta);
  PERFORM driver_pay.apply_lock_credits(additional);
 END IF;
 INSERT INTO driver_pay.audit_events(actor_user_id,actor_role,org_id,entity_type,entity_id,action,reason,new_values)
 VALUES(actor.user_id,actor.role,p_org_id,'settlement_correction',c.id,CASE m->>'correction_kind' WHEN 'partial' THEN 'partially_corrected' ELSE 'replaced' END,c.reason,
  m||jsonb_build_object('correction',to_jsonb(c),'evidence_reference',btrim(p_evidence_reference)));
 RETURN driver_pay.correction_result(c);
END $$;

-- Read original facts, eligible evidence identifiers and latest saved proposal.
-- A stale or unsupported proposal cannot be approved; the admin may re-propose.
CREATE OR REPLACE FUNCTION public.driver_pay_get_earning_correction(p_org_id uuid,p_line_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE actor record; w driver_pay.work_records%ROWTYPE; p driver_pay.earning_correction_proposals%ROWTYPE;
 docs jsonb; preview jsonb; issue text; calc jsonb;
BEGIN
 SELECT * INTO actor FROM driver_pay.require_agreement_org(p_org_id,'driver_pay.settlements.correct');
 PERFORM driver_pay.require_agreement_org(p_org_id,'driver_pay.earnings.view');
 w:=driver_pay.earning_correction_work(p_org_id,p_line_id);
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',d.id,'filename',d.original_filename,'stage',d.stage,'captured_at',d.captured_at) ORDER BY d.captured_at,d.id),'[]'::jsonb)
 INTO docs FROM public.evidence_items d WHERE d.org_id=p_org_id AND d.job_id=w.job_id AND d.run_id=w.run_id AND d.archived_at IS NULL
 AND d.category='document' AND d.review_status<>'rejected' AND nullif(btrim(d.storage_path),'') IS NOT NULL
 AND (w.evidence_manifest->>'split_proof_id' IS NULL OR d.captured_by=(SELECT user_id FROM public.driver_profiles WHERE id=w.driver_profile_id AND org_id=p_org_id));
 p:=driver_pay.latest_earning_correction(p_org_id,p_line_id);
 IF p.id IS NOT NULL THEN
  calc:=p.source_snapshot->'calculation_result';
  BEGIN
   preview:=driver_pay.partial_correction_candidate(p_org_id,p_line_id,calc->>'net_minor',calc->>'vat_minor');
  EXCEPTION WHEN SQLSTATE '22023' OR SQLSTATE '42501' OR SQLSTATE '23505' THEN issue:=SQLERRM;
  END;
 END IF;
 RETURN jsonb_build_object('job_id',w.job_id,'agreement_version_id',w.agreement_version_id,'original_facts',w.approved_facts,
 'documents',docs,'proposal',CASE WHEN p.id IS NULL THEN NULL ELSE jsonb_build_object('id',p.id,'document_id',p.document_id,
 'approved_facts',p.approved_facts,'reason',p.reason,'recorded_by',p.recorded_by,'recorded_at',p.recorded_at,'is_own',p.recorded_by=actor.user_id) END,
 'preview',preview,'issue',issue);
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
 IF EXISTS(SELECT 1 FROM driver_pay.settlement_corrections WHERE line_id=p_line_id AND org_id=p_org_id)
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
REVOKE ALL ON FUNCTION driver_pay.earning_correction_work(uuid,uuid),driver_pay.earning_correction_snapshot(uuid,uuid,jsonb,uuid),
 driver_pay.latest_earning_correction(uuid,uuid),driver_pay.verified_source_correction(uuid,uuid,numeric,numeric),
 public.driver_pay_get_earning_correction(uuid,uuid),public.driver_pay_propose_earning_correction(uuid,uuid,jsonb,uuid,text,uuid)
 FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.driver_pay_get_earning_correction(uuid,uuid),public.driver_pay_propose_earning_correction(uuid,uuid,jsonb,uuid,text,uuid) TO authenticated;
