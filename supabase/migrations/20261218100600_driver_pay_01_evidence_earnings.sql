-- Batch 01 / part 3. Financial records are append-only; no automatic job
-- completion hook, settlement, payment, pilot enablement or backfill.
INSERT INTO public.permissions_catalog(key,label,category,description,is_sensitive,created_at) VALUES
 ('driver_pay.earnings.view','View driver earnings','driver_pay','Inspect pending and approved earnings in the selected organisation',true,now()),
 ('driver_pay.earnings.record','Record performed work','driver_pay','Record verified evidence and supporting work facts without approving pay',true,now()),
 ('driver_pay.earnings.approve','Approve driver earnings','driver_pay','Approve current evidence and post an immutable earning entitlement',true,now())
 ON CONFLICT(key) DO NOTHING;
INSERT INTO public.role_permission_templates(role,permission_key,is_allowed,created_at)
SELECT r.role,k.permission_key,r.allowed,now() FROM (VALUES('admin',true),('super_admin',true),('driver',false)) r(role,allowed)
CROSS JOIN (VALUES('driver_pay.earnings.view'),('driver_pay.earnings.record'),('driver_pay.earnings.approve')) k(permission_key)
ON CONFLICT DO NOTHING;

-- Explicit admin-reviewed leg evidence for split movements. Two separate
-- photographed signed handover documents must be tied to that driver's
-- current run. They cannot be reused by another leg, even for the same driver.
-- The operational evidence UI must collect them; existing whole-job photos
-- never silently satisfy this proof.
CREATE TABLE IF NOT EXISTS driver_pay.split_work_proofs (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), org_id uuid NOT NULL, segment_id uuid NOT NULL,
 assignment_id uuid NOT NULL REFERENCES driver_pay.segment_assignments(id) ON DELETE RESTRICT,
 proof_no integer NOT NULL CHECK(proof_no>0),
 pickup_document_id uuid NOT NULL, delivery_document_id uuid NOT NULL,
 evidence_hash text NOT NULL CHECK(evidence_hash ~ '^[a-f0-9]{64}$'),
 review_reference text NOT NULL CHECK(length(btrim(review_reference)) BETWEEN 1 AND 500),
 reason text NOT NULL CHECK(length(btrim(reason)) BETWEEN 1 AND 1000),
 recorded_at timestamptz NOT NULL DEFAULT now(), recorded_by uuid NOT NULL, request_id uuid NOT NULL,
 CHECK(pickup_document_id<>delivery_document_id),
 FOREIGN KEY(segment_id,org_id) REFERENCES driver_pay.job_segments(id,org_id) ON DELETE RESTRICT,
 UNIQUE(segment_id,proof_no), UNIQUE(org_id,request_id), UNIQUE(pickup_document_id), UNIQUE(delivery_document_id)
);
ALTER TABLE driver_pay.split_work_proofs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON driver_pay.split_work_proofs FROM PUBLIC,anon,authenticated,service_role;
DROP TRIGGER IF EXISTS split_work_proofs_immutable ON driver_pay.split_work_proofs;
CREATE TRIGGER split_work_proofs_immutable BEFORE UPDATE OR DELETE ON driver_pay.split_work_proofs FOR EACH ROW EXECUTE FUNCTION driver_pay.reject_agreement_mutation();
DROP TRIGGER IF EXISTS split_work_proofs_no_truncate ON driver_pay.split_work_proofs;
CREATE TRIGGER split_work_proofs_no_truncate BEFORE TRUNCATE ON driver_pay.split_work_proofs FOR EACH STATEMENT EXECUTE FUNCTION driver_pay.reject_agreement_mutation();

CREATE TABLE IF NOT EXISTS driver_pay.work_records (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), org_id uuid NOT NULL, segment_id uuid NOT NULL,
 assignment_id uuid NOT NULL REFERENCES driver_pay.segment_assignments(id) ON DELETE RESTRICT,
 driver_profile_id uuid NOT NULL, agreement_version_id uuid NOT NULL,
 job_id uuid NOT NULL REFERENCES public.jobs(id) ON DELETE RESTRICT, run_id uuid NOT NULL,
 record_no integer NOT NULL CHECK(record_no>0),
 event text NOT NULL CHECK(event IN ('segment','abort')),
 work_date date NOT NULL CHECK(isfinite(work_date)),
 evidence_fingerprint text NOT NULL CHECK(evidence_fingerprint ~ '^[a-f0-9]{64}$'),
 evidence_manifest jsonb NOT NULL CHECK(jsonb_typeof(evidence_manifest)='object'),
 approved_facts jsonb NOT NULL CHECK(jsonb_typeof(approved_facts)='object'),
 calculation_context jsonb NOT NULL CHECK(jsonb_typeof(calculation_context)='object'),
 review_reference text NOT NULL CHECK(length(btrim(review_reference)) BETWEEN 1 AND 500),
 reason text NOT NULL CHECK(length(btrim(reason)) BETWEEN 1 AND 1000),
 recorded_at timestamptz NOT NULL DEFAULT now(), recorded_by uuid NOT NULL, request_id uuid NOT NULL,
 FOREIGN KEY(segment_id,org_id) REFERENCES driver_pay.job_segments(id,org_id) ON DELETE RESTRICT,
 FOREIGN KEY(agreement_version_id,org_id,driver_profile_id) REFERENCES driver_pay.agreement_versions(id,org_id,driver_profile_id) ON DELETE RESTRICT,
 UNIQUE(org_id,request_id), UNIQUE(segment_id,record_no), UNIQUE(id,org_id)
);
CREATE TABLE IF NOT EXISTS driver_pay.evidence_approvals (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), org_id uuid NOT NULL,
 work_record_id uuid NOT NULL, segment_id uuid NOT NULL,
 evidence_fingerprint text NOT NULL CHECK(evidence_fingerprint ~ '^[a-f0-9]{64}$'),
 approved_by uuid NOT NULL, approved_at timestamptz NOT NULL DEFAULT now(),
 reason text NOT NULL CHECK(length(btrim(reason)) BETWEEN 1 AND 1000), request_id uuid NOT NULL,
 FOREIGN KEY(work_record_id,org_id) REFERENCES driver_pay.work_records(id,org_id) ON DELETE RESTRICT,
 FOREIGN KEY(segment_id,org_id) REFERENCES driver_pay.job_segments(id,org_id) ON DELETE RESTRICT,
 UNIQUE(work_record_id), UNIQUE(segment_id), UNIQUE(org_id,request_id), UNIQUE(id,org_id)
);
-- One row per financial entitlement, with the component breakdown retained.
-- VAT is calculated once by the engine; no invented per-component allocation.
CREATE TABLE IF NOT EXISTS driver_pay.earning_events (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), org_id uuid NOT NULL,
 driver_profile_id uuid NOT NULL, agreement_version_id uuid NOT NULL,
 approval_id uuid, event_kind text NOT NULL CHECK(event_kind IN ('segment','abort','day','retainer','adjustment')),
 entitlement_key text NOT NULL, period_start date NOT NULL, period_end date NOT NULL,
 related_earning_id uuid,
 source_manifest jsonb NOT NULL CHECK(jsonb_typeof(source_manifest)='object'),
 calculation_context jsonb NOT NULL CHECK(jsonb_typeof(calculation_context)='object'),
 calculation_result jsonb NOT NULL CHECK(jsonb_typeof(calculation_result)='object' AND calculation_result->>'engine_version'='driver_pay_v1'),
 currency text NOT NULL CHECK(currency ~ '^[A-Z]{3}$'), currency_exponent smallint NOT NULL CHECK(currency_exponent BETWEEN 0 AND 4),
 net_minor numeric(14,0) NOT NULL, vat_minor numeric(14,0) NOT NULL, gross_minor numeric(14,0) NOT NULL CHECK(gross_minor=net_minor+vat_minor),
 reason text NOT NULL CHECK(length(btrim(reason)) BETWEEN 1 AND 1000),
 review_reference text NOT NULL CHECK(length(btrim(review_reference)) BETWEEN 1 AND 500),
 created_by uuid NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), request_id uuid NOT NULL,
 CHECK(isfinite(period_start) AND isfinite(period_end) AND period_end>=period_start),
 CHECK((event_kind IN ('segment','abort'))=(approval_id IS NOT NULL)),
 CHECK((event_kind='adjustment')=(related_earning_id IS NOT NULL)),
 FOREIGN KEY(approval_id,org_id) REFERENCES driver_pay.evidence_approvals(id,org_id) ON DELETE RESTRICT,
 FOREIGN KEY(agreement_version_id,org_id,driver_profile_id) REFERENCES driver_pay.agreement_versions(id,org_id,driver_profile_id) ON DELETE RESTRICT,
 UNIQUE(org_id,entitlement_key), UNIQUE(org_id,request_id), UNIQUE(id,org_id), UNIQUE(approval_id),
 FOREIGN KEY(related_earning_id,org_id) REFERENCES driver_pay.earning_events(id,org_id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS driver_pay_work_driver_date_idx ON driver_pay.work_records(org_id,driver_profile_id,work_date);
CREATE INDEX IF NOT EXISTS driver_pay_earning_driver_date_idx ON driver_pay.earning_events(org_id,driver_profile_id,period_start);
ALTER TABLE driver_pay.work_records ENABLE ROW LEVEL SECURITY;
ALTER TABLE driver_pay.evidence_approvals ENABLE ROW LEVEL SECURITY;
ALTER TABLE driver_pay.earning_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON driver_pay.work_records,driver_pay.evidence_approvals,driver_pay.earning_events FROM PUBLIC,anon,authenticated,service_role;
DROP TRIGGER IF EXISTS work_records_immutable ON driver_pay.work_records;
CREATE TRIGGER work_records_immutable BEFORE UPDATE OR DELETE ON driver_pay.work_records FOR EACH ROW EXECUTE FUNCTION driver_pay.reject_agreement_mutation();
DROP TRIGGER IF EXISTS work_records_no_truncate ON driver_pay.work_records;
CREATE TRIGGER work_records_no_truncate BEFORE TRUNCATE ON driver_pay.work_records FOR EACH STATEMENT EXECUTE FUNCTION driver_pay.reject_agreement_mutation();
DROP TRIGGER IF EXISTS evidence_approvals_immutable ON driver_pay.evidence_approvals;
CREATE TRIGGER evidence_approvals_immutable BEFORE UPDATE OR DELETE ON driver_pay.evidence_approvals FOR EACH ROW EXECUTE FUNCTION driver_pay.reject_agreement_mutation();
DROP TRIGGER IF EXISTS evidence_approvals_no_truncate ON driver_pay.evidence_approvals;
CREATE TRIGGER evidence_approvals_no_truncate BEFORE TRUNCATE ON driver_pay.evidence_approvals FOR EACH STATEMENT EXECUTE FUNCTION driver_pay.reject_agreement_mutation();
DROP TRIGGER IF EXISTS earning_events_immutable ON driver_pay.earning_events;
CREATE TRIGGER earning_events_immutable BEFORE UPDATE OR DELETE ON driver_pay.earning_events FOR EACH ROW EXECUTE FUNCTION driver_pay.reject_agreement_mutation();
DROP TRIGGER IF EXISTS earning_events_no_truncate ON driver_pay.earning_events;
CREATE TRIGGER earning_events_no_truncate BEFORE TRUNCATE ON driver_pay.earning_events FOR EACH STATEMENT EXECUTE FUNCTION driver_pay.reject_agreement_mutation();

CREATE OR REPLACE FUNCTION driver_pay.pay_hash(p_value jsonb) RETURNS text
 LANGUAGE sql IMMUTABLE SET search_path='' AS $$ SELECT encode(extensions.digest(convert_to(p_value::text,'UTF8'),'sha256'),'hex') $$;

-- No caller-supplied mileage, date, actor, or claimed evidence checksum.
-- A captured document is supporting evidence, not automatic proof of contents;
-- the admin must verify the signed handover/address/driver against the recorded
-- reference. Raw files/signatures stay outside the earnings API.
CREATE OR REPLACE FUNCTION driver_pay.split_document_manifest(p_org_id uuid,p_segment_id uuid,p_assignment_id uuid,p_pickup uuid,p_delivery uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path='' SET timezone='UTC' AS $$
DECLARE s driver_pay.job_segments%ROWTYPE; a driver_pay.segment_assignments%ROWTYPE; p public.evidence_items%ROWTYPE; d public.evidence_items%ROWTYPE; uid uuid; m jsonb;
BEGIN
 SELECT * INTO s FROM driver_pay.job_segments x WHERE x.id=p_segment_id AND x.org_id=p_org_id;
 SELECT * INTO a FROM driver_pay.segment_assignments x WHERE x.id=p_assignment_id AND x.segment_id=p_segment_id AND x.org_id=p_org_id;
 IF s.id IS NULL OR a.id IS NULL OR s.route_source<>'admin_verified_segment' OR s.planned_road_miles IS NULL OR s.route_reference IS NULL OR
  NOT EXISTS(SELECT 1 FROM driver_pay.job_segments x WHERE x.job_id=s.job_id AND x.run_id=s.run_id AND x.id<>s.id) THEN RAISE EXCEPTION 'DRIVER_PAY_SPLIT_ROUTE_REQUIRED' USING ERRCODE='22023'; END IF;
 SELECT user_id INTO uid FROM public.driver_profiles WHERE id=a.driver_profile_id AND org_id=p_org_id;
 SELECT * INTO p FROM public.evidence_items x WHERE x.id=p_pickup AND x.job_id=s.job_id AND x.org_id=p_org_id AND x.run_id=s.run_id AND x.archived_at IS NULL;
 SELECT * INTO d FROM public.evidence_items x WHERE x.id=p_delivery AND x.job_id=s.job_id AND x.org_id=p_org_id AND x.run_id=s.run_id AND x.archived_at IS NULL;
 IF uid IS NULL OR p.id IS NULL OR d.id IS NULL OR p.id=d.id OR p.stage<>'pickup' OR d.stage<>'delivery' OR p.evidence_type<>'photo' OR d.evidence_type<>'photo' OR p.category<>'document' OR d.category<>'document'
 OR p.captured_by IS DISTINCT FROM uid OR d.captured_by IS DISTINCT FROM uid OR p.review_status='rejected' OR d.review_status='rejected'
 OR nullif(btrim(p.storage_path),'') IS NULL OR nullif(btrim(d.storage_path),'') IS NULL OR ROW(p.storage_bucket,p.storage_path) IS NOT DISTINCT FROM ROW(d.storage_bucket,d.storage_path)
 OR p.captured_at<a.locked_at OR d.captured_at<p.captured_at OR d.captured_at>now() OR NOT isfinite(p.captured_at) OR NOT isfinite(d.captured_at) THEN
  RAISE EXCEPTION 'DRIVER_PAY_SPLIT_HANDOVER_EVIDENCE_INVALID' USING ERRCODE='22023';
 END IF;
 m:=jsonb_build_object('pickup_id',p.id,'pickup_hash',driver_pay.pay_hash(to_jsonb(p)),'delivery_id',d.id,'delivery_hash',driver_pay.pay_hash(to_jsonb(d)),
 'pickup_at',p.captured_at,'delivery_at',d.captured_at,'assignment_id',a.id,'segment_id',s.id,'route_reference',s.route_reference);
 RETURN m||jsonb_build_object('fingerprint',driver_pay.pay_hash(m));
END $$;

CREATE OR REPLACE FUNCTION public.driver_pay_register_split_evidence(p_org_id uuid,p_segment_id uuid,p_pickup_document_id uuid,p_delivery_document_id uuid,p_review_reference text,p_reason text,p_request_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE actor record; s driver_pay.job_segments%ROWTYPE; j public.jobs%ROWTYPE; a driver_pay.segment_assignments%ROWTYPE; proof driver_pay.split_work_proofs%ROWTYPE; m jsonb;
BEGIN
 SELECT * INTO actor FROM driver_pay.require_agreement_org(p_org_id,'driver_pay.earnings.record');
 IF p_request_id IS NULL OR p_review_reference IS NULL OR length(btrim(p_review_reference)) NOT BETWEEN 1 AND 500 OR p_reason IS NULL OR length(btrim(p_reason)) NOT BETWEEN 1 AND 1000 THEN RAISE EXCEPTION 'DRIVER_PAY_REVIEW_REFERENCE_AND_REASON_REQUIRED' USING ERRCODE='22023'; END IF;
 SELECT * INTO s FROM driver_pay.job_segments x WHERE x.id=p_segment_id AND x.org_id=p_org_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'DRIVER_PAY_SEGMENT_NOT_FOUND' USING ERRCODE='42501'; END IF;
 SELECT * INTO j FROM public.jobs x WHERE x.id=s.job_id AND x.org_id=p_org_id FOR UPDATE;
 PERFORM pg_advisory_xact_lock(hashtextextended(p_org_id::text||':split:'||p_request_id::text,0));
 SELECT * INTO proof FROM driver_pay.split_work_proofs x WHERE x.org_id=p_org_id AND x.request_id=p_request_id;
 IF FOUND THEN
  IF ROW(proof.segment_id,proof.pickup_document_id,proof.delivery_document_id,proof.review_reference,proof.reason)
    IS DISTINCT FROM ROW(p_segment_id,p_pickup_document_id,p_delivery_document_id,btrim(p_review_reference),btrim(p_reason)) THEN RAISE EXCEPTION 'DRIVER_PAY_REQUEST_CONFLICT' USING ERRCODE='23505'; END IF;
  RETURN to_jsonb(proof);
 END IF;
 IF j.id IS NULL OR j.current_run_id IS DISTINCT FROM s.run_id OR j.status NOT IN ('delivery_complete','pod_ready','completed') THEN RAISE EXCEPTION 'DRIVER_PAY_SPLIT_RUN_NOT_PERFORMED' USING ERRCODE='22023'; END IF;
 IF EXISTS(SELECT 1 FROM driver_pay.evidence_approvals x WHERE x.segment_id=s.id) THEN RAISE EXCEPTION 'DRIVER_PAY_ALREADY_APPROVED_CORRECTION_REQUIRED' USING ERRCODE='22023'; END IF;
 SELECT * INTO a FROM driver_pay.segment_assignments x WHERE x.segment_id=s.id AND x.org_id=p_org_id ORDER BY x.assignment_no DESC LIMIT 1;
 IF NOT FOUND OR a.agreement_version_id IS NULL THEN RAISE EXCEPTION 'DRIVER_PAY_MISSING_AGREEMENT' USING ERRCODE='22023'; END IF;
 m:=driver_pay.split_document_manifest(p_org_id,s.id,a.id,p_pickup_document_id,p_delivery_document_id);
 -- Stage/category validation makes each document usable in only its own
 -- column. Explicit check also blocks cross-column reuse if data is altered.
 IF EXISTS(SELECT 1 FROM driver_pay.split_work_proofs x WHERE x.pickup_document_id IN (p_pickup_document_id,p_delivery_document_id) OR x.delivery_document_id IN (p_pickup_document_id,p_delivery_document_id)) THEN RAISE EXCEPTION 'DRIVER_PAY_SPLIT_DOCUMENT_ALREADY_USED' USING ERRCODE='23505'; END IF;
 INSERT INTO driver_pay.split_work_proofs(org_id,segment_id,assignment_id,proof_no,pickup_document_id,delivery_document_id,evidence_hash,review_reference,reason,recorded_by,request_id)
 VALUES(p_org_id,s.id,a.id,(SELECT coalesce(max(x.proof_no),0)+1 FROM driver_pay.split_work_proofs x WHERE x.segment_id=s.id),p_pickup_document_id,p_delivery_document_id,m->>'fingerprint',btrim(p_review_reference),btrim(p_reason),actor.user_id,p_request_id) RETURNING * INTO proof;
 INSERT INTO driver_pay.audit_events(actor_user_id,actor_role,org_id,entity_type,entity_id,action,reason,new_values) VALUES(actor.user_id,actor.role,p_org_id,'split_work_proof',proof.id,'recorded',proof.reason,to_jsonb(proof));
 RETURN to_jsonb(proof);
END $$;

-- One current-run snapshot. Signatures and other inspection content contribute
-- to the hash but are never copied into the financial API or audit payload.
-- STABLE yields a single MVCC snapshot, including evidence rows added by other
-- clients. Approval checks the hash again; settlement consumers must also
-- check the live eligibility state (a later evidence edit is a hold).
CREATE OR REPLACE FUNCTION driver_pay.evidence_candidate(p_org_id uuid,p_segment_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path='' SET timezone='UTC' AS $$
DECLARE s driver_pay.job_segments%ROWTYPE; j public.jobs%ROWTYPE; a driver_pay.segment_assignments%ROWTYPE;
 p public.inspections%ROWTYPE; d public.inspections%ROWTYPE; b public.job_aborts%ROWTYPE;
 manifest jsonb; event text; performed_date date; pickup_photos int; delivery_photos int; split_count int; first_leg driver_pay.job_segments%ROWTYPE; last_leg driver_pay.job_segments%ROWTYPE; proof driver_pay.split_work_proofs%ROWTYPE; split_manifest jsonb;
BEGIN
 SELECT * INTO s FROM driver_pay.job_segments x WHERE x.id=p_segment_id AND x.org_id=p_org_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'DRIVER_PAY_SEGMENT_NOT_FOUND' USING ERRCODE='42501'; END IF;
 SELECT * INTO j FROM public.jobs x WHERE x.id=s.job_id AND x.org_id=p_org_id;
 IF NOT FOUND OR j.current_run_id IS DISTINCT FROM s.run_id THEN RAISE EXCEPTION 'DRIVER_PAY_RUN_NOT_CURRENT' USING ERRCODE='22023'; END IF;
 SELECT count(*) INTO split_count FROM driver_pay.job_segments x WHERE x.job_id=s.job_id AND x.run_id=s.run_id;
 SELECT * INTO first_leg FROM driver_pay.job_segments x WHERE x.job_id=s.job_id AND x.run_id=s.run_id ORDER BY x.segment_no LIMIT 1;
 SELECT * INTO last_leg FROM driver_pay.job_segments x WHERE x.job_id=s.job_id AND x.run_id=s.run_id ORDER BY x.segment_no DESC LIMIT 1;
 SELECT * INTO a FROM driver_pay.segment_assignments x WHERE x.segment_id=s.id AND x.org_id=p_org_id ORDER BY x.assignment_no DESC LIMIT 1;
 IF NOT FOUND OR a.agreement_version_id IS NULL THEN RAISE EXCEPTION 'DRIVER_PAY_MISSING_AGREEMENT' USING ERRCODE='22023'; END IF;
 IF j.driver_id IS DISTINCT FROM (SELECT x.driver_profile_id FROM driver_pay.segment_assignments x WHERE x.segment_id=first_leg.id ORDER BY x.assignment_no DESC LIMIT 1) THEN RAISE EXCEPTION 'DRIVER_PAY_ASSIGNMENT_DRIFT' USING ERRCODE='22023'; END IF;
 IF j.client_id IS DISTINCT FROM s.client_id OR nullif(lower(btrim(j.vehicle_type)),'') IS DISTINCT FROM s.vehicle_type OR
 concat_ws(', ',nullif(btrim(j.pickup_address_line1),''),nullif(btrim(j.pickup_address_line2),''),nullif(btrim(j.pickup_city),''),nullif(btrim(j.pickup_postcode),'')) IS DISTINCT FROM first_leg.pickup_address OR
 concat_ws(', ',nullif(btrim(j.delivery_address_line1),''),nullif(btrim(j.delivery_address_line2),''),nullif(btrim(j.delivery_city),''),nullif(btrim(j.delivery_postcode),'')) IS DISTINCT FROM last_leg.delivery_address THEN
  RAISE EXCEPTION 'DRIVER_PAY_ROUTE_OR_SCOPE_DRIFT' USING ERRCODE='22023';
 END IF;
 IF s.route_source='job_validated' AND (NOT j.maps_validated OR j.route_eta_minutes IS NULL OR round(j.route_distance_miles,4) IS DISTINCT FROM s.planned_road_miles) THEN
  RAISE EXCEPTION 'DRIVER_PAY_ROUTE_OR_SCOPE_DRIFT' USING ERRCODE='22023';
 END IF;
 IF EXISTS(SELECT 1 FROM public.job_status_overrides o WHERE o.job_id=j.id AND o.org_id=p_org_id AND o.created_at>=a.locked_at) THEN
  RAISE EXCEPTION 'DRIVER_PAY_STATUS_OVERRIDE_REVIEW_REQUIRED' USING ERRCODE='22023';
 END IF;
 IF j.status IN ('delivery_complete','pod_ready','completed') THEN
  IF EXISTS(SELECT 1 FROM public.inspections x WHERE x.job_id=j.id AND x.archived_at IS NULL AND (x.org_id IS DISTINCT FROM p_org_id OR x.run_id IS DISTINCT FROM s.run_id))
  OR EXISTS(SELECT 1 FROM public.photos x WHERE x.job_id=j.id AND x.archived_at IS NULL AND (x.org_id IS DISTINCT FROM p_org_id OR x.run_id IS DISTINCT FROM s.run_id))
  OR EXISTS(SELECT 1 FROM public.evidence_items x WHERE x.job_id=j.id AND x.archived_at IS NULL AND (x.org_id IS DISTINCT FROM p_org_id OR x.run_id IS DISTINCT FROM s.run_id)) THEN
   RAISE EXCEPTION 'DRIVER_PAY_STALE_OR_UNSCOPED_EVIDENCE' USING ERRCODE='22023';
  END IF;
  IF EXISTS(SELECT 1 FROM public.evidence_items x WHERE x.job_id=j.id AND x.org_id=p_org_id AND x.run_id=s.run_id AND x.archived_at IS NULL AND (x.review_status='rejected' OR nullif(btrim(x.storage_path),'') IS NULL)) THEN
   RAISE EXCEPTION 'DRIVER_PAY_EVIDENCE_REVIEW_REQUIRED' USING ERRCODE='22023';
  END IF;
 END IF;
 IF j.status='aborted' THEN
  IF split_count>1 THEN RAISE EXCEPTION 'DRIVER_PAY_SPLIT_ABORT_REVIEW_REQUIRED' USING ERRCODE='22023'; END IF;
  event:='abort';
  SELECT * INTO b FROM public.job_aborts x WHERE x.job_id=j.id AND x.org_id=p_org_id AND x.run_id=s.run_id AND x.reopened_at IS NULL;
  IF NOT FOUND OR b.driver_id IS DISTINCT FROM a.driver_profile_id OR b.finance_status<>'approved' OR b.reviewed_by IS NULL OR b.reviewed_at IS NULL OR b.approved_amount IS NULL OR b.confirmed_at<a.locked_at OR b.confirmed_at>now() THEN
   RAISE EXCEPTION 'DRIVER_PAY_ABORT_REVIEW_REQUIRED' USING ERRCODE='22023';
  END IF;
  performed_date:=(b.confirmed_at AT TIME ZONE 'Europe/London')::date;
 ELSIF split_count>1 THEN
  event:='segment';
  IF j.status NOT IN ('delivery_complete','pod_ready','completed') THEN RAISE EXCEPTION 'DRIVER_PAY_WORK_NOT_PERFORMED' USING ERRCODE='22023'; END IF;
  SELECT * INTO proof FROM driver_pay.split_work_proofs x WHERE x.segment_id=s.id AND x.org_id=p_org_id ORDER BY x.proof_no DESC LIMIT 1;
  IF NOT FOUND OR proof.assignment_id IS DISTINCT FROM a.id THEN RAISE EXCEPTION 'DRIVER_PAY_SPLIT_HANDOVER_EVIDENCE_REQUIRED' USING ERRCODE='22023'; END IF;
  split_manifest:=driver_pay.split_document_manifest(p_org_id,s.id,a.id,proof.pickup_document_id,proof.delivery_document_id);
  IF split_manifest->>'fingerprint' IS DISTINCT FROM proof.evidence_hash THEN RAISE EXCEPTION 'DRIVER_PAY_SPLIT_HANDOVER_EVIDENCE_CHANGED' USING ERRCODE='22023'; END IF;
  IF ((split_manifest->>'pickup_at')::timestamptz AT TIME ZONE 'Europe/London')::date<>((split_manifest->>'delivery_at')::timestamptz AT TIME ZONE 'Europe/London')::date AND
    EXISTS(SELECT 1 FROM driver_pay.agreement_versions v, LATERAL jsonb_array_elements(v.rules->'components') c WHERE v.id=a.agreement_version_id AND c->>'kind' IN ('per_day','daily_guarantee','retainer','weekend_uplift','bank_holiday_uplift')) THEN RAISE EXCEPTION 'DRIVER_PAY_CROSS_DAY_REVIEW_REQUIRED' USING ERRCODE='22023'; END IF;
  performed_date:=((split_manifest->>'delivery_at')::timestamptz AT TIME ZONE 'Europe/London')::date;
 ELSE
  event:='segment';
  IF j.status NOT IN ('delivery_complete','pod_ready','completed') THEN RAISE EXCEPTION 'DRIVER_PAY_WORK_NOT_PERFORMED' USING ERRCODE='22023'; END IF;
  IF (SELECT count(*) FROM public.inspections x WHERE x.job_id=j.id AND x.org_id=p_org_id AND x.run_id=s.run_id AND x.archived_at IS NULL AND x.type='pickup')<>1 OR
     (SELECT count(*) FROM public.inspections x WHERE x.job_id=j.id AND x.org_id=p_org_id AND x.run_id=s.run_id AND x.archived_at IS NULL AND x.type='delivery')<>1 THEN
   RAISE EXCEPTION 'DRIVER_PAY_INSPECTIONS_REQUIRED' USING ERRCODE='22023';
  END IF;
  SELECT * INTO p FROM public.inspections x WHERE x.job_id=j.id AND x.org_id=p_org_id AND x.run_id=s.run_id AND x.archived_at IS NULL AND x.type='pickup';
  SELECT * INTO d FROM public.inspections x WHERE x.job_id=j.id AND x.org_id=p_org_id AND x.run_id=s.run_id AND x.archived_at IS NULL AND x.type='delivery';
  IF p.inspected_at IS NULL OR d.inspected_at IS NULL OR p.inspected_at<a.locked_at OR d.inspected_at<p.inspected_at OR d.inspected_at>now() OR NOT isfinite(p.inspected_at) OR NOT isfinite(d.inspected_at) THEN
   RAISE EXCEPTION 'DRIVER_PAY_INSPECTION_TIMES_INVALID' USING ERRCODE='22023';
  END IF;
  IF nullif(btrim(d.driver_signature_url),'') IS NULL OR nullif(btrim(d.customer_signature_url),'') IS NULL THEN
   RAISE EXCEPTION 'DRIVER_PAY_DELIVERY_SIGNATURES_REQUIRED' USING ERRCODE='22023';
  END IF;
  SELECT count(*) FILTER(WHERE x.inspection_id=p.id AND (x.type LIKE 'pickup%' OR x.type IN ('odometer_pickup','fuel_pickup'))),
         count(*) FILTER(WHERE x.inspection_id=d.id AND (x.type LIKE 'delivery%' OR x.type IN ('odometer_delivery','fuel_delivery')))
  INTO pickup_photos,delivery_photos FROM public.photos x WHERE x.job_id=j.id AND x.org_id=p_org_id AND x.run_id=s.run_id AND x.archived_at IS NULL AND nullif(btrim(x.url),'') IS NOT NULL;
  IF pickup_photos=0 OR delivery_photos=0 THEN RAISE EXCEPTION 'DRIVER_PAY_INSPECTION_PHOTOS_REQUIRED' USING ERRCODE='22023'; END IF;
  -- A day entitlement across midnight must be explicitly reconciled; no
  -- speculative service day or double daily payment.
  IF (p.inspected_at AT TIME ZONE 'Europe/London')::date<>(d.inspected_at AT TIME ZONE 'Europe/London')::date AND
    EXISTS(SELECT 1 FROM driver_pay.agreement_versions v, LATERAL jsonb_array_elements(v.rules->'components') c WHERE v.id=a.agreement_version_id AND c->>'kind' IN ('per_day','daily_guarantee','retainer','weekend_uplift','bank_holiday_uplift')) THEN
   RAISE EXCEPTION 'DRIVER_PAY_CROSS_DAY_REVIEW_REQUIRED' USING ERRCODE='22023';
  END IF;
  performed_date:=(d.inspected_at AT TIME ZONE 'Europe/London')::date;
 END IF;
 manifest:=jsonb_build_object('org_id',p_org_id,'segment_id',s.id,'job_id',j.id,'run_id',s.run_id,'assignment_id',a.id,
  'driver_profile_id',a.driver_profile_id,'agreement_version_id',a.agreement_version_id,'event',event,'work_date',performed_date,
  'planned_miles',s.planned_road_miles,'client_id',s.client_id,'vehicle_type',s.vehicle_type,
  'pickup_inspection_id',p.id,'delivery_inspection_id',d.id,'abort_id',b.id,'split_proof_id',proof.id,'split_proof_hash',proof.evidence_hash,
  'inspection_hashes',coalesce((SELECT jsonb_agg(jsonb_build_object('id',x.id,'hash',driver_pay.pay_hash(to_jsonb(x))) ORDER BY x.id) FROM public.inspections x WHERE x.job_id=j.id AND x.org_id=p_org_id AND x.run_id=s.run_id AND x.archived_at IS NULL),'[]'::jsonb),
  'photo_hashes',coalesce((SELECT jsonb_agg(jsonb_build_object('id',x.id,'hash',driver_pay.pay_hash(to_jsonb(x))) ORDER BY x.id) FROM public.photos x WHERE x.job_id=j.id AND x.org_id=p_org_id AND x.run_id=s.run_id AND x.archived_at IS NULL),'[]'::jsonb),
  'evidence_hashes',coalesce((SELECT jsonb_agg(jsonb_build_object('id',x.id,'hash',driver_pay.pay_hash(to_jsonb(x))) ORDER BY x.id) FROM public.evidence_items x WHERE x.job_id=j.id AND x.org_id=p_org_id AND x.run_id=s.run_id AND x.archived_at IS NULL),'[]'::jsonb),
  'damage_hashes',coalesce((SELECT jsonb_agg(jsonb_build_object('id',x.id,'hash',driver_pay.pay_hash(to_jsonb(x))) ORDER BY x.id) FROM public.damage_items x JOIN public.inspections i ON i.id=x.inspection_id WHERE i.job_id=j.id AND x.org_id=p_org_id AND x.run_id=s.run_id AND x.archived_at IS NULL),'[]'::jsonb),
  'abort_hash',CASE WHEN b.id IS NULL THEN NULL ELSE driver_pay.pay_hash(to_jsonb(b)) END);
 RETURN manifest||jsonb_build_object('fingerprint',driver_pay.pay_hash(manifest));
END $$;

CREATE OR REPLACE FUNCTION public.driver_pay_review_segment_evidence(p_org_id uuid,p_segment_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
BEGIN
 PERFORM driver_pay.require_agreement_org(p_org_id,'driver_pay.earnings.view');
 RETURN driver_pay.evidence_candidate(p_org_id,p_segment_id);
END $$;

-- Approved supplemental facts are manual attestations tied to a mandatory
-- evidence reference and reason; they are NOT route, driver, client, event,
-- price or other caller-supplied preview overrides.
CREATE OR REPLACE FUNCTION driver_pay.work_context(p_manifest jsonb,p_facts jsonb) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE SET search_path='' AS $$
DECLARE k text; ctx jsonb;
BEGIN
 IF jsonb_typeof(p_facts) IS DISTINCT FROM 'object' OR EXISTS(SELECT 1 FROM jsonb_object_keys(p_facts) x WHERE x NOT IN ('approved_hours','approved_wait_hours','approved_overnights','approved_reposition_miles','agreed_abort_hours','bank_holiday','urgent')) THEN
  RAISE EXCEPTION 'DRIVER_PAY_INVALID_WORK_FACTS' USING ERRCODE='22023';
 END IF;
 FOR k IN SELECT jsonb_object_keys(p_facts) LOOP
  IF k IN ('bank_holiday','urgent') THEN PERFORM driver_pay.calc_v1_flag(p_facts,k);
  ELSE PERFORM driver_pay.calc_v1_quantity(p_facts,k); END IF;
 END LOOP;
 ctx:=p_facts||jsonb_build_object('event',p_manifest->>'event','client_id',p_manifest->'client_id','vehicle_type',p_manifest->'vehicle_type','weekend',extract(isodow FROM (p_manifest->>'work_date')::date) IN (6,7));
 IF p_manifest->'planned_miles'<>'null'::jsonb THEN ctx:=ctx||jsonb_build_object('planned_miles',trim_scale((p_manifest->>'planned_miles')::numeric)::text); END IF;
 RETURN ctx;
END $$;

CREATE OR REPLACE FUNCTION public.driver_pay_record_segment_work(p_org_id uuid,p_segment_id uuid,p_evidence_fingerprint text,p_approved_facts jsonb,p_review_reference text,p_reason text,p_request_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE actor record; s driver_pay.job_segments%ROWTYPE; w driver_pay.work_records%ROWTYPE; manifest jsonb; ctx jsonb; v driver_pay.agreement_versions%ROWTYPE;
BEGIN
 SELECT * INTO actor FROM driver_pay.require_agreement_org(p_org_id,'driver_pay.earnings.record');
 IF p_request_id IS NULL OR p_review_reference IS NULL OR length(btrim(p_review_reference)) NOT BETWEEN 1 AND 500 OR p_reason IS NULL OR length(btrim(p_reason)) NOT BETWEEN 1 AND 1000 THEN RAISE EXCEPTION 'DRIVER_PAY_REVIEW_REFERENCE_AND_REASON_REQUIRED' USING ERRCODE='22023'; END IF;
 SELECT * INTO s FROM driver_pay.job_segments x WHERE x.id=p_segment_id AND x.org_id=p_org_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'DRIVER_PAY_SEGMENT_NOT_FOUND' USING ERRCODE='42501'; END IF;
 PERFORM 1 FROM public.jobs j WHERE j.id=s.job_id AND j.org_id=p_org_id FOR UPDATE;
 PERFORM pg_advisory_xact_lock(hashtextextended(p_org_id::text||':work:'||p_request_id::text,0));
 SELECT * INTO w FROM driver_pay.work_records x WHERE x.org_id=p_org_id AND x.request_id=p_request_id;
 IF FOUND THEN
  IF ROW(w.segment_id,w.evidence_fingerprint,w.approved_facts,w.review_reference,w.reason) IS DISTINCT FROM ROW(p_segment_id,p_evidence_fingerprint,p_approved_facts,btrim(p_review_reference),btrim(p_reason)) THEN RAISE EXCEPTION 'DRIVER_PAY_REQUEST_CONFLICT' USING ERRCODE='23505'; END IF;
  RETURN to_jsonb(w);
 END IF;
 IF EXISTS(SELECT 1 FROM driver_pay.evidence_approvals x WHERE x.segment_id=s.id) THEN RAISE EXCEPTION 'DRIVER_PAY_ALREADY_APPROVED_CORRECTION_REQUIRED' USING ERRCODE='22023'; END IF;
 manifest:=driver_pay.evidence_candidate(p_org_id,s.id);
 IF manifest->>'fingerprint' IS DISTINCT FROM p_evidence_fingerprint THEN RAISE EXCEPTION 'DRIVER_PAY_EVIDENCE_CHANGED' USING ERRCODE='22023'; END IF;
 ctx:=driver_pay.work_context(manifest,p_approved_facts);
 SELECT * INTO v FROM driver_pay.agreement_versions x WHERE x.id=(manifest->>'agreement_version_id')::uuid AND x.org_id=p_org_id;
 -- Incomplete monetary facts may be reviewed after work; the pending record
 -- has no payable and no caller-provided calculation result. Only approval
 -- attempts calculation. In particular daily/retainer abort ambiguity stays held.
 INSERT INTO driver_pay.work_records(org_id,segment_id,assignment_id,driver_profile_id,agreement_version_id,job_id,run_id,record_no,event,work_date,evidence_fingerprint,evidence_manifest,approved_facts,calculation_context,review_reference,reason,recorded_by,request_id)
 VALUES(p_org_id,s.id,(manifest->>'assignment_id')::uuid,(manifest->>'driver_profile_id')::uuid,v.id,s.job_id,s.run_id,
 (SELECT coalesce(max(x.record_no),0)+1 FROM driver_pay.work_records x WHERE x.segment_id=s.id),manifest->>'event',(manifest->>'work_date')::date,p_evidence_fingerprint,manifest,p_approved_facts,ctx,btrim(p_review_reference),btrim(p_reason),actor.user_id,p_request_id) RETURNING * INTO w;
 INSERT INTO driver_pay.audit_events(actor_user_id,actor_role,org_id,entity_type,entity_id,action,reason,new_values) VALUES(actor.user_id,actor.role,p_org_id,'work_record',w.id,'recorded_pending',w.reason,to_jsonb(w));
 RETURN to_jsonb(w);
END $$;

CREATE OR REPLACE FUNCTION driver_pay.current_work_state(w driver_pay.work_records) RETURNS text
LANGUAGE plpgsql STABLE SET search_path='' AS $$
DECLARE manifest jsonb;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.jobs j WHERE j.id=w.job_id AND j.org_id=w.org_id AND j.current_run_id=w.run_id) THEN RETURN 'superseded'; END IF;
 IF EXISTS(SELECT 1 FROM driver_pay.work_records x WHERE x.segment_id=w.segment_id AND x.record_no>w.record_no) THEN RETURN 'superseded'; END IF;
 BEGIN
  manifest:=driver_pay.evidence_candidate(w.org_id,w.segment_id);
 EXCEPTION WHEN SQLSTATE '22023' OR SQLSTATE '42501' THEN RETURN 'held:'||SQLERRM;
 END;
 IF manifest->>'fingerprint' IS DISTINCT FROM w.evidence_fingerprint THEN RETURN 'held:DRIVER_PAY_EVIDENCE_CHANGED'; END IF;
 RETURN 'current';
END $$;

CREATE OR REPLACE FUNCTION driver_pay.post_earning(p_org_id uuid,p_driver_id uuid,p_version_id uuid,p_approval_id uuid,p_kind text,p_key text,p_start date,p_end date,p_related uuid,p_manifest jsonb,p_ctx jsonb,p_reference text,p_reason text,p_user uuid,p_role text,p_request_id uuid) RETURNS driver_pay.earning_events
LANGUAGE plpgsql SET search_path='' AS $$
DECLARE v driver_pay.agreement_versions%ROWTYPE; calc jsonb; e driver_pay.earning_events%ROWTYPE;
BEGIN
 SELECT * INTO v FROM driver_pay.agreement_versions x WHERE x.id=p_version_id AND x.org_id=p_org_id AND x.driver_profile_id=p_driver_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'DRIVER_PAY_MISSING_AGREEMENT' USING ERRCODE='22023'; END IF;
 calc:=driver_pay.calculate_v1(v.rules,v.currency,v.currency_exponent,v.vat_mode,trim_scale(v.vat_rate)::text,p_ctx);
 INSERT INTO driver_pay.earning_events(org_id,driver_profile_id,agreement_version_id,approval_id,event_kind,entitlement_key,period_start,period_end,related_earning_id,source_manifest,calculation_context,calculation_result,currency,currency_exponent,net_minor,vat_minor,gross_minor,review_reference,reason,created_by,request_id)
 VALUES(p_org_id,p_driver_id,v.id,p_approval_id,p_kind,p_key,p_start,p_end,p_related,p_manifest,p_ctx,calc,v.currency,v.currency_exponent,(calc->>'net_minor')::numeric,(calc->>'vat_minor')::numeric,(calc->>'gross_minor')::numeric,btrim(p_reference),btrim(p_reason),p_user,p_request_id) RETURNING * INTO e;
 INSERT INTO driver_pay.audit_events(actor_user_id,actor_role,org_id,entity_type,entity_id,action,reason,new_values) VALUES(p_user,p_role,p_org_id,'earning_event',e.id,'entitlement_approved',e.reason,to_jsonb(e));
 RETURN e;
END $$;

CREATE OR REPLACE FUNCTION driver_pay.earning_json(e driver_pay.earning_events) RETURNS jsonb
LANGUAGE sql STABLE SET search_path='' AS $$ SELECT to_jsonb(e)||jsonb_build_object('net_minor',e.net_minor::text,'vat_minor',e.vat_minor::text,'gross_minor',e.gross_minor::text) $$;

CREATE OR REPLACE FUNCTION public.driver_pay_approve_segment_evidence(p_org_id uuid,p_work_record_id uuid,p_evidence_fingerprint text,p_reason text,p_request_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE actor record; w driver_pay.work_records%ROWTYPE; a driver_pay.evidence_approvals%ROWTYPE; e driver_pay.earning_events%ROWTYPE; state text;
BEGIN
 SELECT * INTO actor FROM driver_pay.require_agreement_org(p_org_id,'driver_pay.earnings.approve');
 IF p_request_id IS NULL OR p_reason IS NULL OR length(btrim(p_reason)) NOT BETWEEN 1 AND 1000 THEN RAISE EXCEPTION 'DRIVER_PAY_REQUEST_AND_REASON_REQUIRED' USING ERRCODE='22023'; END IF;
 SELECT * INTO w FROM driver_pay.work_records x WHERE x.id=p_work_record_id AND x.org_id=p_org_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'DRIVER_PAY_WORK_RECORD_NOT_FOUND' USING ERRCODE='42501'; END IF;
 PERFORM 1 FROM public.jobs j WHERE j.id=w.job_id AND j.org_id=p_org_id FOR UPDATE;
 -- All approvals and adjustments for the driver serialize, including aggregate
 -- entitlements. A stable natural key and unique request are further backstops.
 PERFORM pg_advisory_xact_lock(hashtextextended(p_org_id::text||':driver:'||w.driver_profile_id::text,0));
 PERFORM pg_advisory_xact_lock(hashtextextended(p_org_id::text||':earning:'||p_request_id::text,0));
 SELECT * INTO a FROM driver_pay.evidence_approvals x WHERE x.org_id=p_org_id AND x.request_id=p_request_id;
 IF FOUND THEN
  IF ROW(a.work_record_id,a.evidence_fingerprint,a.reason) IS DISTINCT FROM ROW(w.id,p_evidence_fingerprint,btrim(p_reason)) THEN RAISE EXCEPTION 'DRIVER_PAY_REQUEST_CONFLICT' USING ERRCODE='23505'; END IF;
  SELECT * INTO e FROM driver_pay.earning_events x WHERE x.approval_id=a.id;
  RETURN jsonb_build_object('approval',to_jsonb(a),'earning',driver_pay.earning_json(e),'source_state',driver_pay.current_work_state(w));
 END IF;
 IF EXISTS(SELECT 1 FROM driver_pay.evidence_approvals x WHERE x.segment_id=w.segment_id) THEN RAISE EXCEPTION 'DRIVER_PAY_ALREADY_APPROVED_CORRECTION_REQUIRED' USING ERRCODE='23505'; END IF;
 state:=driver_pay.current_work_state(w);
 IF state<>'current' OR p_evidence_fingerprint IS DISTINCT FROM w.evidence_fingerprint THEN RAISE EXCEPTION 'DRIVER_PAY_EVIDENCE_NOT_CURRENT: %',state USING ERRCODE='22023'; END IF;
 INSERT INTO driver_pay.evidence_approvals(org_id,work_record_id,segment_id,evidence_fingerprint,approved_by,reason,request_id)
 VALUES(p_org_id,w.id,w.segment_id,w.evidence_fingerprint,actor.user_id,btrim(p_reason),p_request_id) RETURNING * INTO a;
 -- Atomic: if engine refuses missing/ambiguous facts, neither approval nor
 -- earning exists. No client-provided rate, amount or mileage reaches it.
 e:=driver_pay.post_earning(p_org_id,w.driver_profile_id,w.agreement_version_id,a.id,w.event,'segment:'||w.segment_id::text,w.work_date,w.work_date,NULL,
 jsonb_build_object('work_record_id',w.id,'evidence_fingerprint',w.evidence_fingerprint),w.calculation_context,w.review_reference,p_reason,actor.user_id,actor.role,p_request_id);
 INSERT INTO driver_pay.audit_events(actor_user_id,actor_role,org_id,entity_type,entity_id,action,reason,new_values) VALUES(actor.user_id,actor.role,p_org_id,'evidence_approval',a.id,'approved',a.reason,to_jsonb(a));
 RETURN jsonb_build_object('approval',to_jsonb(a),'earning',driver_pay.earning_json(e),'source_state','current');
END $$;

-- A day or retainer closes only after the relevant London calendar interval.
-- The source set is reconstructed from all current, reviewed work, not from
-- a caller-selected subset. Unplanned/incomplete jobs that could contribute
-- to this interval stop approval. No aggregate is paid from an abort alone.
CREATE OR REPLACE FUNCTION driver_pay.aggregate_candidate(p_org_id uuid,p_driver_id uuid,p_kind text,p_start date) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path='' AS $$
DECLARE finish date; today date:=(now() AT TIME ZONE 'Europe/London')::date; source jsonb; w driver_pay.work_records%ROWTYPE; v driver_pay.agreement_versions%ROWTYPE;
 e driver_pay.earning_events%ROWTYPE; chosen_version uuid; chosen_client jsonb; chosen_vehicle jsonb; scoped boolean; base numeric:=0; count_rows int:=0;
 ctx jsonb; source_rows jsonb:='[]'::jsonb; target_kinds text[]; state text;
BEGIN
 IF p_start IS NULL OR NOT isfinite(p_start) OR p_kind IS NULL OR p_kind NOT IN ('day','week','month') THEN RAISE EXCEPTION 'DRIVER_PAY_INVALID_AGGREGATE_PERIOD' USING ERRCODE='22023'; END IF;
 finish:=CASE p_kind WHEN 'day' THEN p_start WHEN 'week' THEN p_start+6 ELSE (p_start+INTERVAL '1 month -1 day')::date END;
 IF (p_kind='week' AND extract(isodow FROM p_start)<>1) OR (p_kind='month' AND extract(day FROM p_start)<>1) OR finish>=today THEN RAISE EXCEPTION 'DRIVER_PAY_AGGREGATE_PERIOD_NOT_CLOSED' USING ERRCODE='22023'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.driver_profiles x WHERE x.id=p_driver_id AND x.org_id=p_org_id) THEN RAISE EXCEPTION 'DRIVER_PAY_DRIVER_NOT_FOUND' USING ERRCODE='42501'; END IF;
 -- Include scheduled jobs, actual delivery and abort dates, and existing work
 -- records. Do not let missing segment planning silently remove an earning.
 IF EXISTS(
  SELECT 1 FROM public.jobs j WHERE j.org_id=p_org_id AND (j.driver_id=p_driver_id OR EXISTS(
   SELECT 1 FROM driver_pay.job_segments z JOIN LATERAL (SELECT x.driver_profile_id FROM driver_pay.segment_assignments x WHERE x.segment_id=z.id ORDER BY x.assignment_no DESC LIMIT 1) la ON true
   WHERE z.job_id=j.id AND z.run_id=j.current_run_id AND la.driver_profile_id=p_driver_id))
   AND j.status NOT IN ('draft','incomplete','cancelled','failed')
   AND (j.job_date BETWEEN p_start AND finish OR
    EXISTS(SELECT 1 FROM public.inspections i WHERE i.job_id=j.id AND i.org_id=p_org_id AND i.run_id=j.current_run_id AND i.archived_at IS NULL AND (i.inspected_at AT TIME ZONE 'Europe/London')::date BETWEEN p_start AND finish) OR
    EXISTS(SELECT 1 FROM public.job_aborts b WHERE b.job_id=j.id AND b.org_id=p_org_id AND b.run_id=j.current_run_id AND b.reopened_at IS NULL AND (b.confirmed_at AT TIME ZONE 'Europe/London')::date BETWEEN p_start AND finish) OR
    EXISTS(SELECT 1 FROM public.evidence_items i JOIN public.driver_profiles dp ON dp.user_id=i.captured_by AND dp.org_id=p_org_id
      WHERE i.job_id=j.id AND i.org_id=p_org_id AND i.run_id=j.current_run_id AND i.archived_at IS NULL AND i.category='document'
        AND dp.id=p_driver_id AND (i.captured_at AT TIME ZONE 'Europe/London')::date BETWEEN p_start AND finish))
   AND (NOT EXISTS(SELECT 1 FROM driver_pay.job_segments z WHERE z.job_id=j.id AND z.run_id=j.current_run_id)
    OR EXISTS(SELECT 1 FROM driver_pay.job_segments z JOIN LATERAL (SELECT x.driver_profile_id FROM driver_pay.segment_assignments x WHERE x.segment_id=z.id ORDER BY x.assignment_no DESC LIMIT 1) la ON true
       WHERE z.job_id=j.id AND z.run_id=j.current_run_id AND la.driver_profile_id=p_driver_id
       AND NOT EXISTS(SELECT 1 FROM driver_pay.work_records x JOIN driver_pay.evidence_approvals a ON a.work_record_id=x.id JOIN driver_pay.earning_events y ON y.approval_id=a.id WHERE x.segment_id=z.id AND x.org_id=p_org_id AND x.driver_profile_id=p_driver_id AND driver_pay.current_work_state(x)='current')))
 ) THEN RAISE EXCEPTION 'DRIVER_PAY_AGGREGATE_INCOMPLETE_WORK' USING ERRCODE='22023'; END IF;
 target_kinds:=CASE WHEN p_kind='day' THEN ARRAY['per_day','daily_guarantee'] ELSE ARRAY['retainer'] END;
 FOR w IN SELECT x.* FROM driver_pay.work_records x WHERE x.org_id=p_org_id AND x.driver_profile_id=p_driver_id AND x.work_date BETWEEN p_start AND finish AND x.event='segment'
  AND NOT EXISTS(SELECT 1 FROM driver_pay.work_records y WHERE y.segment_id=x.segment_id AND y.record_no>x.record_no) ORDER BY x.id LOOP
  state:=driver_pay.current_work_state(w);
  IF state='superseded' THEN CONTINUE; END IF;
  IF state<>'current' THEN RAISE EXCEPTION 'DRIVER_PAY_AGGREGATE_SOURCE_HELD' USING ERRCODE='22023'; END IF;
  SELECT y.* INTO e FROM driver_pay.evidence_approvals a JOIN driver_pay.earning_events y ON y.approval_id=a.id WHERE a.work_record_id=w.id AND a.org_id=p_org_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'DRIVER_PAY_AGGREGATE_INCOMPLETE_WORK' USING ERRCODE='22023'; END IF;
  SELECT * INTO v FROM driver_pay.agreement_versions x WHERE x.id=w.agreement_version_id;
  -- Fail closed on a mixed agreement/day or period, even if another version
  -- has an equal nominal rate. A deliberate correction must reconcile it.
  IF chosen_version IS NULL THEN chosen_version:=v.id;chosen_client:=w.calculation_context->'client_id';chosen_vehicle:=w.calculation_context->'vehicle_type';
  ELSIF chosen_version<>v.id THEN RAISE EXCEPTION 'DRIVER_PAY_AGGREGATE_MIXED_AGREEMENTS' USING ERRCODE='22023'; END IF;
  scoped:=EXISTS(SELECT 1 FROM jsonb_array_elements(v.rules->'components') c WHERE c->>'kind'=ANY(target_kinds) AND (c ? 'client_id' OR c ? 'vehicle_type'));
  IF scoped AND (chosen_client IS DISTINCT FROM w.calculation_context->'client_id' OR chosen_vehicle IS DISTINCT FROM w.calculation_context->'vehicle_type') THEN RAISE EXCEPTION 'DRIVER_PAY_AGGREGATE_MIXED_SCOPE' USING ERRCODE='22023'; END IF;
  SELECT base+coalesce(sum((c->>'amount_minor')::numeric),0) INTO base FROM jsonb_array_elements(e.calculation_result->'lines') c WHERE c->>'kind' IN ('per_mile','per_job','hourly','minimum_job');
  source_rows:=source_rows||jsonb_build_object('work_record_id',w.id,'earning_id',e.id,'evidence_fingerprint',w.evidence_fingerprint);
  count_rows:=count_rows+1;
 END LOOP;
 IF count_rows=0 THEN RAISE EXCEPTION 'DRIVER_PAY_AGGREGATE_NO_APPROVED_SERVICE' USING ERRCODE='22023'; END IF;
 IF NOT EXISTS(SELECT 1 FROM jsonb_array_elements(v.rules->'components') c WHERE c->>'kind'=ANY(target_kinds)) THEN RAISE EXCEPTION 'DRIVER_PAY_AGGREGATE_NOT_APPLICABLE' USING ERRCODE='22023'; END IF;
 ctx:=jsonb_build_object('event',CASE WHEN p_kind='day' THEN 'day' ELSE 'retainer' END,'client_id',chosen_client,'vehicle_type',chosen_vehicle,'scope_confirmed',true);
 IF p_kind='day' THEN ctx:=ctx||jsonb_build_object('day_other_base_minor',round(base,0)::text); ELSE ctx:=ctx||jsonb_build_object('retainer_period',p_kind); END IF;
 source:=jsonb_build_object('org_id',p_org_id,'driver_profile_id',p_driver_id,'agreement_version_id',chosen_version,'period_kind',p_kind,'period_start',p_start,'period_end',finish,'work_sources',source_rows,'context',ctx);
 RETURN source||jsonb_build_object('fingerprint',driver_pay.pay_hash(source));
END $$;

CREATE OR REPLACE FUNCTION public.driver_pay_review_aggregate(p_org_id uuid,p_driver_profile_id uuid,p_period_kind text,p_period_start date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
BEGIN
 PERFORM driver_pay.require_agreement_org(p_org_id,'driver_pay.earnings.view');
 RETURN driver_pay.aggregate_candidate(p_org_id,p_driver_profile_id,p_period_kind,p_period_start);
END $$;

CREATE OR REPLACE FUNCTION public.driver_pay_approve_aggregate(p_org_id uuid,p_driver_profile_id uuid,p_period_kind text,p_period_start date,p_source_fingerprint text,p_day_fraction text,p_review_reference text,p_reason text,p_request_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE actor record; m jsonb; ctx jsonb; e driver_pay.earning_events%ROWTYPE; k text; kind text; finish date;
BEGIN
 SELECT * INTO actor FROM driver_pay.require_agreement_org(p_org_id,'driver_pay.earnings.approve');
 IF p_request_id IS NULL OR p_review_reference IS NULL OR length(btrim(p_review_reference)) NOT BETWEEN 1 AND 500 OR p_reason IS NULL OR length(btrim(p_reason)) NOT BETWEEN 1 AND 1000 THEN RAISE EXCEPTION 'DRIVER_PAY_REVIEW_REFERENCE_AND_REASON_REQUIRED' USING ERRCODE='22023'; END IF;
 IF p_period_kind IS NULL OR p_period_kind NOT IN ('day','week','month') OR p_period_start IS NULL OR NOT isfinite(p_period_start) OR (p_period_kind<>'day' AND p_day_fraction IS NOT NULL) THEN RAISE EXCEPTION 'DRIVER_PAY_INVALID_AGGREGATE_PERIOD' USING ERRCODE='22023'; END IF;
 kind:=CASE WHEN p_period_kind='day' THEN 'day' ELSE 'retainer' END;
 k:=kind||':'||p_driver_profile_id::text||':'||to_char(p_period_start,'YYYY-MM-DD');
 PERFORM pg_advisory_xact_lock(hashtextextended(p_org_id::text||':driver:'||p_driver_profile_id::text,0));
 PERFORM pg_advisory_xact_lock(hashtextextended(p_org_id::text||':earning:'||p_request_id::text,0));
 SELECT * INTO e FROM driver_pay.earning_events x WHERE x.org_id=p_org_id AND x.request_id=p_request_id;
 IF FOUND THEN
  IF ROW(e.entitlement_key,e.source_manifest->>'fingerprint',e.source_manifest->>'period_kind',e.calculation_context->>'day_fraction',e.review_reference,e.reason)
    IS DISTINCT FROM ROW(k,p_source_fingerprint,p_period_kind,p_day_fraction,btrim(p_review_reference),btrim(p_reason)) THEN RAISE EXCEPTION 'DRIVER_PAY_REQUEST_CONFLICT' USING ERRCODE='23505'; END IF;
  RETURN driver_pay.earning_json(e);
 END IF;
 m:=driver_pay.aggregate_candidate(p_org_id,p_driver_profile_id,p_period_kind,p_period_start);
 IF m->>'fingerprint' IS DISTINCT FROM p_source_fingerprint THEN RAISE EXCEPTION 'DRIVER_PAY_AGGREGATE_SOURCE_CHANGED' USING ERRCODE='22023'; END IF;
 finish:=(m->>'period_end')::date;
 IF EXISTS(SELECT 1 FROM driver_pay.earning_events x WHERE x.org_id=p_org_id AND x.driver_profile_id=p_driver_profile_id AND x.event_kind=kind AND x.period_start<=finish AND x.period_end>=p_period_start) THEN RAISE EXCEPTION 'DRIVER_PAY_AGGREGATE_ALREADY_APPROVED_CORRECTION_REQUIRED' USING ERRCODE='23505'; END IF;
 ctx:=m->'context';
 IF p_period_kind='day' THEN ctx:=ctx||jsonb_build_object('day_fraction',p_day_fraction); END IF;
 e:=driver_pay.post_earning(p_org_id,p_driver_profile_id,(m->>'agreement_version_id')::uuid,NULL,kind,k,p_period_start,finish,NULL,m,ctx,p_review_reference,p_reason,actor.user_id,actor.role,p_request_id);
 RETURN driver_pay.earning_json(e);
END $$;

-- Recompute source eligibility instead of mutating approved history. The
-- future settlement engine MUST filter on 'payable', repeat under its locks
-- at approval, and compensate rather than rewrite locked settlements.
CREATE OR REPLACE FUNCTION driver_pay.earning_state(e driver_pay.earning_events) RETURNS text
LANGUAGE plpgsql STABLE SET search_path='' AS $$
DECLARE w driver_pay.work_records%ROWTYPE; m jsonb; state text; prior driver_pay.earning_events%ROWTYPE;
BEGIN
 IF e.event_kind IN ('segment','abort') THEN
  SELECT x.* INTO w FROM driver_pay.evidence_approvals a JOIN driver_pay.work_records x ON x.id=a.work_record_id WHERE a.id=e.approval_id AND a.org_id=e.org_id;
  IF NOT FOUND THEN RETURN 'held:DRIVER_PAY_MISSING_SOURCE'; END IF;
  state:=driver_pay.current_work_state(w);
  IF state<>'current' THEN RETURN state; END IF;
  IF jsonb_array_length(e.calculation_result->'lines')=0 THEN RETURN 'approved_aggregate_source'; END IF;
 ELSIF e.event_kind IN ('day','retainer') THEN
  BEGIN
   m:=driver_pay.aggregate_candidate(e.org_id,e.driver_profile_id,e.source_manifest->>'period_kind',e.period_start);
  EXCEPTION WHEN SQLSTATE '22023' OR SQLSTATE '42501' THEN RETURN 'held:'||SQLERRM;
  END;
  IF m->>'fingerprint' IS DISTINCT FROM e.source_manifest->>'fingerprint' THEN RETURN 'held:DRIVER_PAY_AGGREGATE_SOURCE_CHANGED'; END IF;
 ELSE
  SELECT * INTO prior FROM driver_pay.earning_events x WHERE x.id=e.related_earning_id AND x.org_id=e.org_id;
  IF NOT FOUND OR prior.event_kind='adjustment' THEN RETURN 'held:DRIVER_PAY_INVALID_ADJUSTMENT_SOURCE'; END IF;
  state:=driver_pay.earning_state(prior);
  IF state<>'payable' THEN RETURN 'held:DRIVER_PAY_ADJUSTMENT_SOURCE_NOT_PAYABLE'; END IF;
 END IF;
 RETURN 'payable';
END $$;

-- Exceptional adjustment/bonus approval, not payment. Exact references are
-- unique and a related original is mandatory. Post-settlement compensation
-- for stale originals is deferred to the settlement-aware later stage.
CREATE OR REPLACE FUNCTION public.driver_pay_approve_adjustment(p_org_id uuid,p_earning_id uuid,p_amount text,p_review_reference text,p_reason text,p_request_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE actor record; original driver_pay.earning_events%ROWTYPE; e driver_pay.earning_events%ROWTYPE; ctx jsonb; k text;
BEGIN
 SELECT * INTO actor FROM driver_pay.require_agreement_org(p_org_id,'driver_pay.earnings.approve');
 IF p_request_id IS NULL OR p_review_reference IS NULL OR length(btrim(p_review_reference)) NOT BETWEEN 1 AND 500 OR p_reason IS NULL OR length(btrim(p_reason)) NOT BETWEEN 1 AND 1000 OR p_amount IS NULL OR p_amount !~ '^-?(0|[1-9][0-9]{0,9})(\.[0-9]{1,4})?$' OR p_amount::numeric=0 THEN RAISE EXCEPTION 'DRIVER_PAY_INVALID_ADJUSTMENT' USING ERRCODE='22023'; END IF;
 SELECT * INTO original FROM driver_pay.earning_events x WHERE x.id=p_earning_id AND x.org_id=p_org_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'DRIVER_PAY_EARNING_NOT_FOUND' USING ERRCODE='42501'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(p_org_id::text||':driver:'||original.driver_profile_id::text,0));
 PERFORM pg_advisory_xact_lock(hashtextextended(p_org_id::text||':earning:'||p_request_id::text,0));
 k:='adjustment:'||driver_pay.pay_hash(to_jsonb(btrim(p_review_reference)));
 SELECT * INTO e FROM driver_pay.earning_events x WHERE x.org_id=p_org_id AND x.request_id=p_request_id;
 IF FOUND THEN
  IF ROW(e.related_earning_id,e.calculation_context->>'adjustment_amount',e.review_reference,e.reason)
    IS DISTINCT FROM ROW(p_earning_id,p_amount,btrim(p_review_reference),btrim(p_reason)) THEN RAISE EXCEPTION 'DRIVER_PAY_REQUEST_CONFLICT' USING ERRCODE='23505'; END IF;
  RETURN driver_pay.earning_json(e);
 END IF;
 IF original.event_kind='adjustment' OR driver_pay.earning_state(original)<>'payable' THEN RAISE EXCEPTION 'DRIVER_PAY_ADJUSTMENT_SOURCE_NOT_PAYABLE' USING ERRCODE='22023'; END IF;
 ctx:=jsonb_build_object('event','adjustment','adjustment_amount',p_amount,'adjustment_reason',btrim(p_reason));
 e:=driver_pay.post_earning(p_org_id,original.driver_profile_id,original.agreement_version_id,NULL,'adjustment',k,original.period_start,original.period_end,original.id,jsonb_build_object('related_earning_id',original.id),ctx,p_review_reference,p_reason,actor.user_id,actor.role,p_request_id);
 RETURN driver_pay.earning_json(e);
END $$;

CREATE OR REPLACE FUNCTION public.driver_pay_list_work_records(p_org_id uuid,p_driver_profile_id uuid DEFAULT NULL) RETURNS SETOF jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
BEGIN
 PERFORM driver_pay.require_agreement_org(p_org_id,'driver_pay.earnings.view');
 RETURN QUERY SELECT to_jsonb(w)||jsonb_build_object('source_state',driver_pay.current_work_state(w),'review_state',CASE WHEN EXISTS(SELECT 1 FROM driver_pay.evidence_approvals a WHERE a.work_record_id=w.id) THEN 'approved' ELSE 'pending' END)
 FROM driver_pay.work_records w WHERE w.org_id=p_org_id AND (p_driver_profile_id IS NULL OR w.driver_profile_id=p_driver_profile_id) ORDER BY w.recorded_at DESC,w.id;
END $$;
CREATE OR REPLACE FUNCTION public.driver_pay_list_earnings(p_org_id uuid,p_driver_profile_id uuid DEFAULT NULL) RETURNS SETOF jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
BEGIN
 PERFORM driver_pay.require_agreement_org(p_org_id,'driver_pay.earnings.view');
 RETURN QUERY SELECT driver_pay.earning_json(e)||jsonb_build_object('eligibility',driver_pay.earning_state(e)) FROM driver_pay.earning_events e
 WHERE e.org_id=p_org_id AND (p_driver_profile_id IS NULL OR e.driver_profile_id=p_driver_profile_id) ORDER BY e.created_at DESC,e.id;
END $$;

REVOKE ALL ON FUNCTION driver_pay.pay_hash(jsonb),driver_pay.split_document_manifest(uuid,uuid,uuid,uuid,uuid),public.driver_pay_register_split_evidence(uuid,uuid,uuid,uuid,text,text,uuid),driver_pay.evidence_candidate(uuid,uuid),driver_pay.work_context(jsonb,jsonb),driver_pay.current_work_state(driver_pay.work_records),
 driver_pay.post_earning(uuid,uuid,uuid,uuid,text,text,date,date,uuid,jsonb,jsonb,text,text,uuid,text,uuid),driver_pay.aggregate_candidate(uuid,uuid,text,date),driver_pay.earning_state(driver_pay.earning_events),driver_pay.earning_json(driver_pay.earning_events),
 public.driver_pay_review_segment_evidence(uuid,uuid),public.driver_pay_record_segment_work(uuid,uuid,text,jsonb,text,text,uuid),public.driver_pay_approve_segment_evidence(uuid,uuid,text,text,uuid),
 public.driver_pay_review_aggregate(uuid,uuid,text,date),public.driver_pay_approve_aggregate(uuid,uuid,text,date,text,text,text,text,uuid),public.driver_pay_approve_adjustment(uuid,uuid,text,text,text,uuid),
 public.driver_pay_list_work_records(uuid,uuid),public.driver_pay_list_earnings(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.driver_pay_register_split_evidence(uuid,uuid,uuid,uuid,text,text,uuid),public.driver_pay_review_segment_evidence(uuid,uuid),public.driver_pay_record_segment_work(uuid,uuid,text,jsonb,text,text,uuid),public.driver_pay_approve_segment_evidence(uuid,uuid,text,text,uuid),
 public.driver_pay_review_aggregate(uuid,uuid,text,date),public.driver_pay_approve_aggregate(uuid,uuid,text,date,text,text,text,text,uuid),public.driver_pay_approve_adjustment(uuid,uuid,text,text,text,uuid),public.driver_pay_list_work_records(uuid,uuid),public.driver_pay_list_earnings(uuid,uuid) TO authenticated;
