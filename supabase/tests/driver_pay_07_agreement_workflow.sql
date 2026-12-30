-- Synthetic agreement drafts, cancel-before-start, abort rule and read-model tests. Disposable DB only.
\set ON_ERROR_STOP on
BEGIN;
DO $$ BEGIN
 IF shobj_description((SELECT oid FROM pg_database WHERE datname=current_database()),'pg_database') IS DISTINCT FROM 'axentra-local-disposable' THEN RAISE EXCEPTION 'REFUSE_NON_DISPOSABLE_DB'; END IF;
 IF current_setting('plpgsql.check_asserts') <> 'on' THEN RAISE EXCEPTION 'ASSERTIONS_DISABLED'; END IF;
END $$;
-- Batch 05a: the module is off unless switched on; switch on inside this rolled-back transaction.
INSERT INTO public.app_settings(key,value) VALUES('DRIVER_PAY_ENABLED','true'::jsonb) ON CONFLICT(key) DO UPDATE SET value=excluded.value;
CREATE FUNCTION pg_temp.expect_error(p_sql text,p_pattern text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
 BEGIN EXECUTE p_sql; EXCEPTION WHEN OTHERS THEN
 IF SQLERRM !~* p_pattern THEN RAISE EXCEPTION 'expected /%/ got %',p_pattern,SQLERRM; END IF; RETURN; END;
 RAISE EXCEPTION 'unexpected success: %',p_sql;
END $$;
CREATE FUNCTION pg_temp.as_user(p_uid text) RETURNS void LANGUAGE sql AS $$
 SELECT set_config('request.jwt.claim.sub',p_uid,true);
 SELECT set_config('request.jwt.claims',json_build_object('sub',p_uid,'role','authenticated')::text,true);
$$;
GRANT EXECUTE ON FUNCTION pg_temp.expect_error(text,text),pg_temp.as_user(text) TO PUBLIC;
INSERT INTO public.organisations(id,name) VALUES('d0100000-0000-0000-0000-000000000a01','Synthetic Pay 01 A'),('d0100000-0000-0000-0000-000000000b01','Synthetic Pay 01 B');
INSERT INTO auth.users(id,email) VALUES
 ('d0100000-0000-0000-0000-0000000000a1','01-admin-a@example.test'),('d0100000-0000-0000-0000-0000000000b1','01-admin-b@example.test'),
 ('d0100000-0000-0000-0000-0000000000f1','01-super@example.test'),('d0100000-0000-0000-0000-0000000000d1','01-driver-a@example.test'),
 ('d0100000-0000-0000-0000-0000000000a9','01-inactive-admin@example.test'),('d0100000-0000-0000-0000-0000000000d9','01-inactive-driver@example.test'),('d0100000-0000-0000-0000-0000000000d2','01-driver-b@example.test');
INSERT INTO public.user_profiles(auth_user_id,org_id,role,account_status,email) VALUES
 ('d0100000-0000-0000-0000-0000000000a1','d0100000-0000-0000-0000-000000000a01','admin','active','01-admin-a@example.test'),
 ('d0100000-0000-0000-0000-0000000000b1','d0100000-0000-0000-0000-000000000b01','admin','active','01-admin-b@example.test'),
 ('d0100000-0000-0000-0000-0000000000f1','d0100000-0000-0000-0000-000000000a01','super_admin','active','01-super@example.test'),
 ('d0100000-0000-0000-0000-0000000000d1','d0100000-0000-0000-0000-000000000a01','driver','active','01-driver-a@example.test'),
 ('d0100000-0000-0000-0000-0000000000a9','d0100000-0000-0000-0000-000000000a01','admin','suspended','01-inactive-admin@example.test'),
 ('d0100000-0000-0000-0000-0000000000d9','d0100000-0000-0000-0000-000000000a01','driver','suspended','01-inactive-driver@example.test'), ('d0100000-0000-0000-0000-0000000000d2','d0100000-0000-0000-0000-000000000a01','driver','active','01-driver-b@example.test')
ON CONFLICT(auth_user_id) DO UPDATE SET org_id=excluded.org_id,role=excluded.role,account_status=excluded.account_status;
INSERT INTO public.driver_profiles(id,user_id,org_id,full_name) VALUES
 ('d0100000-0000-0000-0000-00000000dd01','d0100000-0000-0000-0000-0000000000d1','d0100000-0000-0000-0000-000000000a01','Driver A'),
 ('d0100000-0000-0000-0000-00000000dd09','d0100000-0000-0000-0000-0000000000d9','d0100000-0000-0000-0000-000000000a01','Driver inactive'), ('d0100000-0000-0000-0000-00000000dd02','d0100000-0000-0000-0000-0000000000d2','d0100000-0000-0000-0000-000000000a01','Driver B');
INSERT INTO public.clients(id,org_id,name) VALUES('d0100000-0000-0000-0000-00000000ca01','d0100000-0000-0000-0000-000000000a01','Synthetic client A'),('d0100000-0000-0000-0000-00000000cb01','d0100000-0000-0000-0000-000000000b01','Synthetic client B');
CREATE FUNCTION pg_temp.rules() RETURNS jsonb LANGUAGE sql IMMUTABLE AS $$SELECT '{"schema_version":1,"base_stack":"single","rounding":"half_up_per_component","partial_day":"full_day","hourly_breaks":"approved_net_hours","abort":{"mode":"full_agreed"},"expense_policy":{"allowed_categories":["fuel"],"receipt_required":true},"components":[{"kind":"per_mile","rate":"0.6000","unit":"mile"}]}'::jsonb$$;
CREATE FUNCTION pg_temp.activate(p_rules jsonb DEFAULT pg_temp.rules(),p_request uuid DEFAULT 'd0100000-0000-0000-0000-000000000001',p_effective timestamptz DEFAULT NULL,p_driver uuid DEFAULT 'd0100000-0000-0000-0000-00000000dd01') RETURNS jsonb LANGUAGE sql AS $$
 SELECT public.driver_pay_activate_agreement_version('d0100000-0000-0000-0000-000000000a01',p_driver,p_effective,'Test verified agreement','GBP',2::smallint,'none',0,'weekly',p_rules,'Test activation',p_request)
$$;
GRANT EXECUTE ON FUNCTION pg_temp.rules(),pg_temp.activate(jsonb,uuid,timestamptz,uuid) TO PUBLIC;
INSERT INTO public.jobs(id,org_id,driver_id,current_run_id,vehicle_reg,vehicle_make,vehicle_model,vehicle_colour,pickup_contact_name,pickup_contact_phone,pickup_address_line1,pickup_city,pickup_postcode,delivery_contact_name,delivery_contact_phone,delivery_address_line1,delivery_city,delivery_postcode,route_distance_miles,route_eta_minutes,maps_validated)
SELECT id,'d0100000-0000-0000-0000-000000000a01','d0100000-0000-0000-0000-00000000dd01',run,'TEST','Make','Model','Grey','P','070','1 Road','Leeds','LS1 1AA','D','071','2 Road','York','YO1 1AA',miles,eta,validated
FROM (VALUES ('d0100000-0000-0000-0000-000000001001'::uuid,'d0100000-0000-0000-0000-000000002001'::uuid,100.125,65,true),('d0100000-0000-0000-0000-000000001002'::uuid,'d0100000-0000-0000-0000-000000002002'::uuid,100,65,true),('d0100000-0000-0000-0000-000000001003'::uuid,'d0100000-0000-0000-0000-000000002003'::uuid,100,65,false)) t(id,run,miles,eta,validated);
CREATE FUNCTION pg_temp.plan(p_job uuid DEFAULT 'd0100000-0000-0000-0000-000000001001',p_run uuid DEFAULT 'd0100000-0000-0000-0000-000000002001',p_split jsonb DEFAULT NULL,p_request uuid DEFAULT 'd0100000-0000-0000-0000-000000001111') RETURNS SETOF jsonb LANGUAGE sql AS $$
 SELECT * FROM public.driver_pay_plan_job_segments('d0100000-0000-0000-0000-000000000a01',p_job,p_run,'Test authorised assignment',p_request,p_split)
$$;
CREATE FUNCTION pg_temp.org() RETURNS uuid LANGUAGE sql IMMUTABLE AS $$SELECT 'd0100000-0000-0000-0000-000000000a01'::uuid$$;
CREATE FUNCTION pg_temp.drv() RETURNS uuid LANGUAGE sql IMMUTABLE AS $$SELECT 'd0100000-0000-0000-0000-00000000dd01'::uuid$$;
CREATE FUNCTION pg_temp.version_of(p_no integer) RETURNS uuid LANGUAGE sql AS $$SELECT (v->>'id')::uuid FROM jsonb_array_elements(public.driver_pay_agreement_history(pg_temp.org(),pg_temp.drv())->'versions') v WHERE (v->>'version_no')::int=p_no$$;
GRANT EXECUTE ON FUNCTION pg_temp.org(),pg_temp.drv(),pg_temp.version_of(integer) TO PUBLIC;
SET LOCAL ROLE authenticated;

-- Access: drivers, other organisations and anon are refused on every new RPC.
SELECT pg_temp.as_user('d0100000-0000-0000-0000-0000000000d1');
SELECT pg_temp.expect_error('SELECT public.driver_pay_agreement_history(pg_temp.org(),pg_temp.drv())','DRIVER_PAY_ADMIN_ONLY');
SELECT pg_temp.expect_error('SELECT public.driver_pay_agreement_upcoming_jobs(pg_temp.org(),pg_temp.drv())','DRIVER_PAY_ADMIN_ONLY');
SELECT pg_temp.expect_error($q$SELECT public.driver_pay_save_agreement_draft(pg_temp.org(),pg_temp.drv(),'{}',0)$q$,'DRIVER_PAY_ADMIN_ONLY');
SELECT pg_temp.expect_error('SELECT public.driver_pay_discard_agreement_draft(pg_temp.org(),pg_temp.drv(),1)','DRIVER_PAY_ADMIN_ONLY');
SELECT pg_temp.expect_error($q$SELECT public.driver_pay_cancel_agreement_version(pg_temp.org(),gen_random_uuid(),'x',gen_random_uuid())$q$,'DRIVER_PAY_ADMIN_ONLY');
SELECT pg_temp.as_user('d0100000-0000-0000-0000-0000000000b1');
SELECT pg_temp.expect_error('SELECT public.driver_pay_agreement_history(pg_temp.org(),pg_temp.drv())','DRIVER_PAY_ORGANISATION_NOT_FOUND');
SELECT pg_temp.expect_error($q$SELECT public.driver_pay_save_agreement_draft(pg_temp.org(),pg_temp.drv(),'{}',0)$q$,'DRIVER_PAY_ORGANISATION_NOT_FOUND');
SELECT pg_temp.expect_error($q$SELECT public.driver_pay_save_agreement_draft('d0100000-0000-0000-0000-000000000b01',pg_temp.drv(),'{}',0)$q$,'DRIVER_PAY_DRIVER_NOT_FOUND');
SELECT pg_temp.expect_error('SELECT * FROM driver_pay.agreement_drafts','permission denied');
SELECT pg_temp.expect_error('SELECT * FROM driver_pay.cancelled_agreement_versions','permission denied');
RESET ROLE;
DO $$ DECLARE p record; BEGIN
 FOR p IN SELECT x.oid,x.proname FROM pg_proc x WHERE x.pronamespace='public'::regnamespace AND x.proname IN ('driver_pay_agreement_history','driver_pay_agreement_upcoming_jobs','driver_pay_save_agreement_draft','driver_pay_discard_agreement_draft','driver_pay_cancel_agreement_version','driver_pay_activate_agreement_version') LOOP
  ASSERT NOT has_function_privilege('anon',p.oid,'execute'),'anon '||p.proname; ASSERT has_function_privilege('authenticated',p.oid,'execute'),'authenticated '||p.proname;
 END LOOP;
END $$;
SET LOCAL ROLE authenticated;
SELECT pg_temp.as_user('d0100000-0000-0000-0000-0000000000a1');

-- Drafts: create, resume elsewhere, refuse stale writes, discard.
DO $$ DECLARE d jsonb; h jsonb; BEGIN
 d:=public.driver_pay_save_agreement_draft(pg_temp.org(),pg_temp.drv(),'{"step":1}',0); ASSERT d->>'revision'='1';
 PERFORM pg_temp.expect_error($q$SELECT public.driver_pay_save_agreement_draft(pg_temp.org(),pg_temp.drv(),'{"step":9}',0)$q$,'DRIVER_PAY_DRAFT_CHANGED');
 PERFORM pg_temp.as_user('d0100000-0000-0000-0000-0000000000f1');
 h:=public.driver_pay_agreement_history(pg_temp.org(),pg_temp.drv()); ASSERT h#>>'{draft,payload,step}'='1','another staff member resumes it'; ASSERT h->'versions'='[]','a draft is never a version';
 d:=public.driver_pay_save_agreement_draft(pg_temp.org(),pg_temp.drv(),'{"step":2}',1); ASSERT d->>'revision'='2';
 PERFORM pg_temp.as_user('d0100000-0000-0000-0000-0000000000a1');
 PERFORM pg_temp.expect_error($q$SELECT public.driver_pay_save_agreement_draft(pg_temp.org(),pg_temp.drv(),'{"step":9}',1)$q$,'DRIVER_PAY_DRAFT_CHANGED');
 PERFORM pg_temp.expect_error($q$SELECT public.driver_pay_discard_agreement_draft(pg_temp.org(),pg_temp.drv(),1)$q$,'DRIVER_PAY_DRAFT_CHANGED');
 PERFORM pg_temp.expect_error($q$SELECT public.driver_pay_save_agreement_draft(pg_temp.org(),pg_temp.drv(),'[]',2)$q$,'DRIVER_PAY_INVALID_DRAFT');
 PERFORM pg_temp.expect_error($q$SELECT public.driver_pay_save_agreement_draft(pg_temp.org(),pg_temp.drv(),(SELECT jsonb_object_agg(g::text,md5(g::text)) FROM generate_series(1,4000) g),2)$q$,'DRIVER_PAY_INVALID_DRAFT');
 PERFORM public.driver_pay_discard_agreement_draft(pg_temp.org(),pg_temp.drv(),2);
 PERFORM public.driver_pay_discard_agreement_draft(pg_temp.org(),pg_temp.drv(),2);
 ASSERT public.driver_pay_agreement_history(pg_temp.org(),pg_temp.drv())->'draft'='null';
END $$;

-- Abort rule: aggregate pay needs a fixed aborted-job fee.
SELECT pg_temp.expect_error(format('SELECT pg_temp.activate(jsonb_set(pg_temp.rules(),%L,%L))','{components}',c),'DRIVER_PAY_FIXED_ABORT_FEE_REQUIRED')
FROM unnest(ARRAY['[{"kind":"per_day","rate":"100","unit":"day"}]','[{"kind":"retainer","rate":"300","unit":"week"}]','[{"kind":"per_mile","rate":"0.5","unit":"mile"},{"kind":"daily_guarantee","rate":"90","unit":"day"}]']) c;

-- Cancel before start.
DO $$ DECLARE v1 jsonb; v2 jsonb; v3 jsonb; c jsonb; h jsonb; starts timestamptz:=now()+interval '3 days'; req uuid:=gen_random_uuid(); BEGIN
 v1:=pg_temp.activate();
 v2:=pg_temp.activate(jsonb_set(pg_temp.rules(),'{components,0,rate}','"0.7000"'),'d0100000-0000-0000-0000-000000000002',starts);
 h:=public.driver_pay_agreement_history(pg_temp.org(),pg_temp.drv());
 ASSERT h#>>'{versions,0,state}'='scheduled' AND h#>>'{versions,1,state}'='active'; ASSERT NOT (h#>'{versions,0}') ? 'request_id';
 PERFORM pg_temp.expect_error(format('SELECT public.driver_pay_cancel_agreement_version(pg_temp.org(),%L,%L,gen_random_uuid())',v1->>'id','wrong'),'DRIVER_PAY_AGREEMENT_ALREADY_STARTED');
 PERFORM pg_temp.expect_error(format('SELECT public.driver_pay_cancel_agreement_version(pg_temp.org(),%L,%L,gen_random_uuid())',v2->>'id','  '),'DRIVER_PAY_REQUEST_AND_REASON_REQUIRED');
 PERFORM pg_temp.expect_error('SELECT public.driver_pay_cancel_agreement_version(pg_temp.org(),gen_random_uuid(),''x'',gen_random_uuid())','DRIVER_PAY_AGREEMENT_NOT_FOUND');
 c:=public.driver_pay_cancel_agreement_version(pg_temp.org(),(v2->>'id')::uuid,' Wrong rate ',req);
 ASSERT c->>'reason'='Wrong rate'; ASSERT c->'snapshot'=v2,'exact copy kept';
 ASSERT public.driver_pay_cancel_agreement_version(pg_temp.org(),(v2->>'id')::uuid,'Wrong rate',req)=c,'exact retry';
 PERFORM pg_temp.expect_error(format('SELECT public.driver_pay_cancel_agreement_version(pg_temp.org(),%L,%L,%L)',v2->>'id','Different',req),'DRIVER_PAY_REQUEST_CONFLICT');
 PERFORM pg_temp.expect_error(format('SELECT pg_temp.activate(jsonb_set(pg_temp.rules(),%L,%L),%L,%L)','{components,0,rate}','"0.7000"','d0100000-0000-0000-0000-000000000002',starts),'DRIVER_PAY_AGREEMENT_CANCELLED');
 -- A corrected replacement may start at the same instant, or earlier.
 v3:=pg_temp.activate(jsonb_set(pg_temp.rules(),'{components,0,rate}','"0.6500"'),'d0100000-0000-0000-0000-000000000003',starts);
 ASSERT v3->>'version_no'='3','cancelled number never reused';
 h:=public.driver_pay_agreement_history(pg_temp.org(),pg_temp.drv());
 ASSERT jsonb_array_length(h->'versions')=2 AND h#>>'{cancelled,0,version_no}'='2' AND h#>>'{cancelled,0,cancel_reason}'='Wrong rate' AND h#>>'{cancelled,0,state}'='cancelled';
END $$;
RESET ROLE;
DO $$ DECLARE v3 uuid; BEGIN
 ASSERT (SELECT rules#>>'{components,0,rate}' FROM driver_pay.agreement_versions WHERE id=driver_pay.resolve_agreement_at(pg_temp.org(),pg_temp.drv(),now()+interval '4 days'))='0.6500','cancelled rate never resolves';
 ASSERT (SELECT count(*) FROM driver_pay.audit_events WHERE entity_type='agreement_version' AND action='cancelled_before_start' AND reason='Wrong rate' AND old_values IS NOT NULL)=1,'one audit row despite the retry';
 SELECT id INTO v3 FROM driver_pay.agreement_versions WHERE version_no=3;
 PERFORM pg_temp.expect_error(format('DELETE FROM driver_pay.agreement_versions WHERE id=%L',v3),'DRIVER_PAY_AGREEMENT_IMMUTABLE');
 PERFORM pg_temp.expect_error('UPDATE driver_pay.agreement_versions SET reason=''x''','DRIVER_PAY_AGREEMENT_IMMUTABLE');
 PERFORM pg_temp.expect_error('DELETE FROM driver_pay.cancelled_agreement_versions','DRIVER_PAY_AGREEMENT_IMMUTABLE');
 PERFORM pg_temp.expect_error('TRUNCATE driver_pay.cancelled_agreement_versions','DRIVER_PAY_AGREEMENT_IMMUTABLE');
END $$;

-- 07b: terms that could never be calculated, and starts that would mix two versions in one period.
SET LOCAL ROLE authenticated;
SELECT pg_temp.as_user('d0100000-0000-0000-0000-0000000000a1');
CREATE FUNCTION pg_temp.pay(p_components text,p_at text,p_cycle text DEFAULT 'weekly',p_currency text DEFAULT 'GBP') RETURNS jsonb LANGUAGE sql AS $$
 SELECT public.driver_pay_activate_agreement_version(pg_temp.org(),'d0100000-0000-0000-0000-00000000dd02',p_at::timestamp AT TIME ZONE 'Europe/London','Locks',p_currency,2::smallint,'none',0,p_cycle,jsonb_set(jsonb_set(pg_temp.rules(),'{components}',p_components::jsonb),'{abort}','{"mode":"fixed","rate":"40"}'),'Locks',gen_random_uuid()) $$;
DO $$ DECLARE
 mile text:='[{"kind":"per_mile","rate":"0.5","unit":"mile"}]'; day text:='[{"kind":"per_day","rate":"90","unit":"day"}]'; week text:='[{"kind":"retainer","rate":"300","unit":"week"}]'; month text:='[{"kind":"retainer","rate":"1200","unit":"month"}]';
 bad text; v jsonb; n int;
BEGIN
 FOREACH bad IN ARRAY ARRAY['[{"kind":"per_day","rate":"90","unit":"day"},{"kind":"minimum_job","rate":"25","unit":"job"}]','[{"kind":"retainer","rate":"300","unit":"week"},{"kind":"urgent","rate":"10","unit":"percent"}]'] LOOP
  PERFORM pg_temp.expect_error(format('SELECT pg_temp.pay(%L,%L)',bad,'2099-01-01 09:00'),'DRIVER_PAY_JOB_PAY_REQUIRED');
 END LOOP;
 v:=pg_temp.pay(mile,'2099-01-01 09:15'); -- a first agreement, and mileage to mileage, may start at any time
 v:=pg_temp.pay(mile,'2099-01-01 10:30');
 PERFORM pg_temp.expect_error(format('SELECT pg_temp.pay(%L,%L)',day,'2099-01-02 09:00'),'DRIVER_PAY_START_BOUNDARY_REQUIRED');
 v:=pg_temp.pay(day,'2099-07-01 00:00'); -- midnight UK time in summer is 23:00 UTC
 PERFORM pg_temp.expect_error(format('SELECT pg_temp.pay(%L,%L)',mile,'2099-07-02 01:00'),'DRIVER_PAY_START_BOUNDARY_REQUIRED');
 PERFORM pg_temp.expect_error(format('SELECT pg_temp.pay(%L,%L)',week,'2099-07-07 00:00'),'DRIVER_PAY_START_BOUNDARY_REQUIRED');
 v:=pg_temp.pay(week,'2099-07-06 00:00'); -- a Monday
 PERFORM pg_temp.expect_error(format('SELECT pg_temp.pay(%L,%L)',month,'2099-08-01 00:00'),'DRIVER_PAY_START_BOUNDARY_REQUIRED');
 v:=pg_temp.pay(mile,'2099-07-13 00:00');
 -- Cancelling the version between the weekly retainer and this one is refused until the later one is gone.
 v:=pg_temp.pay(mile,'2099-07-15 09:00');
 SELECT (x->>'id')::uuid INTO bad FROM jsonb_array_elements(public.driver_pay_agreement_history(pg_temp.org(),'d0100000-0000-0000-0000-00000000dd02')->'versions') x WHERE (x->>'effective_from')::timestamptz = TIMESTAMP '2099-07-13 00:00' AT TIME ZONE 'Europe/London';
 ASSERT bad IS NOT NULL, 'Missing UK midnight agreement version';
 PERFORM pg_temp.expect_error(format('SELECT public.driver_pay_cancel_agreement_version(pg_temp.org(),%L,%L,gen_random_uuid())',bad,'x'),'DRIVER_PAY_CANCEL_LATER_VERSION_FIRST');
 PERFORM public.driver_pay_cancel_agreement_version(pg_temp.org(),(v->>'id')::uuid,'x',gen_random_uuid());
 PERFORM public.driver_pay_cancel_agreement_version(pg_temp.org(),bad::uuid,'x',gen_random_uuid());
 v:=pg_temp.pay(mile,'2099-07-20 00:00');
 PERFORM pg_temp.expect_error(format('SELECT pg_temp.pay(%L,%L,%L)',mile,'2099-08-01 00:00','monthly'),'DRIVER_PAY_START_BOUNDARY_REQUIRED');
 PERFORM pg_temp.expect_error(format('SELECT pg_temp.pay(%L,%L,%L,%L)',mile,'2099-08-04 00:00','weekly','EUR'),'DRIVER_PAY_START_BOUNDARY_REQUIRED');
 v:=pg_temp.pay(mile,'2100-02-01 00:00','monthly'); -- a Monday and the 1st
 SELECT count(*) INTO n FROM jsonb_array_elements(public.driver_pay_agreement_history(pg_temp.org(),'d0100000-0000-0000-0000-00000000dd02')->'versions') x; ASSERT n=6,'versions '||n;
 -- Leave the second driver without an agreement again for the checks below.
 FOR v IN SELECT x FROM jsonb_array_elements(public.driver_pay_agreement_history(pg_temp.org(),'d0100000-0000-0000-0000-00000000dd02')->'versions') x LOOP PERFORM public.driver_pay_cancel_agreement_version(pg_temp.org(),(v->>'id')::uuid,'tidy',gen_random_uuid()); END LOOP;
END $$;
RESET ROLE;

-- Upcoming jobs: planned job is locked to v1; unplanned jobs are open.
UPDATE public.jobs SET status='assigned',job_date=current_date+2 WHERE org_id=pg_temp.org();
SET LOCAL ROLE authenticated;
SELECT pg_temp.as_user('d0100000-0000-0000-0000-0000000000a1');
SELECT * FROM pg_temp.plan();
DO $$ DECLARE r jsonb; BEGIN
 SELECT jsonb_object_agg(x->>'id',x) INTO r FROM public.driver_pay_agreement_upcoming_jobs(pg_temp.org(),pg_temp.drv()) x;
 ASSERT (SELECT count(*) FROM jsonb_object_keys(r))=3; ASSERT r#>>'{d0100000-0000-0000-0000-000000001001,rate_state}'='locked' AND r#>>'{d0100000-0000-0000-0000-000000001001,version_no}'='1';
 ASSERT r#>>'{d0100000-0000-0000-0000-000000001002,rate_state}'='open';
END $$;
SELECT * FROM public.driver_pay_plan_job_segments(pg_temp.org(),'d0100000-0000-0000-0000-000000001002','d0100000-0000-0000-0000-000000002002','Split','d0100000-0000-0000-0000-000000001119','[{"driver_profile_id":"d0100000-0000-0000-0000-00000000dd01","handover_address":"Exchange Road, Tadcaster","planned_road_miles":"60","route_reference":"route-A"},{"driver_profile_id":"d0100000-0000-0000-0000-00000000dd02","planned_road_miles":"40","route_reference":"route-B"}]');
DO $$ BEGIN
 ASSERT (SELECT x->>'rate_state' FROM public.driver_pay_agreement_upcoming_jobs(pg_temp.org(),'d0100000-0000-0000-0000-00000000dd02') x)='missing','second driver has no agreement for their leg';
END $$;
RESET ROLE;
UPDATE public.jobs SET is_hidden=true WHERE id='d0100000-0000-0000-0000-000000001003';
SET LOCAL ROLE authenticated;
DO $$ BEGIN ASSERT (SELECT count(*) FROM public.driver_pay_agreement_upcoming_jobs(pg_temp.org(),pg_temp.drv()))=2,'hidden jobs excluded'; END $$;
RESET ROLE;

-- Rollback keeps cancellation history and restores the original guard; re-apply works.
\ir ../rollback/20261223230000_driver_pay_07b_agreement_rule_locks.down.sql
\ir ../rollback/20261223210000_driver_pay_07_agreement_workflow.down.sql
DO $$ BEGIN
 ASSERT (SELECT count(*) FROM driver_pay.cancelled_agreement_versions WHERE driver_profile_id=pg_temp.drv())=1; ASSERT to_regclass('driver_pay.agreement_drafts') IS NULL; ASSERT to_regprocedure('public.driver_pay_cancel_agreement_version(uuid,uuid,text,uuid)') IS NULL;
 PERFORM pg_temp.expect_error('DELETE FROM driver_pay.agreement_versions','DRIVER_PAY_AGREEMENT_IMMUTABLE');
END $$;
\ir ../migrations/20261223210000_driver_pay_07_agreement_workflow.sql
\ir ../migrations/20261223230000_driver_pay_07b_agreement_rule_locks.sql
SET LOCAL ROLE authenticated;
DO $$ BEGIN ASSERT jsonb_array_length(public.driver_pay_agreement_history(pg_temp.org(),pg_temp.drv())->'cancelled')=1; END $$;
RESET ROLE;
ROLLBACK;
SELECT 'driver_pay_07_agreement_workflow PASS';
