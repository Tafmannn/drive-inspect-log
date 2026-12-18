-- Batch 01 / part 1b: explicit, run-scoped segment planning and rate locking.
-- No automated backfill, job status transitions, earnings, or pilot activation.
INSERT INTO public.permissions_catalog (key,label,category,description,is_sensitive,created_at) VALUES
 ('driver_pay.segments.view','View pay segments','driver_pay','View private job/driver assignment and locked rate references',true,now()),
 ('driver_pay.segments.manage','Manage pay segments','driver_pay','Plan a run and bind driver agreement versions before work',true,now()) ON CONFLICT (key) DO NOTHING;
INSERT INTO public.role_permission_templates (role,permission_key,is_allowed,created_at)
SELECT roles.role,p.permission_key,roles.is_allowed,now() FROM (VALUES ('admin',true),('super_admin',true),('driver',false)) roles(role,is_allowed)
CROSS JOIN (VALUES ('driver_pay.segments.view'),('driver_pay.segments.manage')) p(permission_key) ON CONFLICT DO NOTHING;

CREATE TABLE IF NOT EXISTS driver_pay.job_segments (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 org_id uuid NOT NULL REFERENCES public.organisations(id) ON DELETE RESTRICT,
 job_id uuid NOT NULL REFERENCES public.jobs(id) ON DELETE RESTRICT,
 run_id uuid NOT NULL,
 segment_no integer NOT NULL CHECK(segment_no BETWEEN 1 AND 10),
 pickup_address text NOT NULL CHECK(length(btrim(pickup_address)) BETWEEN 1 AND 1000),
 delivery_address text NOT NULL CHECK(length(btrim(delivery_address)) BETWEEN 1 AND 1000),
 client_id uuid REFERENCES public.clients(id) ON DELETE RESTRICT,
 vehicle_type text,
 planned_road_miles numeric(14,4) CHECK(planned_road_miles BETWEEN 0 AND 1000000),
 route_source text NOT NULL CHECK(route_source IN ('job_validated','admin_verified_segment','unavailable')),
 route_reference text,
 created_at timestamptz NOT NULL DEFAULT now(),
 created_by uuid NOT NULL,
 CHECK((route_source='unavailable' AND planned_road_miles IS NULL AND route_reference IS NULL) OR (route_source<>'unavailable' AND planned_road_miles IS NOT NULL AND route_reference IS NOT NULL)),
 UNIQUE(job_id,run_id,segment_no), UNIQUE(id,org_id)
);
CREATE TABLE IF NOT EXISTS driver_pay.segment_assignments (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 segment_id uuid NOT NULL,
 org_id uuid NOT NULL,
 driver_profile_id uuid NOT NULL REFERENCES public.driver_profiles(id) ON DELETE RESTRICT,
 agreement_version_id uuid,
 assignment_no integer NOT NULL CHECK(assignment_no>0),
 locked_at timestamptz NOT NULL DEFAULT now(),
 assigned_by uuid NOT NULL,
 reason text NOT NULL CHECK(length(btrim(reason)) BETWEEN 1 AND 1000),
 request_id uuid NOT NULL,
 FOREIGN KEY(segment_id,org_id) REFERENCES driver_pay.job_segments(id,org_id) ON DELETE RESTRICT,
 FOREIGN KEY(agreement_version_id,org_id,driver_profile_id) REFERENCES driver_pay.agreement_versions(id,org_id,driver_profile_id) ON DELETE RESTRICT,
 UNIQUE(segment_id,assignment_no), UNIQUE(segment_id,request_id)
);
CREATE INDEX IF NOT EXISTS job_segments_org_run_idx ON driver_pay.job_segments(org_id,job_id,run_id);
CREATE INDEX IF NOT EXISTS segment_assignments_driver_idx ON driver_pay.segment_assignments(org_id,driver_profile_id,locked_at);
ALTER TABLE driver_pay.job_segments ENABLE ROW LEVEL SECURITY;
ALTER TABLE driver_pay.segment_assignments ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON driver_pay.job_segments,driver_pay.segment_assignments FROM PUBLIC,anon,authenticated,service_role;
DROP TRIGGER IF EXISTS job_segments_immutable ON driver_pay.job_segments;
CREATE TRIGGER job_segments_immutable BEFORE UPDATE OR DELETE ON driver_pay.job_segments FOR EACH ROW EXECUTE FUNCTION driver_pay.reject_agreement_mutation();
DROP TRIGGER IF EXISTS job_segments_no_truncate ON driver_pay.job_segments;
CREATE TRIGGER job_segments_no_truncate BEFORE TRUNCATE ON driver_pay.job_segments FOR EACH STATEMENT EXECUTE FUNCTION driver_pay.reject_agreement_mutation();
DROP TRIGGER IF EXISTS segment_assignments_immutable ON driver_pay.segment_assignments;
CREATE TRIGGER segment_assignments_immutable BEFORE UPDATE OR DELETE ON driver_pay.segment_assignments FOR EACH ROW EXECUTE FUNCTION driver_pay.reject_agreement_mutation();
DROP TRIGGER IF EXISTS segment_assignments_no_truncate ON driver_pay.segment_assignments;
CREATE TRIGGER segment_assignments_no_truncate BEFORE TRUNCATE ON driver_pay.segment_assignments FOR EACH STATEMENT EXECUTE FUNCTION driver_pay.reject_agreement_mutation();

-- Caller is responsible for row lock on job and prior permission/organisation check.
-- A status reset alone does not permit repricing. Check run-scoped evidence and
-- job activity since the last authoritative reopen, or creation for the first run.
CREATE OR REPLACE FUNCTION driver_pay.require_prework(p_job_id uuid,p_run_id uuid) RETURNS void LANGUAGE plpgsql STABLE SET search_path='' AS $$
DECLARE j public.jobs%ROWTYPE; run_start timestamptz;
BEGIN
 SELECT * INTO j FROM public.jobs WHERE id=p_job_id;
 IF NOT FOUND OR j.current_run_id IS DISTINCT FROM p_run_id OR j.status NOT IN ('new','ready_for_pickup','assigned') THEN RAISE EXCEPTION 'DRIVER_PAY_RUN_NOT_PREWORK' USING ERRCODE='22023'; END IF;
 SELECT coalesce(max(a.created_at),j.created_at) INTO run_start FROM public.job_activity_log a WHERE a.job_id=j.id AND a.action='job_reopened';
 IF EXISTS(SELECT 1 FROM public.inspections i WHERE i.job_id=j.id AND (i.run_id=p_run_id OR (i.run_id IS NULL AND i.archived_at IS NULL)))
 OR EXISTS(SELECT 1 FROM public.photos p WHERE p.job_id=j.id AND (p.run_id=p_run_id OR (p.run_id IS NULL AND p.archived_at IS NULL)))
 OR EXISTS(SELECT 1 FROM public.evidence_items e WHERE e.job_id=j.id AND (e.run_id=p_run_id OR (e.run_id IS NULL AND e.archived_at IS NULL)))
 OR EXISTS(SELECT 1 FROM public.job_aborts b WHERE b.job_id=j.id AND b.run_id=p_run_id)
 OR EXISTS(SELECT 1 FROM public.job_abort_requests r WHERE r.job_id=j.id AND r.run_id=p_run_id)
 OR EXISTS(SELECT 1 FROM public.job_status_overrides o WHERE o.job_id=j.id AND o.created_at>=run_start AND (o.from_status NOT IN ('new','ready_for_pickup','assigned') OR o.to_status NOT IN ('new','ready_for_pickup','assigned')))
 OR EXISTS(SELECT 1 FROM public.job_activity_log a WHERE a.job_id=j.id AND a.created_at>=run_start AND (a.from_status IN ('pickup_in_progress','pickup_complete','in_transit','delivery_in_progress','delivery_complete','pod_ready','completed','aborted') OR a.to_status IN ('pickup_in_progress','pickup_complete','in_transit','delivery_in_progress','delivery_complete','pod_ready','completed','aborted')) AND a.action <> 'job_reopened') THEN
 RAISE EXCEPTION 'DRIVER_PAY_WORK_ALREADY_STARTED' USING ERRCODE='22023'; END IF;
END $$;

CREATE OR REPLACE FUNCTION driver_pay.add_segment_assignment(p_segment_id uuid,p_org_id uuid,p_driver_id uuid,p_actor uuid,p_role text,p_reason text,p_request_id uuid)
RETURNS driver_pay.segment_assignments LANGUAGE plpgsql SET search_path='' AS $$
DECLARE previous driver_pay.segment_assignments%ROWTYPE; next_row driver_pay.segment_assignments%ROWTYPE; locked timestamptz:=transaction_timestamp(); version_id uuid;
BEGIN
 PERFORM 1 FROM public.driver_profiles d JOIN public.user_profiles u ON u.auth_user_id=d.user_id WHERE d.id=p_driver_id AND d.org_id=p_org_id AND d.is_active AND d.archived_at IS NULL AND u.org_id=p_org_id AND u.account_status='active' FOR SHARE OF d;
 IF NOT FOUND THEN RAISE EXCEPTION 'DRIVER_PAY_DRIVER_NOT_FOUND_OR_INACTIVE' USING ERRCODE='42501'; END IF;
 SELECT * INTO previous FROM driver_pay.segment_assignments s WHERE s.segment_id=p_segment_id ORDER BY assignment_no DESC LIMIT 1;
 IF previous.driver_profile_id=p_driver_id AND previous.agreement_version_id IS NOT NULL THEN RAISE EXCEPTION 'DRIVER_PAY_EXISTING_RATE_LOCK' USING ERRCODE='22023'; END IF;
 version_id:=driver_pay.resolve_agreement_at(p_org_id,p_driver_id,locked);
 IF previous.driver_profile_id=p_driver_id AND version_id IS NULL THEN RAISE EXCEPTION 'DRIVER_PAY_MISSING_AGREEMENT' USING ERRCODE='22023'; END IF;
 INSERT INTO driver_pay.segment_assignments(segment_id,org_id,driver_profile_id,agreement_version_id,assignment_no,locked_at,assigned_by,reason,request_id)
 VALUES(p_segment_id,p_org_id,p_driver_id,version_id,coalesce(previous.assignment_no,0)+1,locked,p_actor,p_reason,p_request_id) RETURNING * INTO next_row;
 INSERT INTO driver_pay.audit_events(actor_user_id,actor_role,org_id,entity_type,entity_id,action,reason,old_values,new_values)
 VALUES(p_actor,p_role,p_org_id,'segment_assignment',next_row.id,CASE WHEN previous.id IS NULL THEN 'rate_locked' ELSE 'rebound_prework' END,p_reason,CASE WHEN previous.id IS NULL THEN NULL ELSE to_jsonb(previous) END,to_jsonb(next_row));
 RETURN next_row;
END $$;

-- A single segment is server-derived from the assigned job, not odometer or
-- repositioning mileage. A split plan explicitly supplies ordered handover
-- addresses and per-leg verified road-route references/miles. This RPC does
-- not rewrite jobs.driver_id or issue operational movements. No payable exists.
CREATE OR REPLACE FUNCTION public.driver_pay_plan_job_segments(p_org_id uuid,p_job_id uuid,p_expected_run_id uuid,p_reason text,p_request_id uuid,p_split jsonb DEFAULT NULL)
RETURNS SETOF jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE a record; j public.jobs%ROWTYPE; s driver_pay.job_segments%ROWTYPE; next_row driver_pay.segment_assignments%ROWTYPE; n integer; i integer; row_spec jsonb; from_addr text; to_addr text; final_addr text; driver uuid; miles numeric; source text; route_ref text;
BEGIN
 SELECT * INTO a FROM driver_pay.require_agreement_org(p_org_id,'driver_pay.segments.manage');
 IF p_request_id IS NULL OR p_reason IS NULL OR length(btrim(p_reason)) NOT BETWEEN 1 AND 1000 THEN RAISE EXCEPTION 'DRIVER_PAY_REQUEST_AND_REASON_REQUIRED' USING ERRCODE='22023'; END IF;
 SELECT * INTO j FROM public.jobs WHERE id=p_job_id AND org_id=p_org_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'DRIVER_PAY_JOB_NOT_FOUND' USING ERRCODE='42501'; END IF;
 IF j.current_run_id IS DISTINCT FROM p_expected_run_id THEN RAISE EXCEPTION 'DRIVER_PAY_RUN_NOT_CURRENT' USING ERRCODE='22023'; END IF;
 IF EXISTS(SELECT 1 FROM driver_pay.job_segments z WHERE z.job_id=j.id AND z.run_id=j.current_run_id) THEN
 -- Same request is read-only retry only if the original plan payload matches.
 IF NOT EXISTS(SELECT 1 FROM driver_pay.audit_events e WHERE e.org_id=p_org_id AND e.entity_type='segment_plan' AND e.entity_id=j.id AND e.action='created' AND e.new_values=jsonb_build_object('run_id',p_expected_run_id,'request_id',p_request_id,'split',p_split,'reason',btrim(p_reason))) THEN RAISE EXCEPTION 'DRIVER_PAY_SEGMENTS_ALREADY_PLANNED' USING ERRCODE='23505'; END IF;
 RETURN QUERY SELECT to_jsonb(z) FROM driver_pay.job_segments z WHERE z.job_id=j.id AND z.run_id=j.current_run_id ORDER BY z.segment_no; RETURN;
 END IF;
 PERFORM driver_pay.require_prework(j.id,j.current_run_id);
 IF j.driver_id IS NULL THEN RAISE EXCEPTION 'DRIVER_PAY_JOB_UNASSIGNED' USING ERRCODE='22023'; END IF;
 from_addr:=concat_ws(', ',nullif(btrim(j.pickup_address_line1),''),nullif(btrim(j.pickup_address_line2),''),nullif(btrim(j.pickup_city),''),nullif(btrim(j.pickup_postcode),''));
 final_addr:=concat_ws(', ',nullif(btrim(j.delivery_address_line1),''),nullif(btrim(j.delivery_address_line2),''),nullif(btrim(j.delivery_city),''),nullif(btrim(j.delivery_postcode),''));
 IF length(from_addr)=0 OR length(final_addr)=0 THEN RAISE EXCEPTION 'DRIVER_PAY_MISSING_JOB_ADDRESSES' USING ERRCODE='22023'; END IF;
 IF j.client_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.clients x WHERE x.id=j.client_id AND x.org_id=p_org_id) THEN RAISE EXCEPTION 'DRIVER_PAY_INVALID_CLIENT_SCOPE' USING ERRCODE='22023'; END IF;
 IF p_split IS NULL THEN n:=1; ELSE
 IF jsonb_typeof(p_split) IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'DRIVER_PAY_INVALID_SPLIT' USING ERRCODE='22023'; END IF;
 n:=jsonb_array_length(p_split); IF n NOT BETWEEN 2 AND 10 THEN RAISE EXCEPTION 'DRIVER_PAY_INVALID_SPLIT' USING ERRCODE='22023'; END IF; END IF;
 FOR i IN 1..n LOOP
 IF n=1 THEN
 driver:=j.driver_id; to_addr:=final_addr; miles:=NULL; source:='unavailable'; route_ref:=NULL;
 IF j.maps_validated AND j.route_distance_miles BETWEEN 0 AND 1000000 AND j.route_eta_minutes IS NOT NULL THEN miles:=round(j.route_distance_miles,4); source:='job_validated'; route_ref:='job:'||j.id::text||':run:'||j.current_run_id::text; END IF;
 ELSE
 row_spec:=p_split->(i-1);
 IF jsonb_typeof(row_spec) IS DISTINCT FROM 'object' OR EXISTS(SELECT 1 FROM jsonb_object_keys(row_spec) x WHERE x NOT IN ('driver_profile_id','handover_address','planned_road_miles','route_reference')) OR NOT driver_pay.valid_rate(row_spec->'planned_road_miles') OR jsonb_typeof(row_spec->'route_reference') IS DISTINCT FROM 'string' OR length(btrim(row_spec->>'route_reference')) NOT BETWEEN 1 AND 500 OR jsonb_typeof(row_spec->'driver_profile_id') IS DISTINCT FROM 'string' THEN RAISE EXCEPTION 'DRIVER_PAY_INVALID_SPLIT_LEG' USING ERRCODE='22023'; END IF;
 driver:=(row_spec->>'driver_profile_id')::uuid;
 IF i=1 AND driver IS DISTINCT FROM j.driver_id THEN RAISE EXCEPTION 'DRIVER_PAY_FIRST_SEGMENT_DRIVER_MISMATCH' USING ERRCODE='22023'; END IF;
 IF i=n THEN IF row_spec ? 'handover_address' THEN RAISE EXCEPTION 'DRIVER_PAY_LAST_SEGMENT_MUST_DELIVER' USING ERRCODE='22023'; END IF; to_addr:=final_addr;
 ELSE IF jsonb_typeof(row_spec->'handover_address') IS DISTINCT FROM 'string' OR length(btrim(row_spec->>'handover_address')) NOT BETWEEN 1 AND 1000 THEN RAISE EXCEPTION 'DRIVER_PAY_EXCHANGE_ADDRESS_REQUIRED' USING ERRCODE='22023'; END IF; to_addr:=btrim(row_spec->>'handover_address'); END IF;
 miles:=(row_spec->>'planned_road_miles')::numeric; source:='admin_verified_segment'; route_ref:=btrim(row_spec->>'route_reference');
 END IF;
 IF lower(from_addr)=lower(to_addr) AND miles>0 THEN RAISE EXCEPTION 'DRIVER_PAY_INVALID_SEGMENT_ENDPOINTS' USING ERRCODE='22023'; END IF;
 INSERT INTO driver_pay.job_segments(org_id,job_id,run_id,segment_no,pickup_address,delivery_address,client_id,vehicle_type,planned_road_miles,route_source,route_reference,created_by)
 VALUES(p_org_id,j.id,j.current_run_id,i,from_addr,to_addr,j.client_id,nullif(lower(btrim(j.vehicle_type)),''),miles,source,route_ref,a.user_id) RETURNING * INTO s;
 next_row:=driver_pay.add_segment_assignment(s.id,p_org_id,driver,a.user_id,a.role,btrim(p_reason),p_request_id);
 RETURN NEXT to_jsonb(s); from_addr:=to_addr;
 END LOOP;
 INSERT INTO driver_pay.audit_events(actor_user_id,actor_role,org_id,entity_type,entity_id,action,reason,new_values) VALUES(a.user_id,a.role,p_org_id,'segment_plan',j.id,'created',btrim(p_reason),jsonb_build_object('run_id',p_expected_run_id,'request_id',p_request_id,'split',p_split,'reason',btrim(p_reason)));
END $$;

CREATE OR REPLACE FUNCTION public.driver_pay_rebind_segment(p_org_id uuid,p_segment_id uuid,p_driver_id uuid,p_reason text,p_request_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE a record; s driver_pay.job_segments%ROWTYPE; j public.jobs%ROWTYPE; existing driver_pay.segment_assignments%ROWTYPE; next_row driver_pay.segment_assignments%ROWTYPE;
BEGIN
 SELECT * INTO a FROM driver_pay.require_agreement_org(p_org_id,'driver_pay.segments.manage');
 IF p_request_id IS NULL OR p_reason IS NULL OR length(btrim(p_reason)) NOT BETWEEN 1 AND 1000 THEN RAISE EXCEPTION 'DRIVER_PAY_REQUEST_AND_REASON_REQUIRED' USING ERRCODE='22023'; END IF;
 SELECT * INTO s FROM driver_pay.job_segments x WHERE x.id=p_segment_id AND x.org_id=p_org_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'DRIVER_PAY_SEGMENT_NOT_FOUND' USING ERRCODE='42501'; END IF;
 SELECT * INTO j FROM public.jobs x WHERE x.id=s.job_id AND x.org_id=p_org_id FOR UPDATE;
 IF NOT FOUND OR j.current_run_id IS DISTINCT FROM s.run_id THEN RAISE EXCEPTION 'DRIVER_PAY_RUN_NOT_CURRENT' USING ERRCODE='22023'; END IF;
 SELECT * INTO existing FROM driver_pay.segment_assignments x WHERE x.segment_id=s.id AND x.request_id=p_request_id;
 IF FOUND THEN IF ROW(existing.driver_profile_id,existing.reason) IS DISTINCT FROM ROW(p_driver_id,btrim(p_reason)) THEN RAISE EXCEPTION 'DRIVER_PAY_REQUEST_CONFLICT' USING ERRCODE='23505'; END IF; RETURN to_jsonb(existing); END IF;
 PERFORM driver_pay.require_prework(j.id,j.current_run_id);
 IF s.segment_no=1 AND j.driver_id IS DISTINCT FROM p_driver_id THEN RAISE EXCEPTION 'DRIVER_PAY_FIRST_SEGMENT_DRIVER_MISMATCH' USING ERRCODE='22023'; END IF;
 next_row:=driver_pay.add_segment_assignment(s.id,p_org_id,p_driver_id,a.user_id,a.role,btrim(p_reason),p_request_id);
 RETURN to_jsonb(next_row);
END $$;

CREATE OR REPLACE FUNCTION public.driver_pay_list_job_segments(p_org_id uuid,p_job_id uuid) RETURNS SETOF jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
BEGIN
 PERFORM driver_pay.require_agreement_org(p_org_id,'driver_pay.segments.view');
 RETURN QUERY SELECT to_jsonb(s)||jsonb_build_object('assignment',(SELECT to_jsonb(a) FROM driver_pay.segment_assignments a WHERE a.segment_id=s.id ORDER BY a.assignment_no DESC LIMIT 1)) FROM driver_pay.job_segments s WHERE s.org_id=p_org_id AND s.job_id=p_job_id ORDER BY s.created_at,s.segment_no;
END $$;

REVOKE ALL ON FUNCTION driver_pay.require_prework(uuid,uuid),driver_pay.add_segment_assignment(uuid,uuid,uuid,uuid,text,text,uuid),public.driver_pay_plan_job_segments(uuid,uuid,uuid,text,uuid,jsonb),public.driver_pay_rebind_segment(uuid,uuid,uuid,text,uuid),public.driver_pay_list_job_segments(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.driver_pay_plan_job_segments(uuid,uuid,uuid,text,uuid,jsonb),public.driver_pay_rebind_segment(uuid,uuid,uuid,text,uuid),public.driver_pay_list_job_segments(uuid,uuid) TO authenticated;
