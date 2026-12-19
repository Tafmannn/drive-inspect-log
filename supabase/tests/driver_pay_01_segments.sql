-- Synthetic segment planning, assignment and security tests. Disposable DB only.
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
GRANT EXECUTE ON FUNCTION pg_temp.plan(uuid,uuid,jsonb,uuid) TO PUBLIC;
SET LOCAL ROLE authenticated;
SELECT pg_temp.as_user('d0100000-0000-0000-0000-0000000000d1');
SELECT pg_temp.expect_error('SELECT pg_temp.plan()','DRIVER_PAY_ADMIN_ONLY');
SELECT pg_temp.expect_error('SELECT * FROM driver_pay.segment_assignments','permission denied');
SELECT pg_temp.as_user('d0100000-0000-0000-0000-0000000000b1');
SELECT pg_temp.expect_error('SELECT pg_temp.plan()','DRIVER_PAY_ORGANISATION_NOT_FOUND');
SELECT pg_temp.as_user('d0100000-0000-0000-0000-0000000000a1');
SELECT pg_temp.activate();
SELECT pg_temp.expect_error($q$SELECT pg_temp.plan(p_run=>'d0100000-0000-0000-0000-000000002002')$q$,'DRIVER_PAY_RUN_NOT_CURRENT');
DO $$ DECLARE s jsonb; retry jsonb; BEGIN SELECT * INTO s FROM pg_temp.plan(); SELECT * INTO retry FROM pg_temp.plan(); ASSERT s->>'id'=retry->>'id'; ASSERT s->>'planned_road_miles'='100.1250','route miles retained'; END $$;
SELECT pg_temp.expect_error($q$SELECT pg_temp.plan(p_request=>'d0100000-0000-0000-0000-000000001112')$q$,'DRIVER_PAY_SEGMENTS_ALREADY_PLANNED');
SELECT pg_temp.expect_error($q$SELECT pg_temp.plan('d0100000-0000-0000-0000-000000001002','d0100000-0000-0000-0000-000000002002','[{"driver_profile_id":"d0100000-0000-0000-0000-00000000dd01","planned_road_miles":"60","route_reference":"route-A"},{"driver_profile_id":"d0100000-0000-0000-0000-00000000dd02","planned_road_miles":"40","route_reference":"route-B"}]')$q$,'DRIVER_PAY_EXCHANGE_ADDRESS_REQUIRED');
SELECT * FROM pg_temp.plan('d0100000-0000-0000-0000-000000001002','d0100000-0000-0000-0000-000000002002','[{"driver_profile_id":"d0100000-0000-0000-0000-00000000dd01","handover_address":"Exchange Road, Tadcaster","planned_road_miles":"60","route_reference":"route-A"},{"driver_profile_id":"d0100000-0000-0000-0000-00000000dd02","planned_road_miles":"40","route_reference":"route-B"}]');
SELECT * FROM pg_temp.plan('d0100000-0000-0000-0000-000000001003','d0100000-0000-0000-0000-000000002003');
RESET ROLE;
DO $$ BEGIN
 ASSERT (SELECT count(*) FROM driver_pay.job_segments)=4,'one default, two split, one missing route';
 ASSERT (SELECT sum(planned_road_miles) FROM driver_pay.job_segments WHERE job_id='d0100000-0000-0000-0000-000000001002')=100,'split distances separate';
 ASSERT (SELECT planned_road_miles IS NULL AND route_source='unavailable' FROM driver_pay.job_segments WHERE job_id='d0100000-0000-0000-0000-000000001003'),'unvalidated route never silently paid';
 ASSERT (SELECT count(*) FROM driver_pay.segment_assignments WHERE agreement_version_id IS NULL)=1,'missing verified agreement surfaced';
 ASSERT (SELECT count(*) FROM driver_pay.segment_assignments WHERE agreement_version_id IS NOT NULL)=3,'verified version locked';
END $$;
CREATE FUNCTION pg_temp.segment() RETURNS uuid LANGUAGE sql AS $$ SELECT id FROM driver_pay.job_segments WHERE job_id='d0100000-0000-0000-0000-000000001001' $$;
-- Only use test helper as postgres; expose a known segment id via transaction-local setting.
SELECT set_config('test.segment_id',pg_temp.segment()::text,true);
SET LOCAL ROLE authenticated;
SELECT pg_temp.as_user('d0100000-0000-0000-0000-0000000000a1');
SELECT pg_temp.expect_error($q$SELECT public.driver_pay_rebind_segment('d0100000-0000-0000-0000-000000000a01',current_setting('test.segment_id')::uuid,'d0100000-0000-0000-0000-00000000dd01','try to reprice','d0100000-0000-0000-0000-000000001122')$q$,'DRIVER_PAY_EXISTING_RATE_LOCK');
RESET ROLE;
UPDATE public.jobs SET driver_id='d0100000-0000-0000-0000-00000000dd02' WHERE id='d0100000-0000-0000-0000-000000001001';
SET LOCAL ROLE authenticated;
SELECT * FROM public.driver_pay_rebind_segment('d0100000-0000-0000-0000-000000000a01',current_setting('test.segment_id')::uuid,'d0100000-0000-0000-0000-00000000dd02','prework reassignment','d0100000-0000-0000-0000-000000001122');
RESET ROLE;
DO $$ BEGIN ASSERT (SELECT count(*) FROM driver_pay.segment_assignments WHERE segment_id=pg_temp.segment())=2,'history retained on rebind'; END $$;
INSERT INTO public.job_activity_log(job_id,org_id,action,from_status,to_status) VALUES('d0100000-0000-0000-0000-000000001001','d0100000-0000-0000-0000-000000000a01','test_work_started','assigned','pickup_in_progress');
SET LOCAL ROLE authenticated;
SELECT pg_temp.expect_error($q$SELECT public.driver_pay_rebind_segment('d0100000-0000-0000-0000-000000000a01',current_setting('test.segment_id')::uuid,'d0100000-0000-0000-0000-00000000dd02','late rebind','d0100000-0000-0000-0000-000000001123')$q$,'DRIVER_PAY_WORK_ALREADY_STARTED');
RESET ROLE;
SELECT pg_temp.expect_error('UPDATE driver_pay.segment_assignments SET reason=''tamper''','DRIVER_PAY_AGREEMENT_IMMUTABLE');
-- Re-apply the unreleased Batch 01 migrations on populated immutable history.
-- Compare whole rows, not just counts; verify grants and immutability survive.
CREATE TEMP TABLE pay_before_reapply AS
SELECT
 (SELECT jsonb_agg(to_jsonb(a) ORDER BY id) FROM driver_pay.agreements a) AS agreements,
 (SELECT jsonb_agg(to_jsonb(v) ORDER BY id) FROM driver_pay.agreement_versions v) AS versions,
 (SELECT jsonb_agg(to_jsonb(s) ORDER BY id) FROM driver_pay.job_segments s) AS segments,
 (SELECT jsonb_agg(to_jsonb(a) ORDER BY id) FROM driver_pay.segment_assignments a) AS assignments,
 (SELECT jsonb_agg(to_jsonb(a) ORDER BY id) FROM driver_pay.audit_events a) AS audit;
\ir ../migrations/20261218100300_driver_pay_01_agreements.sql
\ir ../migrations/20261218100400_driver_pay_01_segments.sql
\ir ../migrations/20261218100500_driver_pay_01_calculation_engine.sql
DO $$ BEGIN
 ASSERT (SELECT agreements IS NOT DISTINCT FROM (SELECT jsonb_agg(to_jsonb(a) ORDER BY id) FROM driver_pay.agreements a) FROM pay_before_reapply), 'agreement reapply changed history';
 ASSERT (SELECT versions IS NOT DISTINCT FROM (SELECT jsonb_agg(to_jsonb(v) ORDER BY id) FROM driver_pay.agreement_versions v) FROM pay_before_reapply), 'version reapply changed history';
 ASSERT (SELECT segments IS NOT DISTINCT FROM (SELECT jsonb_agg(to_jsonb(s) ORDER BY id) FROM driver_pay.job_segments s) FROM pay_before_reapply), 'segment reapply changed history';
 ASSERT (SELECT assignments IS NOT DISTINCT FROM (SELECT jsonb_agg(to_jsonb(a) ORDER BY id) FROM driver_pay.segment_assignments a) FROM pay_before_reapply), 'assignment reapply changed history';
 ASSERT (SELECT audit IS NOT DISTINCT FROM (SELECT jsonb_agg(to_jsonb(a) ORDER BY id) FROM driver_pay.audit_events a) FROM pay_before_reapply), 'reapply changed audit history';
 ASSERT NOT has_table_privilege('authenticated','driver_pay.segment_assignments','SELECT'), 'private table grant';
 ASSERT NOT has_function_privilege('anon','public.driver_pay_preview_agreement(uuid,uuid,jsonb)','EXECUTE'), 'anonymous preview grant';
 ASSERT has_function_privilege('authenticated','public.driver_pay_preview_agreement(uuid,uuid,jsonb)','EXECUTE'), 'authenticated preview grant absent';
END $$;
SELECT pg_temp.expect_error('UPDATE driver_pay.segment_assignments SET reason=''tamper''','DRIVER_PAY_AGREEMENT_IMMUTABLE');
SELECT pg_temp.expect_error('DELETE FROM driver_pay.agreement_versions','DRIVER_PAY_AGREEMENT_IMMUTABLE');
SELECT pg_temp.expect_error('TRUNCATE driver_pay.segment_assignments CASCADE','DRIVER_PAY_AGREEMENT_IMMUTABLE');
\echo PASS: populated Batch 01 migration re-apply retains immutable data and permissions
ROLLBACK;
