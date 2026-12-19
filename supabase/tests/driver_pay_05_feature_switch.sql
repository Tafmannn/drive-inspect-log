-- Batch 05a: Driver Pay on/off switch. Synthetic, rolled back. Disposable DB only.
\set ON_ERROR_STOP on
BEGIN;
DO $$ BEGIN
 IF shobj_description((SELECT oid FROM pg_database WHERE datname=current_database()),'pg_database') IS DISTINCT FROM 'axentra-local-disposable' THEN RAISE EXCEPTION 'REFUSE_NON_DISPOSABLE_DB'; END IF;
 IF current_setting('plpgsql.check_asserts') <> 'on' THEN RAISE EXCEPTION 'ASSERTIONS_DISABLED'; END IF;
END $$;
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
CREATE FUNCTION pg_temp.list_versions() RETURNS void LANGUAGE sql AS $$
 SELECT public.driver_pay_list_agreement_versions('d0500000-0000-0000-0000-000000000a01','d0500000-0000-0000-0000-00000000dd01');
 SELECT NULL::void;
$$;
GRANT EXECUTE ON FUNCTION pg_temp.expect_error(text,text),pg_temp.as_user(text),pg_temp.list_versions() TO PUBLIC;

-- Absent row reads as off, whatever the environment had before this test.
DELETE FROM public.app_settings WHERE key='DRIVER_PAY_ENABLED';

INSERT INTO public.organisations(id,name) VALUES('d0500000-0000-0000-0000-000000000a01','Synthetic Pay 05 A');
INSERT INTO auth.users(id,email) VALUES
 ('d0500000-0000-0000-0000-0000000000a1','05-admin@example.test'),('d0500000-0000-0000-0000-0000000000f1','05-super@example.test'),
 ('d0500000-0000-0000-0000-0000000000d1','05-driver@example.test');
INSERT INTO public.user_profiles(auth_user_id,org_id,role,account_status,email) VALUES
 ('d0500000-0000-0000-0000-0000000000a1','d0500000-0000-0000-0000-000000000a01','admin','active','05-admin@example.test'),
 ('d0500000-0000-0000-0000-0000000000f1','d0500000-0000-0000-0000-000000000a01','super_admin','active','05-super@example.test'),
 ('d0500000-0000-0000-0000-0000000000d1','d0500000-0000-0000-0000-000000000a01','driver','active','05-driver@example.test')
ON CONFLICT(auth_user_id) DO UPDATE SET org_id=excluded.org_id,role=excluded.role,account_status=excluded.account_status;
INSERT INTO public.driver_profiles(id,user_id,org_id,full_name) VALUES
 ('d0500000-0000-0000-0000-00000000dd01','d0500000-0000-0000-0000-0000000000d1','d0500000-0000-0000-0000-000000000a01','Driver 05');
-- Trusted fixture: an enabled automation setting, so the scheduler has work it must not do.
INSERT INTO driver_pay.settlement_cutoffs(org_id,driver_profile_id,starts_on,verified_reference,reason,created_by,request_id)
VALUES('d0500000-0000-0000-0000-000000000a01','d0500000-0000-0000-0000-00000000dd01',current_date-28,'Synthetic cutoff','Synthetic','d0500000-0000-0000-0000-0000000000f1','d0500000-0000-0000-0000-000000000c01');
INSERT INTO driver_pay.automation_settings(org_id,driver_profile_id,revision,enabled,cycle,first_starts_on,overdue_days,reason,configured_by,request_id)
VALUES('d0500000-0000-0000-0000-000000000a01','d0500000-0000-0000-0000-00000000dd01',1,true,'weekly',current_date-28,7,'Synthetic','d0500000-0000-0000-0000-0000000000f1','d0500000-0000-0000-0000-000000000c02');

-- Off: worker does nothing, records nothing; service-role statement path refuses.
DO $$ BEGIN
 ASSERT NOT driver_pay.feature_enabled(),'absent switch is off';
 ASSERT driver_pay.run_draft_scheduler()=0,'scheduler prepares nothing while off';
 ASSERT NOT EXISTS(SELECT 1 FROM driver_pay.automation_health WHERE org_id='d0500000-0000-0000-0000-000000000a01'),'scheduler records nothing while off';
 ASSERT NOT EXISTS(SELECT 1 FROM driver_pay.settlement_drafts WHERE org_id='d0500000-0000-0000-0000-000000000a01'),'no draft while off';
 ASSERT NOT driver_pay.statement_actor_allowed('d0500000-0000-0000-0000-0000000000f1','d0500000-0000-0000-0000-000000000a01','driver_pay.statements.issue'),'statement path off';
END $$;

SET LOCAL ROLE authenticated;
-- Off: auth errors keep precedence; permitted staff get the switch error.
SELECT pg_temp.expect_error('SELECT pg_temp.list_versions()','UNAUTHENTICATED');
SELECT pg_temp.as_user('d0500000-0000-0000-0000-0000000000d1');
SELECT pg_temp.expect_error('SELECT pg_temp.list_versions()','DRIVER_PAY_ADMIN_ONLY');
SELECT pg_temp.as_user('d0500000-0000-0000-0000-0000000000a1');
SELECT pg_temp.expect_error('SELECT pg_temp.list_versions()','DRIVER_PAY_FEATURE_DISABLED');
SELECT pg_temp.as_user('d0500000-0000-0000-0000-0000000000f1');
SELECT pg_temp.expect_error('SELECT pg_temp.list_versions()','DRIVER_PAY_FEATURE_DISABLED');
SELECT pg_temp.expect_error($q$SELECT public.driver_pay_review_inbox('d0500000-0000-0000-0000-000000000a01')$q$,'DRIVER_PAY_FEATURE_DISABLED');
-- Off does not touch 00B legacy terms, which are live for driver profiles.
SELECT pg_temp.as_user('d0500000-0000-0000-0000-0000000000a1');
DO $$ BEGIN ASSERT (SELECT count(*) FROM public.driver_pay_list_legacy_terms(ARRAY['d0500000-0000-0000-0000-00000000dd01'::uuid])) >= 0,'legacy terms readable while off'; END $$;
-- Staff cannot flip the switch themselves (super-admin-only app_settings RLS).
SELECT pg_temp.expect_error($q$INSERT INTO public.app_settings(key,value) VALUES('DRIVER_PAY_ENABLED','true'::jsonb)$q$,'row-level security|permission denied');
RESET ROLE;

-- Stored false, and any non-boolean value, are also off.
INSERT INTO public.app_settings(key,value) VALUES('DRIVER_PAY_ENABLED','false'::jsonb);
DO $$ BEGIN ASSERT NOT driver_pay.feature_enabled(),'false is off'; END $$;
UPDATE public.app_settings SET value='{"enabled":true}'::jsonb WHERE key='DRIVER_PAY_ENABLED';
DO $$ BEGIN ASSERT NOT driver_pay.feature_enabled(),'object is off'; END $$;
UPDATE public.app_settings SET value='"true"'::jsonb WHERE key='DRIVER_PAY_ENABLED';
DO $$ BEGIN ASSERT driver_pay.feature_enabled(),'legacy string true is on'; END $$;
UPDATE public.app_settings SET value='true'::jsonb WHERE key='DRIVER_PAY_ENABLED';

-- On: the same calls proceed to their normal checks.
SET LOCAL ROLE authenticated;
SELECT pg_temp.as_user('d0500000-0000-0000-0000-0000000000a1');
SELECT pg_temp.list_versions();
SELECT pg_temp.as_user('d0500000-0000-0000-0000-0000000000d1');
SELECT pg_temp.expect_error('SELECT pg_temp.list_versions()','DRIVER_PAY_ADMIN_ONLY');
RESET ROLE;
DO $$ BEGIN
 ASSERT driver_pay.statement_actor_allowed('d0500000-0000-0000-0000-0000000000f1','d0500000-0000-0000-0000-000000000a01','driver_pay.statements.issue'),'statement path on';
 PERFORM driver_pay.run_draft_scheduler();
 ASSERT EXISTS(SELECT 1 FROM driver_pay.automation_health WHERE org_id='d0500000-0000-0000-0000-000000000a01'),'scheduler runs when on';
 ASSERT has_function_privilege('authenticated','driver_pay.feature_enabled()','EXECUTE') IS FALSE,'switch reader not exposed';
END $$;
\echo PASS: DRIVER PAY 05 FEATURE SWITCH
ROLLBACK;
