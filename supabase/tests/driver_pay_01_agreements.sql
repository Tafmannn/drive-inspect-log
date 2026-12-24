-- Synthetic agreement activation/immutability/security tests. Disposable DB only.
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
 ('d0100000-0000-0000-0000-0000000000a9','01-inactive-admin@example.test'),('d0100000-0000-0000-0000-0000000000d9','01-inactive-driver@example.test');
INSERT INTO public.user_profiles(auth_user_id,org_id,role,account_status,email) VALUES
 ('d0100000-0000-0000-0000-0000000000a1','d0100000-0000-0000-0000-000000000a01','admin','active','01-admin-a@example.test'),
 ('d0100000-0000-0000-0000-0000000000b1','d0100000-0000-0000-0000-000000000b01','admin','active','01-admin-b@example.test'),
 ('d0100000-0000-0000-0000-0000000000f1','d0100000-0000-0000-0000-000000000a01','super_admin','active','01-super@example.test'),
 ('d0100000-0000-0000-0000-0000000000d1','d0100000-0000-0000-0000-000000000a01','driver','active','01-driver-a@example.test'),
 ('d0100000-0000-0000-0000-0000000000a9','d0100000-0000-0000-0000-000000000a01','admin','suspended','01-inactive-admin@example.test'),
 ('d0100000-0000-0000-0000-0000000000d9','d0100000-0000-0000-0000-000000000a01','driver','suspended','01-inactive-driver@example.test')
ON CONFLICT(auth_user_id) DO UPDATE SET org_id=excluded.org_id,role=excluded.role,account_status=excluded.account_status;
INSERT INTO public.driver_profiles(id,user_id,org_id,full_name) VALUES
 ('d0100000-0000-0000-0000-00000000dd01','d0100000-0000-0000-0000-0000000000d1','d0100000-0000-0000-0000-000000000a01','Driver A'),
 ('d0100000-0000-0000-0000-00000000dd09','d0100000-0000-0000-0000-0000000000d9','d0100000-0000-0000-0000-000000000a01','Driver inactive');
INSERT INTO public.clients(id,org_id,name) VALUES('d0100000-0000-0000-0000-00000000ca01','d0100000-0000-0000-0000-000000000a01','Synthetic client A'),('d0100000-0000-0000-0000-00000000cb01','d0100000-0000-0000-0000-000000000b01','Synthetic client B');
CREATE FUNCTION pg_temp.rules() RETURNS jsonb LANGUAGE sql IMMUTABLE AS $$SELECT '{"schema_version":1,"base_stack":"single","rounding":"half_up_per_component","partial_day":"full_day","hourly_breaks":"approved_net_hours","abort":{"mode":"full_agreed"},"expense_policy":{"allowed_categories":["fuel"],"receipt_required":true},"components":[{"kind":"per_mile","rate":"0.6000","unit":"mile"}]}'::jsonb$$;
CREATE FUNCTION pg_temp.activate(p_rules jsonb DEFAULT pg_temp.rules(),p_request uuid DEFAULT 'd0100000-0000-0000-0000-000000000001',p_effective timestamptz DEFAULT NULL,p_driver uuid DEFAULT 'd0100000-0000-0000-0000-00000000dd01') RETURNS jsonb LANGUAGE sql AS $$
 SELECT public.driver_pay_activate_agreement_version('d0100000-0000-0000-0000-000000000a01',p_driver,p_effective,'Test verified agreement','GBP',2::smallint,'none',0,'weekly',p_rules,'Test activation',p_request)
$$;
GRANT EXECUTE ON FUNCTION pg_temp.rules(),pg_temp.activate(jsonb,uuid,timestamptz,uuid) TO PUBLIC;
DO $$ BEGIN ASSERT driver_pay.resolve_agreement_at('d0100000-0000-0000-0000-000000000a01','d0100000-0000-0000-0000-00000000dd01',now()) IS NULL,'no fabricated rate'; END $$;
SET LOCAL ROLE authenticated;
SELECT pg_temp.as_user('d0100000-0000-0000-0000-0000000000d1');
SELECT pg_temp.expect_error('SELECT pg_temp.activate()','DRIVER_PAY_ADMIN_ONLY');
SELECT pg_temp.expect_error($q$SELECT public.driver_pay_list_agreement_versions('d0100000-0000-0000-0000-000000000a01','d0100000-0000-0000-0000-00000000dd01')$q$,'DRIVER_PAY_ADMIN_ONLY');
SELECT pg_temp.expect_error('SELECT * FROM driver_pay.agreement_versions','permission denied');
SELECT pg_temp.as_user('d0100000-0000-0000-0000-0000000000b1');
SELECT pg_temp.expect_error('SELECT pg_temp.activate()','DRIVER_PAY_ORGANISATION_NOT_FOUND');
SELECT pg_temp.as_user('d0100000-0000-0000-0000-0000000000a9');
SELECT pg_temp.expect_error('SELECT pg_temp.activate()','ACTOR_NOT_ACTIVE');
SELECT pg_temp.as_user('d0100000-0000-0000-0000-0000000000a1');
SELECT pg_temp.expect_error($q$SELECT pg_temp.activate(p_effective=>now()-interval '367 days')$q$,'DRIVER_PAY_EFFECTIVE_DATE_TOO_OLD');
SELECT pg_temp.expect_error($q$SELECT pg_temp.activate(p_driver=>'d0100000-0000-0000-0000-00000000dd09')$q$,'DRIVER_PAY_DRIVER_NOT_FOUND_OR_INACTIVE');
SELECT pg_temp.expect_error($q$SELECT pg_temp.activate(jsonb_set(pg_temp.rules(),'{components,0,rate}','"NaN"'))$q$,'DRIVER_PAY_INVALID_RATE_OR_UNIT');
SELECT pg_temp.expect_error($q$SELECT pg_temp.activate(jsonb_set(pg_temp.rules(),'{components,0,rate}','0.6'))$q$,'DRIVER_PAY_INVALID_RATE_OR_UNIT');
SELECT pg_temp.expect_error($q$SELECT pg_temp.activate(jsonb_set(pg_temp.rules(),'{components,0,rate}','"0.60001"'))$q$,'DRIVER_PAY_INVALID_RATE_OR_UNIT');
SELECT pg_temp.expect_error($q$SELECT pg_temp.activate(jsonb_set(pg_temp.rules(),'{components}', '[{"kind":"per_mile","rate":"1","unit":"mile"},{"kind":"per_job","rate":"2","unit":"job"}]'))$q$,'DRIVER_PAY_AMBIGUOUS_BASE_STACK');
SELECT pg_temp.expect_error($q$SELECT pg_temp.activate(jsonb_set(pg_temp.rules(),'{components}', '[{"kind":"per_mile","rate":"1","unit":"mile"},{"kind":"per_mile","rate":"2","unit":"mile","client_id":"d0100000-0000-0000-0000-00000000ca01"},{"kind":"per_mile","rate":"3","unit":"mile","vehicle_type":"car"}]'))$q$,'DRIVER_PAY_AMBIGUOUS_COMPONENT_SCOPE');
SELECT pg_temp.expect_error($q$SELECT pg_temp.activate(jsonb_set(pg_temp.rules(),'{components}', '[{"kind":"per_mile","rate":"1","unit":"mile"},{"kind":"per_mile","rate":"2","unit":"mile","client_id":"d0100000-0000-0000-0000-00000000cb01"}]'))$q$,'DRIVER_PAY_INVALID_CLIENT_SCOPE');
SELECT pg_temp.expect_error($q$SELECT pg_temp.activate(jsonb_set(pg_temp.rules(),'{components}', '[{"kind":"per_mile","unit":"graduated_miles","bands":[{"up_to":"50","rate":"1"},{"up_to":"40","rate":"2"},{"up_to":null,"rate":"3"}]}]'))$q$,'DRIVER_PAY_INVALID_BANDS');
DO $$ DECLARE first jsonb; retry jsonb; BEGIN first:=pg_temp.activate(); retry:=pg_temp.activate(); ASSERT first->>'id'=retry->>'id','request retry returns same version'; ASSERT first->>'version_no'='1','first version'; END $$;
SELECT pg_temp.expect_error($q$SELECT pg_temp.activate(jsonb_set(pg_temp.rules(),'{components,0,rate}','"0.7000"'))$q$,'DRIVER_PAY_REQUEST_CONFLICT');
SELECT pg_temp.expect_error($q$SELECT pg_temp.activate(p_request=>'d0100000-0000-0000-0000-000000000002')$q$,'DRIVER_PAY_EFFECTIVE_DATE_NOT_INCREASING');
SELECT pg_temp.activate(p_rules=>jsonb_set(pg_temp.rules(),'{components}', '[{"kind":"per_mile","unit":"graduated_miles","bands":[{"up_to":"50","rate":"1"},{"up_to":null,"rate":"0.4"}]}]'),p_request=>'d0100000-0000-0000-0000-000000000002',p_effective=>now()+interval '1 day');
DO $$ BEGIN ASSERT (SELECT count(*) FROM public.driver_pay_list_agreement_versions('d0100000-0000-0000-0000-000000000a01','d0100000-0000-0000-0000-00000000dd01'))=2,'two immutable versions'; END $$;
RESET ROLE;
DO $$ BEGIN
 ASSERT (SELECT count(*) FROM driver_pay.agreement_versions)=2,'no duplicate versions';
 ASSERT (SELECT count(*) FROM driver_pay.audit_events WHERE entity_type='agreement_version')=2,'one audit per activation';
 ASSERT driver_pay.resolve_agreement_at('d0100000-0000-0000-0000-000000000a01','d0100000-0000-0000-0000-00000000dd01',now())=(SELECT id FROM driver_pay.agreement_versions WHERE version_no=1),'current rate retained';
 ASSERT driver_pay.resolve_agreement_at('d0100000-0000-0000-0000-000000000a01','d0100000-0000-0000-0000-00000000dd01',now()+interval '2 days')=(SELECT id FROM driver_pay.agreement_versions WHERE version_no=2),'future version resolves';
END $$;
SELECT pg_temp.expect_error('UPDATE driver_pay.agreement_versions SET reason=''tampered''','DRIVER_PAY_AGREEMENT_IMMUTABLE');
SELECT pg_temp.expect_error('DELETE FROM driver_pay.agreement_versions','DRIVER_PAY_AGREEMENT_IMMUTABLE');
SELECT pg_temp.expect_error('TRUNCATE driver_pay.agreement_versions CASCADE','DRIVER_PAY_AGREEMENT_IMMUTABLE');
INSERT INTO public.user_permission_overrides(user_id,permission_key,grant_type,reason) VALUES('d0100000-0000-0000-0000-0000000000a1','driver_pay.agreements.manage','deny','test');
SET LOCAL ROLE authenticated;
SELECT pg_temp.as_user('d0100000-0000-0000-0000-0000000000a1');
SELECT pg_temp.expect_error('SELECT pg_temp.activate()','PERMISSION_DENIED');
SELECT pg_temp.as_user('d0100000-0000-0000-0000-0000000000f1');
DO $$ BEGIN ASSERT (SELECT count(*) FROM public.driver_pay_list_agreement_versions('d0100000-0000-0000-0000-000000000a01','d0100000-0000-0000-0000-00000000dd01'))=2,'super admin inherits'; END $$;
SELECT pg_temp.expect_error($q$SELECT public.driver_pay_list_agreement_versions(NULL,'d0100000-0000-0000-0000-00000000dd01')$q$,'DRIVER_PAY_ORGANISATION_NOT_FOUND');
SET LOCAL ROLE anon;
SELECT pg_temp.expect_error($q$SELECT public.driver_pay_list_agreement_versions('d0100000-0000-0000-0000-000000000a01','d0100000-0000-0000-0000-00000000dd01')$q$,'permission denied');
RESET ROLE;
ROLLBACK;
