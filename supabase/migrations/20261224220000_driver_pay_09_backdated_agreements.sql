-- Driver Pay 09: agreements that start in the past, and pay for work already done
-- (owner request, 24 Dec 2026).
--
-- Agreements could only start now or later, a job could only be given a rate
-- before work began, and settlements could only count from today. A job finished
-- before its driver's agreement was typed in could therefore never be paid.
--
--  * An agreement may start up to 366 days back. If a version already exists
--    after that date, the new one covers only the time until it begins. Nothing
--    already locked or approved is re-priced: versions and assignments stay immutable.
--  * A finished job takes the agreement in force when the vehicle was collected
--    (or, with no collection, when the job was aborted). That time comes from the
--    evidence, never from the person planning it. No agreement then: refused.
--  * A driver's settlements may count from a date up to 366 days back.
--
-- Unchanged: evidence review and approval for every job, jobs in progress cannot
-- be planned, no automatic payment. Approving is still what makes money payable.
-- Forward-only. Rollback: supabase/rollback/20261224220000_driver_pay_09_backdated_agreements.down.sql

CREATE OR REPLACE FUNCTION public.driver_pay_activate_agreement_version(
 p_org_id uuid,p_driver_profile_id uuid,p_effective_from timestamptz,p_verified_reference text,
 p_currency text,p_currency_exponent smallint,p_vat_mode text,p_vat_rate numeric,p_settlement_cycle text,p_rules jsonb,p_reason text,p_request_id uuid
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE a record; ag driver_pay.agreements%ROWTYPE; v driver_pay.agreement_versions%ROWTYPE; last_version integer; last_effective timestamptz;
BEGIN
 SELECT * INTO a FROM driver_pay.require_agreement_org(p_org_id,'driver_pay.agreements.manage');
 -- Serialise concurrent activation for the same organisation and request ID.
 IF p_request_id IS NULL THEN RAISE EXCEPTION 'DRIVER_PAY_REQUEST_ID_REQUIRED' USING ERRCODE='22023'; END IF;
 PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_org_id::text||':'||p_request_id::text,0));
 SELECT * INTO v FROM driver_pay.agreement_versions x WHERE x.org_id=p_org_id AND x.request_id=p_request_id;
 IF FOUND THEN
   IF ROW(v.driver_profile_id,v.requested_effective_from,v.verified_reference,v.currency,v.currency_exponent,v.vat_mode,v.vat_rate,v.settlement_cycle,v.rules,v.reason)
      IS DISTINCT FROM ROW(p_driver_profile_id,p_effective_from,btrim(p_verified_reference),p_currency,p_currency_exponent,p_vat_mode,p_vat_rate,p_settlement_cycle,p_rules,btrim(p_reason)) THEN
      RAISE EXCEPTION 'DRIVER_PAY_REQUEST_CONFLICT' USING ERRCODE='23505';
   END IF;
   RETURN to_jsonb(v);
 END IF;
 IF EXISTS (SELECT 1 FROM driver_pay.cancelled_agreement_versions x WHERE x.org_id=p_org_id AND x.activation_request_id=p_request_id) THEN
   RAISE EXCEPTION 'DRIVER_PAY_AGREEMENT_CANCELLED' USING ERRCODE='22023';
 END IF;
 IF p_effective_from IS NOT NULL AND (NOT isfinite(p_effective_from) OR p_effective_from<transaction_timestamp()-interval '366 days') THEN RAISE EXCEPTION 'DRIVER_PAY_EFFECTIVE_DATE_TOO_OLD' USING ERRCODE='22023'; END IF;
 IF p_verified_reference IS NULL OR length(btrim(p_verified_reference)) NOT BETWEEN 1 AND 500 OR p_reason IS NULL OR length(btrim(p_reason)) NOT BETWEEN 1 AND 1000 THEN RAISE EXCEPTION 'DRIVER_PAY_VERIFICATION_AND_REASON_REQUIRED' USING ERRCODE='22023'; END IF;
 IF p_currency IS NULL OR p_currency !~ '^[A-Z]{3}$' OR p_currency_exponent IS NULL OR p_currency_exponent NOT BETWEEN 0 AND 4 OR (p_currency='GBP' AND p_currency_exponent<>2) OR p_vat_mode IS NULL OR p_vat_mode NOT IN ('none','exclusive','inclusive') OR p_vat_rate IS NULL OR NOT(p_vat_rate BETWEEN 0 AND 100) OR (p_vat_mode='none' AND p_vat_rate<>0) OR p_settlement_cycle IS NULL OR p_settlement_cycle NOT IN ('weekly','monthly') THEN RAISE EXCEPTION 'DRIVER_PAY_INVALID_AGREEMENT_TERMS' USING ERRCODE='22023'; END IF;
 -- Lock the stable payee to prevent concurrent version creation and org drift.
 PERFORM 1 FROM public.driver_profiles dp JOIN public.user_profiles up ON up.auth_user_id=dp.user_id WHERE dp.id=p_driver_profile_id AND dp.org_id=p_org_id AND dp.is_active AND dp.archived_at IS NULL AND up.account_status='active' AND up.org_id=p_org_id FOR UPDATE OF dp;
 IF NOT FOUND THEN RAISE EXCEPTION 'DRIVER_PAY_DRIVER_NOT_FOUND_OR_INACTIVE' USING ERRCODE='42501'; END IF;
 PERFORM driver_pay.validate_agreement_rules(p_org_id,p_rules);
 PERFORM driver_pay.require_abort_policy(p_rules);
 INSERT INTO driver_pay.agreements(org_id,driver_profile_id,created_by) VALUES(p_org_id,p_driver_profile_id,a.user_id) ON CONFLICT(org_id,driver_profile_id) DO NOTHING;
 SELECT * INTO ag FROM driver_pay.agreements x WHERE x.org_id=p_org_id AND x.driver_profile_id=p_driver_profile_id FOR UPDATE;
 SELECT x.effective_from INTO last_effective FROM driver_pay.agreement_versions x WHERE x.agreement_id=ag.id ORDER BY x.effective_from DESC LIMIT 1;
 -- A start now or later must follow every version. A past start may fall before
 -- one: it then covers only the time until that version begins.
 IF last_effective IS NOT NULL AND coalesce(p_effective_from,transaction_timestamp())<=last_effective
  AND (p_effective_from IS NULL OR p_effective_from>=transaction_timestamp() OR EXISTS(SELECT 1 FROM driver_pay.agreement_versions x WHERE x.agreement_id=ag.id AND x.effective_from=p_effective_from)) THEN RAISE EXCEPTION 'DRIVER_PAY_EFFECTIVE_DATE_NOT_INCREASING' USING ERRCODE='22023'; END IF;
 SELECT max(n) INTO last_version FROM (SELECT x.version_no n FROM driver_pay.agreement_versions x WHERE x.agreement_id=ag.id UNION ALL SELECT x.version_no FROM driver_pay.cancelled_agreement_versions x WHERE x.agreement_id=ag.id) used;
 INSERT INTO driver_pay.agreement_versions(agreement_id,org_id,driver_profile_id,version_no,effective_from,requested_effective_from,verified_reference,currency,currency_exponent,vat_mode,vat_rate,settlement_cycle,rules,reason,request_id,activated_by)
 VALUES(ag.id,p_org_id,p_driver_profile_id,coalesce(last_version,0)+1,coalesce(p_effective_from,transaction_timestamp()),p_effective_from,btrim(p_verified_reference),p_currency,p_currency_exponent,p_vat_mode,p_vat_rate,p_settlement_cycle,p_rules,btrim(p_reason),p_request_id,a.user_id) RETURNING * INTO v;
 INSERT INTO driver_pay.audit_events(actor_user_id,actor_role,org_id,entity_type,entity_id,action,reason,new_values) VALUES(a.user_id,a.role,p_org_id,'agreement_version',v.id,'activated',v.reason,to_jsonb(v));
 RETURN to_jsonb(v);
END $$;

CREATE OR REPLACE FUNCTION driver_pay.check_agreement_version() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE earlier driver_pay.agreement_versions%ROWTYPE; later driver_pay.agreement_versions%ROWTYPE;
BEGIN
 IF TG_OP='INSERT' THEN
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(NEW.rules->'components') c WHERE c->>'kind'='minimum_job' OR c->>'unit'='percent')
   AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(NEW.rules->'components') c WHERE c->>'kind' IN ('per_mile','per_job','hourly')) THEN
   RAISE EXCEPTION 'DRIVER_PAY_JOB_PAY_REQUIRED' USING ERRCODE='22023';
  END IF;
  SELECT * INTO earlier FROM driver_pay.agreement_versions x WHERE x.agreement_id=NEW.agreement_id AND x.effective_from<NEW.effective_from ORDER BY x.effective_from DESC LIMIT 1;
  IF FOUND AND NOT driver_pay.start_fits_periods(earlier,NEW) THEN RAISE EXCEPTION 'DRIVER_PAY_START_BOUNDARY_REQUIRED' USING ERRCODE='22023'; END IF;
  -- A backdated version also meets the one that follows it.
  SELECT * INTO later FROM driver_pay.agreement_versions x WHERE x.agreement_id=NEW.agreement_id AND x.effective_from>NEW.effective_from ORDER BY x.effective_from LIMIT 1;
  IF FOUND AND NOT driver_pay.start_fits_periods(NEW,later) THEN RAISE EXCEPTION 'DRIVER_PAY_BACKDATE_TERMS_MISMATCH' USING ERRCODE='22023'; END IF;
  RETURN NEW;
 END IF;
 -- Removing a scheduled version makes its neighbours adjacent.
 SELECT * INTO earlier FROM driver_pay.agreement_versions x WHERE x.agreement_id=OLD.agreement_id AND x.effective_from<OLD.effective_from ORDER BY x.effective_from DESC LIMIT 1;
 IF FOUND THEN
  SELECT * INTO later FROM driver_pay.agreement_versions x WHERE x.agreement_id=OLD.agreement_id AND x.effective_from>OLD.effective_from ORDER BY x.effective_from LIMIT 1;
  IF FOUND AND NOT driver_pay.start_fits_periods(earlier,later) THEN RAISE EXCEPTION 'DRIVER_PAY_CANCEL_LATER_VERSION_FIRST' USING ERRCODE='22023'; END IF;
 END IF;
 RETURN OLD;
END $$;

-- When work on a finished job began, from its own run's evidence.
CREATE OR REPLACE FUNCTION driver_pay.past_work_start(p_job public.jobs) RETURNS timestamptz
LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT coalesce(
  (SELECT min(i.inspected_at) FROM public.inspections i WHERE i.job_id=p_job.id AND i.org_id=p_job.org_id AND i.run_id=p_job.current_run_id AND i.archived_at IS NULL AND i.type='pickup'),
  CASE WHEN p_job.status='aborted' THEN (SELECT max(b.confirmed_at) FROM public.job_aborts b WHERE b.job_id=p_job.id AND b.org_id=p_job.org_id AND b.run_id=p_job.current_run_id AND b.reopened_at IS NULL) END)
$$;

-- The agreement a finished job takes, or why it cannot take one yet.
CREATE OR REPLACE FUNCTION driver_pay.past_rate(p_job public.jobs) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path='' AS $$
DECLARE started timestamptz:=driver_pay.past_work_start(p_job); c driver_pay.assignment_captures%ROWTYPE; v driver_pay.agreement_versions%ROWTYPE; locked timestamptz; issue text;
BEGIN
 IF p_job.driver_id IS NULL THEN RETURN jsonb_build_object('issue','DRIVER_PAY_JOB_UNASSIGNED'); END IF;
 IF started IS NULL OR NOT isfinite(started) OR started>now() THEN RETURN jsonb_build_object('issue','DRIVER_PAY_COLLECTION_TIME_REQUIRED'); END IF;
 -- A rate captured when the job was assigned still wins.
 SELECT x.* INTO c FROM driver_pay.assignment_captures x WHERE x.org_id=p_job.org_id AND x.job_id=p_job.id AND x.run_id=p_job.current_run_id ORDER BY x.capture_no DESC LIMIT 1;
 IF FOUND AND NOT c.invalidated AND c.driver_profile_id=p_job.driver_id AND c.agreement_version_id IS NOT NULL AND c.captured_at<=started THEN
  SELECT * INTO v FROM driver_pay.agreement_versions x WHERE x.id=c.agreement_version_id; locked:=c.captured_at;
 ELSE
  SELECT * INTO v FROM driver_pay.agreement_versions x WHERE x.id=driver_pay.resolve_agreement_at(p_job.org_id,p_job.driver_id,started);
  -- Evidence and expenses are only accepted from this moment on: the start of
  -- the collection day, or the agreement's own start if that is later.
  locked:=greatest(v.effective_from,(started AT TIME ZONE 'Europe/London')::date::timestamp AT TIME ZONE 'Europe/London');
 END IF;
 IF v.id IS NULL THEN issue:='DRIVER_PAY_NO_AGREEMENT_AT_COLLECTION';
 -- A plan is permanent, so unknown miles must be fixed before it, not after.
 ELSIF NOT (coalesce(p_job.maps_validated,false) AND p_job.route_distance_miles IS NOT NULL AND p_job.route_eta_minutes IS NOT NULL)
  AND NOT (p_job.status='aborted' AND v.rules->'abort'->>'mode'='fixed')
  AND EXISTS(SELECT 1 FROM jsonb_array_elements(v.rules->'components') x WHERE x->>'kind'='per_mile') THEN issue:='DRIVER_PAY_ROUTE_MILES_REQUIRED'; END IF;
 RETURN jsonb_build_object('started_at',started,'version_id',v.id,'version_no',v.version_no,'locked_at',locked,'issue',issue);
END $$;

CREATE OR REPLACE FUNCTION driver_pay.add_past_assignment(p_segment driver_pay.job_segments,p_job public.jobs,p_actor uuid,p_role text,p_reason text,p_request_id uuid)
RETURNS driver_pay.segment_assignments LANGUAGE plpgsql SET search_path='' AS $$
DECLARE rate jsonb; next_row driver_pay.segment_assignments%ROWTYPE;
BEGIN
 PERFORM 1 FROM public.driver_profiles d JOIN public.user_profiles u ON u.auth_user_id=d.user_id WHERE d.id=p_job.driver_id AND d.org_id=p_job.org_id AND d.is_active AND d.archived_at IS NULL AND u.org_id=p_job.org_id AND u.account_status='active' FOR SHARE OF d;
 IF NOT FOUND THEN RAISE EXCEPTION 'DRIVER_PAY_DRIVER_NOT_FOUND_OR_INACTIVE' USING ERRCODE='42501'; END IF;
 rate:=driver_pay.past_rate(p_job);
 IF rate->>'issue' IS NOT NULL THEN RAISE EXCEPTION '%',rate->>'issue' USING ERRCODE='22023'; END IF;
 INSERT INTO driver_pay.segment_assignments(segment_id,org_id,driver_profile_id,agreement_version_id,assignment_no,locked_at,assigned_by,reason,request_id)
 VALUES(p_segment.id,p_job.org_id,p_job.driver_id,(rate->>'version_id')::uuid,1,(rate->>'locked_at')::timestamptz,p_actor,p_reason,p_request_id) RETURNING * INTO next_row;
 INSERT INTO driver_pay.audit_events(actor_user_id,actor_role,org_id,entity_type,entity_id,action,reason,new_values)
 VALUES(p_actor,p_role,p_job.org_id,'segment_assignment',next_row.id,'rate_locked_after_work',p_reason,to_jsonb(next_row)||jsonb_build_object('work_started_at',rate->'started_at'));
 RETURN next_row;
END $$;

-- As Batch 01, plus the finished-work path above.
CREATE OR REPLACE FUNCTION public.driver_pay_plan_job_segments(p_org_id uuid,p_job_id uuid,p_expected_run_id uuid,p_reason text,p_request_id uuid,p_split jsonb DEFAULT NULL)
RETURNS SETOF jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE a record; j public.jobs%ROWTYPE; s driver_pay.job_segments%ROWTYPE; next_row driver_pay.segment_assignments%ROWTYPE; n integer; i integer; row_spec jsonb; from_addr text; to_addr text; final_addr text; driver uuid; miles numeric; source text; route_ref text; past boolean;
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
 past:=j.status IN ('delivery_complete','pod_ready','completed','aborted');
 IF NOT past THEN PERFORM driver_pay.require_prework(j.id,j.current_run_id);
 ELSIF p_split IS NOT NULL THEN RAISE EXCEPTION 'DRIVER_PAY_PAST_SPLIT_NOT_SUPPORTED' USING ERRCODE='22023'; END IF;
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
 IF past THEN next_row:=driver_pay.add_past_assignment(s,j,a.user_id,a.role,btrim(p_reason),p_request_id);
 ELSE next_row:=driver_pay.add_segment_assignment(s.id,p_org_id,driver,a.user_id,a.role,btrim(p_reason),p_request_id); END IF;
 RETURN NEXT to_jsonb(s); from_addr:=to_addr;
 END LOOP;
 INSERT INTO driver_pay.audit_events(actor_user_id,actor_role,org_id,entity_type,entity_id,action,reason,new_values) VALUES(a.user_id,a.role,p_org_id,'segment_plan',j.id,'created',btrim(p_reason),jsonb_build_object('run_id',p_expected_run_id,'request_id',p_request_id,'split',p_split,'reason',btrim(p_reason)));
END $$;

-- Finished jobs with no pay plan, and the agreement each would take. Read only.
CREATE OR REPLACE FUNCTION public.driver_pay_completed_jobs(p_org_id uuid,p_driver_profile_id uuid) RETURNS SETOF jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
BEGIN
 PERFORM driver_pay.require_agreement_org(p_org_id,'driver_pay.agreements.view');
 PERFORM driver_pay.require_agreement_org(p_org_id,'driver_pay.segments.view');
 IF p_driver_profile_id IS NULL THEN RAISE EXCEPTION 'DRIVER_PAY_DRIVER_REQUIRED' USING ERRCODE='22023'; END IF;
 RETURN QUERY
 SELECT jsonb_build_object('id',j.id,'run_id',j.current_run_id,'reference',coalesce(nullif(j.external_job_number,''),j.vehicle_reg),'vehicle_reg',j.vehicle_reg,'status',j.status,
  'pickup_city',j.pickup_city,'delivery_city',j.delivery_city,'started_at',r.x->'started_at','version_no',r.x->'version_no','issue',r.x->'issue')
 FROM public.jobs j CROSS JOIN LATERAL (SELECT driver_pay.past_rate(j) x) r
 WHERE j.org_id=p_org_id AND j.driver_id=p_driver_profile_id AND NOT j.is_hidden AND NOT j.is_test AND j.current_run_id IS NOT NULL
  AND j.status IN ('delivery_complete','pod_ready','completed','aborted')
  AND NOT EXISTS(SELECT 1 FROM driver_pay.job_segments z WHERE z.job_id=j.id AND z.run_id=j.current_run_id)
  AND coalesce((r.x->>'started_at')::timestamptz,j.completed_at,j.created_at)>=now()-interval '366 days'
 ORDER BY r.x->>'started_at' DESC NULLS LAST,j.id LIMIT 200;
END $$;

-- Plans several finished jobs. Each stands alone: one refusal does not undo the rest.
CREATE OR REPLACE FUNCTION public.driver_pay_plan_completed_jobs(p_org_id uuid,p_driver_profile_id uuid,p_job_ids uuid[],p_reason text,p_request_id uuid) RETURNS SETOF jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE one uuid; j public.jobs%ROWTYPE; why text;
BEGIN
 PERFORM driver_pay.require_agreement_org(p_org_id,'driver_pay.segments.manage');
 IF p_request_id IS NULL OR p_reason IS NULL OR length(btrim(p_reason)) NOT BETWEEN 1 AND 1000 THEN RAISE EXCEPTION 'DRIVER_PAY_REQUEST_AND_REASON_REQUIRED' USING ERRCODE='22023'; END IF;
 IF p_job_ids IS NULL OR cardinality(p_job_ids) NOT BETWEEN 1 AND 200 THEN RAISE EXCEPTION 'DRIVER_PAY_JOBS_REQUIRED' USING ERRCODE='22023'; END IF;
 FOR one IN SELECT DISTINCT x FROM unnest(p_job_ids) x ORDER BY x LOOP
  why:=NULL;
  BEGIN
   SELECT * INTO j FROM public.jobs x WHERE x.id=one AND x.org_id=p_org_id AND x.driver_id=p_driver_profile_id AND NOT x.is_hidden AND NOT x.is_test AND x.status IN ('delivery_complete','pod_ready','completed','aborted');
   IF NOT FOUND THEN RAISE EXCEPTION 'DRIVER_PAY_JOB_NOT_FOUND' USING ERRCODE='42501'; END IF;
   PERFORM public.driver_pay_plan_job_segments(p_org_id,one,j.current_run_id,p_reason,p_request_id,NULL);
  EXCEPTION WHEN SQLSTATE '22023' OR SQLSTATE '42501' OR SQLSTATE '23505' THEN
   IF SQLERRM NOT LIKE 'DRIVER_PAY_%' THEN RAISE; END IF;
   why:=SQLERRM;
  END;
  RETURN NEXT jsonb_build_object('job_id',one,'issue',why);
 END LOOP;
END $$;

CREATE OR REPLACE FUNCTION public.driver_pay_set_pilot_cutoff(p_org_id uuid,p_driver_profile_id uuid,p_starts_on date,p_verified_reference text,p_reason text,p_request_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE a record; c driver_pay.settlement_cutoffs%ROWTYPE;
BEGIN
 SELECT * INTO a FROM driver_pay.require_agreement_org(p_org_id,'driver_pay.settlements.cutoff');
 IF a.role<>'super_admin' THEN RAISE EXCEPTION 'DRIVER_PAY_SUPER_ADMIN_ONLY' USING ERRCODE='42501'; END IF;
 IF p_request_id IS NULL OR p_verified_reference IS NULL OR length(btrim(p_verified_reference)) NOT BETWEEN 1 AND 500 OR p_reason IS NULL OR length(btrim(p_reason)) NOT BETWEEN 1 AND 1000 OR p_starts_on IS NULL OR NOT isfinite(p_starts_on) THEN RAISE EXCEPTION 'DRIVER_PAY_INVALID_CUTOFF' USING ERRCODE='22023'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.driver_profiles x WHERE x.id=p_driver_profile_id AND x.org_id=p_org_id) THEN RAISE EXCEPTION 'DRIVER_PAY_DRIVER_NOT_FOUND' USING ERRCODE='42501'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(p_org_id::text||':driver:'||p_driver_profile_id::text,0));
 SELECT * INTO c FROM driver_pay.settlement_cutoffs x WHERE x.org_id=p_org_id AND x.request_id=p_request_id;
 IF FOUND THEN
  IF ROW(c.driver_profile_id,c.starts_on,c.verified_reference,c.reason) IS DISTINCT FROM ROW(p_driver_profile_id,p_starts_on,btrim(p_verified_reference),btrim(p_reason)) THEN RAISE EXCEPTION 'DRIVER_PAY_REQUEST_CONFLICT' USING ERRCODE='23505'; END IF;
  RETURN to_jsonb(c);
 END IF;
 IF p_starts_on<(now() AT TIME ZONE 'Europe/London')::date-366 THEN RAISE EXCEPTION 'DRIVER_PAY_CUTOFF_TOO_OLD' USING ERRCODE='22023'; END IF;
 INSERT INTO driver_pay.settlement_cutoffs(org_id,driver_profile_id,starts_on,verified_reference,reason,created_by,request_id)
 VALUES(p_org_id,p_driver_profile_id,p_starts_on,btrim(p_verified_reference),btrim(p_reason),a.user_id,p_request_id) RETURNING * INTO c;
 INSERT INTO driver_pay.audit_events(actor_user_id,actor_role,org_id,entity_type,entity_id,action,reason,new_values) VALUES(a.user_id,a.role,p_org_id,'settlement_cutoff',p_driver_profile_id,'configured',c.reason,to_jsonb(c));
 RETURN to_jsonb(c);
END $$;

REVOKE ALL ON FUNCTION driver_pay.check_agreement_version(),driver_pay.past_work_start(public.jobs),driver_pay.past_rate(public.jobs),driver_pay.add_past_assignment(driver_pay.job_segments,public.jobs,uuid,text,text,uuid) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.driver_pay_activate_agreement_version(uuid,uuid,timestamptz,text,text,smallint,text,numeric,text,jsonb,text,uuid),public.driver_pay_plan_job_segments(uuid,uuid,uuid,text,uuid,jsonb),public.driver_pay_set_pilot_cutoff(uuid,uuid,date,text,text,uuid),public.driver_pay_completed_jobs(uuid,uuid),public.driver_pay_plan_completed_jobs(uuid,uuid,uuid[],text,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.driver_pay_activate_agreement_version(uuid,uuid,timestamptz,text,text,smallint,text,numeric,text,jsonb,text,uuid),public.driver_pay_plan_job_segments(uuid,uuid,uuid,text,uuid,jsonb),public.driver_pay_set_pilot_cutoff(uuid,uuid,date,text,text,uuid),public.driver_pay_completed_jobs(uuid,uuid),public.driver_pay_plan_completed_jobs(uuid,uuid,uuid[],text,uuid) TO authenticated;
