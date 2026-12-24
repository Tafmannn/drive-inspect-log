-- Rollback of 20261224220000_driver_pay_09_backdated_agreements.sql.
-- Agreements, plans and cutoffs made under it are immutable and stay valid; only
-- the ability to create more of them is withdrawn.
DROP FUNCTION IF EXISTS public.driver_pay_plan_completed_jobs(uuid,uuid,uuid[],text,uuid);
DROP FUNCTION IF EXISTS public.driver_pay_completed_jobs(uuid,uuid);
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
 IF p_effective_from IS NOT NULL AND (NOT isfinite(p_effective_from) OR p_effective_from<transaction_timestamp()) THEN RAISE EXCEPTION 'DRIVER_PAY_EFFECTIVE_DATE_IN_PAST' USING ERRCODE='22023'; END IF;
 IF p_verified_reference IS NULL OR length(btrim(p_verified_reference)) NOT BETWEEN 1 AND 500 OR p_reason IS NULL OR length(btrim(p_reason)) NOT BETWEEN 1 AND 1000 THEN RAISE EXCEPTION 'DRIVER_PAY_VERIFICATION_AND_REASON_REQUIRED' USING ERRCODE='22023'; END IF;
 IF p_currency IS NULL OR p_currency !~ '^[A-Z]{3}$' OR p_currency_exponent IS NULL OR p_currency_exponent NOT BETWEEN 0 AND 4 OR (p_currency='GBP' AND p_currency_exponent<>2) OR p_vat_mode IS NULL OR p_vat_mode NOT IN ('none','exclusive','inclusive') OR p_vat_rate IS NULL OR NOT(p_vat_rate BETWEEN 0 AND 100) OR (p_vat_mode='none' AND p_vat_rate<>0) OR p_settlement_cycle IS NULL OR p_settlement_cycle NOT IN ('weekly','monthly') THEN RAISE EXCEPTION 'DRIVER_PAY_INVALID_AGREEMENT_TERMS' USING ERRCODE='22023'; END IF;
 -- Lock the stable payee to prevent concurrent version creation and org drift.
 PERFORM 1 FROM public.driver_profiles dp JOIN public.user_profiles up ON up.auth_user_id=dp.user_id WHERE dp.id=p_driver_profile_id AND dp.org_id=p_org_id AND dp.is_active AND dp.archived_at IS NULL AND up.account_status='active' AND up.org_id=p_org_id FOR UPDATE OF dp;
 IF NOT FOUND THEN RAISE EXCEPTION 'DRIVER_PAY_DRIVER_NOT_FOUND_OR_INACTIVE' USING ERRCODE='42501'; END IF;
 PERFORM driver_pay.validate_agreement_rules(p_org_id,p_rules);
 PERFORM driver_pay.require_abort_policy(p_rules);
 INSERT INTO driver_pay.agreements(org_id,driver_profile_id,created_by) VALUES(p_org_id,p_driver_profile_id,a.user_id) ON CONFLICT(org_id,driver_profile_id) DO NOTHING;
 SELECT * INTO ag FROM driver_pay.agreements x WHERE x.org_id=p_org_id AND x.driver_profile_id=p_driver_profile_id FOR UPDATE;
 SELECT x.effective_from INTO last_effective FROM driver_pay.agreement_versions x WHERE x.agreement_id=ag.id ORDER BY x.version_no DESC LIMIT 1;
 IF last_effective IS NOT NULL AND coalesce(p_effective_from,transaction_timestamp())<=last_effective THEN RAISE EXCEPTION 'DRIVER_PAY_EFFECTIVE_DATE_NOT_INCREASING' USING ERRCODE='22023'; END IF;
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
 IF p_starts_on<(now() AT TIME ZONE 'Europe/London')::date THEN RAISE EXCEPTION 'DRIVER_PAY_NO_HISTORICAL_CUTOFF' USING ERRCODE='22023'; END IF;
 INSERT INTO driver_pay.settlement_cutoffs(org_id,driver_profile_id,starts_on,verified_reference,reason,created_by,request_id)
 VALUES(p_org_id,p_driver_profile_id,p_starts_on,btrim(p_verified_reference),btrim(p_reason),a.user_id,p_request_id) RETURNING * INTO c;
 INSERT INTO driver_pay.audit_events(actor_user_id,actor_role,org_id,entity_type,entity_id,action,reason,new_values) VALUES(a.user_id,a.role,p_org_id,'settlement_cutoff',p_driver_profile_id,'configured',c.reason,to_jsonb(c));
 RETURN to_jsonb(c);
END $$;
DROP FUNCTION IF EXISTS driver_pay.add_past_assignment(driver_pay.job_segments,public.jobs,uuid,text,text,uuid);
DROP FUNCTION IF EXISTS driver_pay.past_rate(public.jobs);
DROP FUNCTION IF EXISTS driver_pay.past_work_start(public.jobs);
