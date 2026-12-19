-- Driver Pay Batch 05c — independent verification of split-job legs.
-- Batch 01 split planning takes staff-supplied handover addresses, leg road
-- miles and a route reference; Batch 01 part 3 takes staff-registered signed
-- handover documents. Neither was independently checked. From now on, before
-- a split leg's evidence can be approved for pay, a second member of staff
-- (not the person who planned the leg, and not the person who registered its
-- handover proof) must confirm, against their own route evidence reference:
--   * the planned road miles exactly match the plan, and
--   * the current handover proof is the one they checked.
-- A mismatch is recorded as 'disputed' and keeps the leg on hold. No maps or
-- external service is called; the app records an attested human check only.
-- Verifications are append-only. A newer handover proof needs a new check.
-- Earnings approved before this migration are not re-held (none exist outside
-- disposable environments); the gate applies to every new approval.

INSERT INTO public.permissions_catalog(key,label,category,description,is_sensitive,created_at)
VALUES('driver_pay.split.verify','Independently verify split legs','driver_pay','Second-person check of split leg mileage and handover proof',true,now())
ON CONFLICT(key) DO NOTHING;
INSERT INTO public.role_permission_templates(role,permission_key,is_allowed,created_at)
SELECT r.role,'driver_pay.split.verify',r.role IN ('admin','super_admin'),now() FROM (VALUES('admin'),('super_admin'),('driver')) r(role)
ON CONFLICT DO NOTHING;

CREATE TABLE IF NOT EXISTS driver_pay.split_leg_verifications (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), org_id uuid NOT NULL, segment_id uuid NOT NULL,
 proof_id uuid NOT NULL REFERENCES driver_pay.split_work_proofs(id) ON DELETE RESTRICT,
 verification_no integer NOT NULL CHECK(verification_no>0),
 outcome text NOT NULL CHECK(outcome IN ('verified','disputed')),
 planned_road_miles numeric(14,4) NOT NULL, confirmed_road_miles numeric(14,4) NOT NULL CHECK(confirmed_road_miles BETWEEN 0 AND 1000000),
 route_evidence_reference text NOT NULL CHECK(length(btrim(route_evidence_reference)) BETWEEN 1 AND 500),
 reason text NOT NULL CHECK(length(btrim(reason)) BETWEEN 1 AND 1000),
 verified_by uuid NOT NULL, verified_at timestamptz NOT NULL DEFAULT clock_timestamp(), request_id uuid NOT NULL,
 FOREIGN KEY(segment_id,org_id) REFERENCES driver_pay.job_segments(id,org_id) ON DELETE RESTRICT,
 CHECK(outcome='disputed' OR confirmed_road_miles=planned_road_miles),
 UNIQUE(segment_id,verification_no), UNIQUE(org_id,request_id)
);
ALTER TABLE driver_pay.split_leg_verifications ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON driver_pay.split_leg_verifications FROM PUBLIC,anon,authenticated,service_role;
DROP TRIGGER IF EXISTS split_leg_verifications_immutable ON driver_pay.split_leg_verifications;
CREATE TRIGGER split_leg_verifications_immutable BEFORE UPDATE OR DELETE ON driver_pay.split_leg_verifications FOR EACH ROW EXECUTE FUNCTION driver_pay.reject_agreement_mutation();
DROP TRIGGER IF EXISTS split_leg_verifications_no_truncate ON driver_pay.split_leg_verifications;
CREATE TRIGGER split_leg_verifications_no_truncate BEFORE TRUNCATE ON driver_pay.split_leg_verifications FOR EACH STATEMENT EXECUTE FUNCTION driver_pay.reject_agreement_mutation();

-- Status of one leg: not_split | proof_required | verification_required | disputed | verified.
CREATE OR REPLACE FUNCTION driver_pay.split_leg_status(p_org uuid,p_segment uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path='' AS $$
DECLARE s driver_pay.job_segments%ROWTYPE; proof driver_pay.split_work_proofs%ROWTYPE; v driver_pay.split_leg_verifications%ROWTYPE; legs integer;
BEGIN
 SELECT * INTO s FROM driver_pay.job_segments WHERE id=p_segment AND org_id=p_org;
 IF NOT FOUND THEN RAISE EXCEPTION 'DRIVER_PAY_SEGMENT_NOT_FOUND' USING ERRCODE='42501'; END IF;
 SELECT count(*) INTO legs FROM driver_pay.job_segments x WHERE x.job_id=s.job_id AND x.run_id=s.run_id;
 IF legs<2 THEN RETURN jsonb_build_object('segment_id',s.id,'status','not_split'); END IF;
 SELECT * INTO proof FROM driver_pay.split_work_proofs x WHERE x.segment_id=s.id AND x.org_id=p_org ORDER BY x.proof_no DESC LIMIT 1;
 IF NOT FOUND THEN RETURN jsonb_build_object('segment_id',s.id,'status','proof_required','planned_road_miles',trim_scale(s.planned_road_miles)::text); END IF;
 SELECT * INTO v FROM driver_pay.split_leg_verifications x WHERE x.segment_id=s.id AND x.org_id=p_org ORDER BY x.verification_no DESC LIMIT 1;
 RETURN jsonb_build_object('segment_id',s.id,'segment_no',s.segment_no,'planned_road_miles',trim_scale(s.planned_road_miles)::text,'proof_id',proof.id,
  'planned_by',s.created_by,'proof_recorded_by',proof.recorded_by,
  'status',CASE WHEN v.id IS NULL OR v.proof_id<>proof.id THEN 'verification_required' ELSE v.outcome END,
  'verification',CASE WHEN v.id IS NULL THEN NULL ELSE jsonb_build_object('id',v.id,'outcome',v.outcome,'confirmed_road_miles',trim_scale(v.confirmed_road_miles)::text,
   'route_evidence_reference',v.route_evidence_reference,'verified_by',v.verified_by,'verified_at',v.verified_at,'current',v.proof_id=proof.id) END);
END $$;

CREATE OR REPLACE FUNCTION public.driver_pay_verify_split_leg(p_org_id uuid,p_segment_id uuid,p_proof_id uuid,p_confirmed_road_miles text,p_outcome text,
 p_route_evidence_reference text,p_reason text,p_request_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE actor record; s driver_pay.job_segments%ROWTYPE; proof driver_pay.split_work_proofs%ROWTYPE; v driver_pay.split_leg_verifications%ROWTYPE; st jsonb; miles numeric;
BEGIN
 SELECT * INTO actor FROM driver_pay.require_agreement_org(p_org_id,'driver_pay.split.verify');
 IF p_request_id IS NULL OR p_reason IS NULL OR length(btrim(p_reason)) NOT BETWEEN 1 AND 1000 THEN RAISE EXCEPTION 'DRIVER_PAY_REQUEST_AND_REASON_REQUIRED' USING ERRCODE='22023'; END IF;
 IF p_route_evidence_reference IS NULL OR length(btrim(p_route_evidence_reference)) NOT BETWEEN 1 AND 500 THEN RAISE EXCEPTION 'DRIVER_PAY_ROUTE_EVIDENCE_REFERENCE_REQUIRED' USING ERRCODE='22023'; END IF;
 IF p_outcome IS NULL OR p_outcome NOT IN ('verified','disputed') THEN RAISE EXCEPTION 'DRIVER_PAY_INVALID_VERIFICATION_OUTCOME' USING ERRCODE='22023'; END IF;
 IF p_confirmed_road_miles IS NULL OR p_confirmed_road_miles !~ '^(0|[1-9][0-9]{0,6})(\.[0-9]{1,4})?$' THEN RAISE EXCEPTION 'DRIVER_PAY_INVALID_ROAD_MILES' USING ERRCODE='22023'; END IF;
 miles:=p_confirmed_road_miles::numeric;
 SELECT * INTO s FROM driver_pay.job_segments WHERE id=p_segment_id AND org_id=p_org_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'DRIVER_PAY_SEGMENT_NOT_FOUND' USING ERRCODE='42501'; END IF;
 PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_org_id::text||':split-verify:'||s.id::text,0));
 SELECT * INTO v FROM driver_pay.split_leg_verifications x WHERE x.org_id=p_org_id AND x.request_id=p_request_id;
 IF FOUND THEN
  IF ROW(v.segment_id,v.proof_id,v.confirmed_road_miles,v.outcome,v.route_evidence_reference,v.reason,v.verified_by)
   IS DISTINCT FROM ROW(p_segment_id,p_proof_id,miles,p_outcome,btrim(p_route_evidence_reference),btrim(p_reason),actor.user_id)
  THEN RAISE EXCEPTION 'DRIVER_PAY_REQUEST_CONFLICT' USING ERRCODE='23505'; END IF;
  RETURN driver_pay.split_leg_status(p_org_id,s.id);
 END IF;
 IF NOT EXISTS(SELECT 1 FROM public.jobs j WHERE j.id=s.job_id AND j.org_id=p_org_id AND j.current_run_id=s.run_id) THEN RAISE EXCEPTION 'DRIVER_PAY_SEGMENT_NOT_CURRENT' USING ERRCODE='22023'; END IF;
 st:=driver_pay.split_leg_status(p_org_id,s.id);
 IF st->>'status'='not_split' THEN RAISE EXCEPTION 'DRIVER_PAY_NOT_A_SPLIT_LEG' USING ERRCODE='22023'; END IF;
 IF st->>'status'='proof_required' THEN RAISE EXCEPTION 'DRIVER_PAY_SPLIT_HANDOVER_EVIDENCE_REQUIRED' USING ERRCODE='22023'; END IF;
 IF (st->>'proof_id')::uuid IS DISTINCT FROM p_proof_id THEN RAISE EXCEPTION 'DRIVER_PAY_SPLIT_PROOF_NOT_CURRENT' USING ERRCODE='22023'; END IF;
 SELECT * INTO proof FROM driver_pay.split_work_proofs WHERE id=p_proof_id;
 IF actor.user_id IN (s.created_by,proof.recorded_by) THEN RAISE EXCEPTION 'DRIVER_PAY_SPLIT_VERIFIER_MUST_BE_INDEPENDENT' USING ERRCODE='42501'; END IF;
 IF s.planned_road_miles IS NULL THEN RAISE EXCEPTION 'DRIVER_PAY_MISSING_ROUTE' USING ERRCODE='22023'; END IF;
 IF p_outcome='verified' AND miles<>s.planned_road_miles THEN RAISE EXCEPTION 'DRIVER_PAY_SPLIT_MILES_MISMATCH' USING ERRCODE='22023'; END IF;
 INSERT INTO driver_pay.split_leg_verifications(org_id,segment_id,proof_id,verification_no,outcome,planned_road_miles,confirmed_road_miles,route_evidence_reference,reason,verified_by,request_id)
 VALUES(p_org_id,s.id,proof.id,(SELECT coalesce(max(x.verification_no),0)+1 FROM driver_pay.split_leg_verifications x WHERE x.segment_id=s.id),p_outcome,s.planned_road_miles,miles,
  btrim(p_route_evidence_reference),btrim(p_reason),actor.user_id,p_request_id) RETURNING * INTO v;
 INSERT INTO driver_pay.audit_events(actor_user_id,actor_role,org_id,entity_type,entity_id,action,reason,new_values)
 VALUES(actor.user_id,actor.role,p_org_id,'split_leg_verification',v.id,v.outcome,v.reason,to_jsonb(v));
 RETURN driver_pay.split_leg_status(p_org_id,s.id);
END $$;

CREATE OR REPLACE FUNCTION public.driver_pay_list_split_legs(p_org_id uuid,p_job_id uuid) RETURNS SETOF jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
BEGIN
 PERFORM driver_pay.require_agreement_org(p_org_id,'driver_pay.earnings.view');
 RETURN QUERY SELECT driver_pay.split_leg_status(p_org_id,s.id) FROM driver_pay.job_segments s JOIN public.jobs j ON j.id=s.job_id AND j.org_id=s.org_id AND j.current_run_id=s.run_id
 WHERE s.org_id=p_org_id AND s.job_id=p_job_id ORDER BY s.segment_no;
END $$;

-- Gate on every new evidence approval, whatever RPC creates it.
CREATE OR REPLACE FUNCTION driver_pay.require_split_leg_verification() RETURNS trigger
LANGUAGE plpgsql SET search_path='' AS $$
DECLARE st text;
BEGIN
 st:=driver_pay.split_leg_status(NEW.org_id,NEW.segment_id)->>'status';
 IF st NOT IN ('not_split','verified') THEN
  RAISE EXCEPTION 'DRIVER_PAY_SPLIT_LEG_VERIFICATION_REQUIRED: %',st USING ERRCODE='22023';
 END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS require_split_leg_verification ON driver_pay.evidence_approvals;
CREATE TRIGGER require_split_leg_verification BEFORE INSERT ON driver_pay.evidence_approvals FOR EACH ROW EXECUTE FUNCTION driver_pay.require_split_leg_verification();

REVOKE ALL ON FUNCTION driver_pay.split_leg_status(uuid,uuid),driver_pay.require_split_leg_verification(),
 public.driver_pay_verify_split_leg(uuid,uuid,uuid,text,text,text,text,uuid),public.driver_pay_list_split_legs(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.driver_pay_verify_split_leg(uuid,uuid,uuid,text,text,text,text,uuid),public.driver_pay_list_split_legs(uuid,uuid) TO authenticated;
