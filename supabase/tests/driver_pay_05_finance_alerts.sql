-- Batch 05d: unusual finance activity alerts. Synthetic trusted ledger fixtures, rolled back.
\set ON_ERROR_STOP on
BEGIN;
DO $$ BEGIN
 IF shobj_description((SELECT oid FROM pg_database WHERE datname=current_database()),'pg_database') IS DISTINCT FROM 'axentra-local-disposable' THEN RAISE EXCEPTION 'REFUSE_NON_DISPOSABLE_DB'; END IF;
 IF current_setting('plpgsql.check_asserts') <> 'on' THEN RAISE EXCEPTION 'ASSERTIONS_DISABLED'; END IF;
END $$;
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
CREATE FUNCTION pg_temp.alerts(p_from date DEFAULT current_date-30,p_to date DEFAULT current_date) RETURNS SETOF jsonb LANGUAGE sql AS $$
 SELECT public.driver_pay_finance_alerts('d0d50000-0000-0000-0000-000000000a01',p_from,p_to)
$$;
GRANT EXECUTE ON FUNCTION pg_temp.expect_error(text,text),pg_temp.as_user(text),pg_temp.alerts(date,date) TO PUBLIC;
INSERT INTO public.organisations(id,name) VALUES('d0d50000-0000-0000-0000-000000000a01','Synthetic Pay 05d');
INSERT INTO auth.users(id,email) VALUES('d0d50000-0000-0000-0000-0000000000a1','05d-admin@example.test'),('d0d50000-0000-0000-0000-0000000000f1','05d-super@example.test'),('d0d50000-0000-0000-0000-0000000000d1','05d-driver@example.test');
INSERT INTO public.user_profiles(auth_user_id,org_id,role,account_status,email) VALUES
 ('d0d50000-0000-0000-0000-0000000000a1','d0d50000-0000-0000-0000-000000000a01','admin','active','05d-admin@example.test'),
 ('d0d50000-0000-0000-0000-0000000000f1','d0d50000-0000-0000-0000-000000000a01','super_admin','active','05d-super@example.test'),
 ('d0d50000-0000-0000-0000-0000000000d1','d0d50000-0000-0000-0000-000000000a01','driver','active','05d-driver@example.test')
ON CONFLICT(auth_user_id) DO UPDATE SET org_id=excluded.org_id,role=excluded.role,account_status=excluded.account_status;
INSERT INTO public.driver_profiles(id,user_id,org_id,full_name) VALUES('d0d50000-0000-0000-0000-00000000dd01','d0d50000-0000-0000-0000-0000000000d1','d0d50000-0000-0000-0000-000000000a01','Driver 05d');
INSERT INTO driver_pay.settlement_cutoffs(org_id,driver_profile_id,starts_on,verified_reference,reason,created_by,request_id)
VALUES('d0d50000-0000-0000-0000-000000000a01','d0d50000-0000-0000-0000-00000000dd01',current_date-60,'Synthetic cutoff','Synthetic','d0d50000-0000-0000-0000-0000000000f1',gen_random_uuid());
INSERT INTO driver_pay.opening_balances(org_id,driver_profile_id,currency,currency_exponent,signed_minor,cutoff,reference,reason,request_id,created_by)
VALUES('d0d50000-0000-0000-0000-000000000a01','d0d50000-0000-0000-0000-00000000dd01','GBP',2,0,current_date-60,'Synthetic zero opening','Synthetic',gen_random_uuid(),'d0d50000-0000-0000-0000-0000000000f1');
-- Settlement approved by the admin at midday, with a positive and a negative line.
INSERT INTO driver_pay.locked_settlements(id,org_id,driver_profile_id,driver_name,organisation_name,kind,currency,currency_exponent,net_minor,vat_minor,gross_minor,snapshot,review_fingerprint,reason,request_id,approved_by,approved_at)
VALUES('d0d50000-0000-0000-0000-000000000501','d0d50000-0000-0000-0000-000000000a01','d0d50000-0000-0000-0000-00000000dd01','x','x','urgent_reimbursement','GBP',2,9500,0,9500,'{}','fixture','Synthetic',gen_random_uuid(),'d0d50000-0000-0000-0000-0000000000a1',((current_date-3)::timestamp+time '12:00') AT TIME ZONE 'Europe/London'),
 ('d0d50000-0000-0000-0000-000000000502','d0d50000-0000-0000-0000-000000000a01','d0d50000-0000-0000-0000-00000000dd01','x','x','urgent_reimbursement','GBP',2,100,0,100,'{}','fixture','Synthetic',gen_random_uuid(),'d0d50000-0000-0000-0000-0000000000f1',((current_date-3)::timestamp+time '02:15') AT TIME ZONE 'Europe/London');
INSERT INTO driver_pay.locked_settlement_lines(id,org_id,settlement_id,source_kind,source_id,snapshot,net_minor,vat_minor,gross_minor)
VALUES('d0d50000-0000-0000-0000-000000000601','d0d50000-0000-0000-0000-000000000a01','d0d50000-0000-0000-0000-000000000501','earning',gen_random_uuid(),'{}',10000,0,10000),
 ('d0d50000-0000-0000-0000-000000000602','d0d50000-0000-0000-0000-000000000a01','d0d50000-0000-0000-0000-000000000501','earning',gen_random_uuid(),'{}',-500,0,-500),
 ('d0d50000-0000-0000-0000-000000000603','d0d50000-0000-0000-0000-000000000a01','d0d50000-0000-0000-0000-000000000502','earning',gen_random_uuid(),'{}',100,0,100);
-- Payments: three ordinary 1000s, a 5000 outlier, two on one day (one at 23:30), one reversed.
INSERT INTO driver_pay.external_payments(id,org_id,driver_profile_id,currency,currency_exponent,amount_minor,paid_on,bank_reference,reference_key,request_id,request_fingerprint,reason,recorded_by,recorded_at)
SELECT ('d0d50000-0000-0000-0000-0000000007'||n)::uuid,'d0d50000-0000-0000-0000-000000000a01','d0d50000-0000-0000-0000-00000000dd01','GBP',2,amt,current_date-d,'BANK-05D-'||n,'bank-05d-'||n,gen_random_uuid(),'fixture','Synthetic',
 ('d0d50000-0000-0000-0000-0000000000'||who)::uuid,((current_date-d)::timestamp+t) AT TIME ZONE 'Europe/London'
FROM (VALUES('01',1000,10,time '12:00','f1'),('02',1000,9,time '12:00','f1'),('03',1000,8,time '12:00','f1'),('04',5000,2,time '12:00','f1'),
 ('05',700,1,time '12:00','f1'),('06',800,1,time '23:30','f1'),('07',4000,4,time '12:00','f1'),('08',9000,2,time '13:00','a1')) v(n,amt,d,t,who);
INSERT INTO driver_pay.payment_reversals(org_id,payment_id,reversed_on,reference_key,bank_reference,reason,request_id,recorded_by,recorded_at)
VALUES('d0d50000-0000-0000-0000-000000000a01','d0d50000-0000-0000-0000-000000000707',current_date-3,'rev-05d-07','REV-05D-07','Synthetic bank return',gen_random_uuid(),'d0d50000-0000-0000-0000-0000000000f1',((current_date-3)::timestamp+time '12:00') AT TIME ZONE 'Europe/London');
-- The admin who approved settlement 501 also recorded its transfer (708); 708 overpays into an advance.
INSERT INTO driver_pay.payment_allocations(org_id,payment_id,settlement_id,amount_minor) VALUES('d0d50000-0000-0000-0000-000000000a01','d0d50000-0000-0000-0000-000000000708','d0d50000-0000-0000-0000-000000000501',8000);
INSERT INTO driver_pay.driver_credits(org_id,driver_profile_id,currency,currency_exponent,source_kind,source_id,amount_minor,created_at)
VALUES('d0d50000-0000-0000-0000-000000000a01','d0d50000-0000-0000-0000-00000000dd01','GBP',2,'payment','d0d50000-0000-0000-0000-000000000708',1000,((current_date-2)::timestamp+time '13:00') AT TIME ZONE 'Europe/London');
-- Corrections after that payment: a full reversal of the 10000 line and of the -500 line (raises pay).
INSERT INTO driver_pay.settlement_corrections(id,org_id,settlement_id,line_id,net_delta,vat_delta,gross_delta,reduction_minor,reason,review_reference,request_id,created_by,created_at)
VALUES('d0d50000-0000-0000-0000-000000000801','d0d50000-0000-0000-0000-000000000a01','d0d50000-0000-0000-0000-000000000501','d0d50000-0000-0000-0000-000000000601',-10000,0,-10000,1500,'Synthetic','REV',gen_random_uuid(),'d0d50000-0000-0000-0000-0000000000f1',((current_date-1)::timestamp+time '12:00') AT TIME ZONE 'Europe/London'),
 ('d0d50000-0000-0000-0000-000000000802','d0d50000-0000-0000-0000-000000000a01','d0d50000-0000-0000-0000-000000000501','d0d50000-0000-0000-0000-000000000602',500,0,500,0,'Synthetic','REV',gen_random_uuid(),'d0d50000-0000-0000-0000-0000000000f1',((current_date-1)::timestamp+time '12:30') AT TIME ZONE 'Europe/London');

INSERT INTO public.client_logs(user_id,event,severity)
VALUES ('d0d50000-0000-0000-0000-0000000000d1','active_jobs_read_failed','warn'),
       ('non-account','active_jobs_read_failed','warn');
SET LOCAL ROLE authenticated;
SELECT pg_temp.expect_error('SELECT pg_temp.alerts()','UNAUTHENTICATED');
SELECT pg_temp.as_user('d0d50000-0000-0000-0000-0000000000d1');
SELECT pg_temp.expect_error('SELECT pg_temp.alerts()','DRIVER_PAY_ADMIN_ONLY');
SELECT pg_temp.as_user('d0d50000-0000-0000-0000-0000000000a1');
SELECT pg_temp.expect_error('SELECT pg_temp.alerts()','PERMISSION_DENIED');
SELECT pg_temp.as_user('d0d50000-0000-0000-0000-0000000000f1');
SELECT pg_temp.expect_error($q$SELECT pg_temp.alerts(current_date,current_date-1)$q$,'DRIVER_PAY_INVALID_ALERT_RANGE');
SELECT pg_temp.expect_error($q$SELECT pg_temp.alerts(current_date-400,current_date)$q$,'DRIVER_PAY_INVALID_ALERT_RANGE');
DO $$ DECLARE a jsonb; codes text[]; BEGIN
 SELECT array_agg(x->>'code'||':'||coalesce(x->>'entity_id','')) INTO codes FROM pg_temp.alerts() x;
 ASSERT 'payment_reversed:d0d50000-0000-0000-0000-000000000707'=ANY(codes),array_to_string(codes,',');
 ASSERT 'unusually_large_payment:d0d50000-0000-0000-0000-000000000704'=ANY(codes),'5000 vs median 1000';
 ASSERT NOT 'unusually_large_payment:d0d50000-0000-0000-0000-000000000703'=ANY(codes),'needs three previous payments';
 ASSERT 'out_of_hours_activity:d0d50000-0000-0000-0000-000000000706'=ANY(codes),'23:30 London transfer';
 ASSERT 'out_of_hours_activity:d0d50000-0000-0000-0000-000000000502'=ANY(codes),'02:15 London approval';
 ASSERT NOT 'out_of_hours_activity:d0d50000-0000-0000-0000-000000000705'=ANY(codes),'midday is ordinary';
 ASSERT 'same_person_approved_and_paid:d0d50000-0000-0000-0000-000000000708'=ANY(codes);
 ASSERT 'advance_or_overpayment:d0d50000-0000-0000-0000-000000000708'=ANY(codes);
 ASSERT 'large_correction:d0d50000-0000-0000-0000-000000000801'=ANY(codes);
 ASSERT 'pay_increased_after_lock:d0d50000-0000-0000-0000-000000000802'=ANY(codes);
 ASSERT 'correction_after_payment:d0d50000-0000-0000-0000-000000000801'=ANY(codes);
 ASSERT (SELECT count(*) FROM pg_temp.alerts() x WHERE x->>'code'='same_day_repeat_payment' AND x->>'amount_minor'='1500' AND (x->'detail'->>'payments')::int=2)=1;
 -- Reversed transfers do not count as repeats, outliers or medians.
 ASSERT NOT EXISTS(SELECT 1 FROM pg_temp.alerts() x WHERE x->>'code'<>'payment_reversed' AND x->>'entity_id'='d0d50000-0000-0000-0000-000000000707');
 -- High first; strings for money; nothing outside the range.
 SELECT x INTO a FROM pg_temp.alerts() x LIMIT 1;
 ASSERT a->>'severity'='high' AND jsonb_typeof(a->'amount_minor')='string';
 ASSERT NOT EXISTS(SELECT 1 FROM pg_temp.alerts(current_date-60,current_date-31));
 ASSERT NOT EXISTS(SELECT 1 FROM pg_temp.alerts() x WHERE x::text ILIKE '%Driver 05d%' OR x::text ILIKE '%BANK-05D%'),'no names or bank references';
END $$;
-- Operational monitoring reuses the same approved ledger fixtures.
SELECT pg_temp.as_user('d0d50000-0000-0000-0000-0000000000d1');
SELECT public.report_queue_health(auth.uid(),3,2,1,1);
SELECT pg_temp.expect_error('SELECT public.read_operational_health()','insufficient_privilege|insufficient privilege');
SELECT pg_temp.expect_error('SELECT * FROM public.health_evidence_jobs()','insufficient_privilege|insufficient privilege');
SELECT pg_temp.expect_error('SELECT public.report_queue_health(gen_random_uuid(),0,0,0,0)','insufficient_privilege|insufficient privilege');
SELECT pg_temp.as_user('d0d50000-0000-0000-0000-0000000000a1');
SELECT pg_temp.expect_error('SELECT public.read_operational_health()','insufficient_privilege|insufficient privilege');
SELECT pg_temp.expect_error('SELECT * FROM public.health_evidence_jobs()','insufficient_privilege|insufficient privilege');
SELECT pg_temp.as_user('d0d50000-0000-0000-0000-0000000000f1');
DO $$ DECLARE result jsonb:=public.read_operational_health(); BEGIN
 ASSERT (result->>'readErrors')::int=1;
 ASSERT (result->>'reports')::int=1 AND (result->>'pending')::int=3;
 ASSERT (result->>'failedUploads')::int=2 AND (result->>'failedSyncs')::int=1;
 -- Two distinct driver-days have repeats (04 + 08, and 05 + 06).
 ASSERT (result->'finance'->>'repeatPayments')::int=2;
 ASSERT (result->'finance'->>'highFinance')::int>0;
 -- Payments 01-06 lack allocations. 07 is reversed, 08 includes an allocated advance.
 ASSERT (result->'finance'->>'unbalanced')::int=6;
 ASSERT (result->>'capacity')::int>0 AND (result->>'connections')::int>0;
 ASSERT result::text NOT LIKE '%d0d50000%' AND result::text NOT LIKE '%BANK%';
 ASSERT (SELECT count(*) FROM public.health_evidence_jobs())=(result->>'missing')::int;
 ASSERT NOT has_function_privilege('anon','public.health_evidence_jobs()','EXECUTE');
 ASSERT NOT has_function_privilege('anon','public.read_operational_health()','EXECUTE');
END $$;
RESET ROLE;
UPDATE public.app_settings SET value='false'::jsonb WHERE key='DRIVER_PAY_ENABLED';
UPDATE operational_health.last_report SET observed_at=now()-interval '16 minutes';
SET LOCAL ROLE authenticated;
DO $$ BEGIN
 ASSERT public.read_operational_health()->'pending'='null'::jsonb;
 ASSERT public.read_operational_health()->'finance'='null'::jsonb;
END $$;
RESET ROLE;
\ir ../rollback/20261228160000_operational_health.down.sql
\ir ../migrations/20261228160000_operational_health.sql
\echo PASS: OPERATIONAL HEALTH
DO $$ BEGIN ASSERT NOT has_function_privilege('authenticated','driver_pay.finance_alerts(uuid,date,date)','EXECUTE'); END $$;
\echo PASS: DRIVER PAY 05 FINANCE ACTIVITY ALERTS
ROLLBACK;
