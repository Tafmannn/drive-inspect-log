-- Driver Pay 11: jobs that run past midnight (owner request, 27 Dec 2026).
--
-- A job collected before midnight and delivered after it could not be approved
-- when the agreement had a day rate, daily guarantee, retainer, or a weekend or
-- bank holiday extra. An unapproved finished job then blocked the driver's whole
-- pay period, and nothing in the app could clear it.
--
--  * Such a job now counts on the day it was delivered. That is already the rule
--    for every other agreement, for the jobs list and for pay periods. A job
--    still has one work date, so it is never counted on two days.
--  * The evidence review says when a job ran past midnight, and the daily review
--    says when a day's only work is a job collected the day before.
--
-- Unchanged: evidence fingerprints, amounts and dates of everything already
-- approved; every job and every day still needs its own approval.
-- Forward-only. Rollback: supabase/rollback/20261227190000_driver_pay_11_overnight_jobs.down.sql

-- Batches 11 to 14 replace the functions below, some of which hold the "already paid outside Axentra" rule. They
-- keep that rule, so it has to be there first. If any of these functions has changed since the batches were
-- written, stop before changing anything instead of dropping someone else's rule.
DO $$ DECLARE changed text; BEGIN
 IF to_regprocedure('driver_pay.paid_outside(uuid,uuid)') IS NULL THEN RAISE EXCEPTION 'DRIVER_PAY_PAID_OUTSIDE_RULE_REQUIRED: apply 20261227183000 first'; END IF;
 SELECT string_agg(fn,', ' ORDER BY fn) INTO changed FROM (VALUES
  ('driver_pay.aggregate_candidate(uuid,uuid,text,date)','e82bbfceee84ceaaed10876909d533c8'),
  ('driver_pay.close_candidate(uuid,date)','b8402657c10af31528bf95a034b4380d'),
  ('driver_pay.correction_periods(driver_pay.work_records,jsonb)','bb13b4ed696560d2f2dcebd0a7a83ad0'),
  ('driver_pay.draft_candidate(uuid,uuid,text,date)','8c0f1f4d2607c6ce538afffc81e7af74'),
  ('driver_pay.draft_expense_sources(uuid,uuid,date)','ca4a0f02dca624d9eaa0a23818b3682f'),
  ('driver_pay.draft_sources(uuid,uuid,date)','ec87c46ff6f81e5267c1d7f7658e8db3'),
  ('driver_pay.evidence_candidate(uuid,uuid)','a17a2d8b4f64d798a1f5d3a6eef6c9e6'),
  ('driver_pay.expense_candidate(uuid,uuid,uuid)','677b788366d20db7a31da7265be296b0'),
  ('driver_pay.locked_json(driver_pay.locked_settlements)','23b527c62352299ca32239af5a01155c'),
  ('driver_pay.reconcile_finance(uuid,uuid)','18a6cfaad758d9f138b18fc6b130dae7'),
  ('driver_pay.run_draft_scheduler()','c3abe18cf75fd12dacc2ee1d59d7d421'),
  ('driver_pay.scoped_lines(uuid,date,date,uuid[])','614a4f3f47124fc7933ce57bb427dfeb'),
  ('driver_pay.settlement_amounts(uuid)','04df9fe41c251d418fe14815994f77e8'),
  ('driver_pay.unreversed_hold(uuid)','f3fe3f373dc2e3266d194900520396ed'),
  ('public.driver_pay_close_finance_period(uuid,date,text,text,uuid)','98586a73aa9b764b75951423f898c014'),
  ('public.driver_pay_jobs_to_review(uuid)','59e47bf45ec46f010838aa86d04de76b'),
  ('public.driver_pay_list_earnings(uuid,uuid)','91519f24881f02a22aed3e2e81eef17e'),
  ('public.driver_pay_list_locked_settlements(uuid,uuid)','5e1f6772110cb79f796804c0176094ae'),
  ('public.driver_pay_list_work_records(uuid,uuid)','8fafb0f4b5d12d995877f69c5f502386'),
  ('public.driver_pay_profitability(uuid,date,date)','cd0f207b80d69a71312be094b04fc888'),
  ('public.driver_pay_review_aggregate(uuid,uuid,text,date)','346a76ed1e5f6a4ac4816076713a92b6'),
  ('public.driver_pay_review_inbox(uuid)','dc4ddabc96f61942db7615a7d04a1782'),
  ('public.driver_pay_review_segment_evidence(uuid,uuid)','3a4f26bbcc981ad03f94c87a30d9bc82'),
  ('public.driver_pay_workspace_jobs(uuid,date,date)','53a5051d76d218a06353610df2e1ad33')
 ) v(fn,known) WHERE (SELECT md5(p.prosrc) FROM pg_proc p WHERE p.oid=to_regprocedure(v.fn)) IS DISTINCT FROM v.known;
 IF changed IS NOT NULL THEN RAISE EXCEPTION 'DRIVER_PAY_FUNCTION_CHANGED: %',changed; END IF;
END $$;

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
  -- Work that runs past midnight belongs to the day it was delivered, on every
  -- kind of agreement: one job, one work date, in one pay period.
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

-- UK date the vehicle was collected, from the evidence behind a review.
CREATE OR REPLACE FUNCTION driver_pay.collected_on(p_org_id uuid,p_manifest jsonb) RETURNS date
LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT coalesce(
  (SELECT (i.inspected_at AT TIME ZONE 'Europe/London')::date FROM public.inspections i
   WHERE i.id=(p_manifest->>'pickup_inspection_id')::uuid AND i.org_id=p_org_id),
  (SELECT (e.captured_at AT TIME ZONE 'Europe/London')::date FROM driver_pay.split_work_proofs s
   JOIN public.evidence_items e ON e.id=s.pickup_document_id AND e.org_id=s.org_id
   WHERE s.id=(p_manifest->>'split_proof_id')::uuid AND s.org_id=p_org_id))
$$;
REVOKE ALL ON FUNCTION driver_pay.collected_on(uuid,jsonb) FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION public.driver_pay_review_segment_evidence(p_org_id uuid,p_segment_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE m jsonb; v driver_pay.agreement_versions%ROWTYPE;
BEGIN
 PERFORM driver_pay.require_agreement_org(p_org_id,'driver_pay.earnings.view');
 m:=driver_pay.evidence_candidate(p_org_id,p_segment_id);
 SELECT * INTO v FROM driver_pay.agreement_versions x WHERE x.id=(m->>'agreement_version_id')::uuid AND x.org_id=p_org_id;
 -- Guidance for the reviewer, outside the fingerprinted evidence.
 -- collected_on is set only when the job ran past midnight.
 RETURN m||jsonb_build_object('collected_on',nullif(driver_pay.collected_on(p_org_id,m),(m->>'work_date')::date),
  'abort_stage_required',m->>'event'='abort' AND v.rules->'abort' ? 'stage',
  'abort_from_status',(SELECT b.from_status FROM public.job_aborts b WHERE b.id=(m->>'abort_id')::uuid),
  'waiting_free_minutes',driver_pay.calc_v1_component(v.rules,'waiting',m)->>'free_minutes');
END $$;

CREATE OR REPLACE FUNCTION public.driver_pay_review_aggregate(p_org_id uuid,p_driver_profile_id uuid,p_period_kind text,p_period_start date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE m jsonb;
BEGIN
 PERFORM driver_pay.require_agreement_org(p_org_id,'driver_pay.earnings.view');
 m:=driver_pay.aggregate_candidate(p_org_id,p_driver_profile_id,p_period_kind,p_period_start);
 -- Guidance for the reviewer, outside the fingerprinted sources: a day whose
 -- only work is a job collected the day before still earns its own daily pay.
 RETURN m||jsonb_build_object('overnight_only',p_period_kind='day' AND NOT EXISTS(
  SELECT 1 FROM jsonb_array_elements(m->'work_sources') s JOIN driver_pay.work_records w ON w.id=(s->>'work_record_id')::uuid AND w.org_id=p_org_id
  WHERE coalesce(driver_pay.collected_on(p_org_id,w.evidence_manifest),w.work_date)>=p_period_start));
END $$;
