-- Batch 09: agreements that start in the past and pay for finished work. Runs
-- inside driver_pay_01_earnings.sql, using its helpers (rolled back).
\ir ../migrations/20261224220000_driver_pay_09_backdated_agreements.sql
CREATE FUNCTION pg_temp.o9() RETURNS uuid LANGUAGE sql IMMUTABLE AS $$SELECT 'd0300000-0000-0000-0000-000000000a01'::uuid$$;
CREATE FUNCTION pg_temp.d9() RETURNS uuid LANGUAGE sql IMMUTABLE AS $$SELECT 'd0900000-0000-0000-0000-00000000dd01'::uuid$$;
CREATE FUNCTION pg_temp.day9(n integer,t time DEFAULT '00:00') RETURNS timestamptz LANGUAGE sql STABLE AS $$SELECT (current_date-n+t) AT TIME ZONE 'Europe/London'$$;
INSERT INTO auth.users(id,email) VALUES('d0900000-0000-0000-0000-0000000000d1','09-driver@example.test');
INSERT INTO public.user_profiles(auth_user_id,org_id,role,account_status,email) VALUES('d0900000-0000-0000-0000-0000000000d1',pg_temp.o9(),'driver','active','09-driver@example.test')
 ON CONFLICT(auth_user_id) DO UPDATE SET org_id=excluded.org_id,role=excluded.role,account_status=excluded.account_status;
INSERT INTO public.driver_profiles(id,user_id,org_id,full_name) VALUES(pg_temp.d9(),'d0900000-0000-0000-0000-0000000000d1',pg_temp.o9(),'Backdated Driver');
-- An unplanned job, collected n days ago at 09:00, 100.25 validated miles.
CREATE FUNCTION pg_temp.done9(p_id uuid,n integer,p_status text DEFAULT 'completed',p_miles boolean DEFAULT true,p_evidence boolean DEFAULT true) RETURNS void LANGUAGE plpgsql AS $$
DECLARE run uuid:=gen_random_uuid(); p uuid:=gen_random_uuid(); d uuid:=gen_random_uuid(); BEGIN
 INSERT INTO public.jobs(id,org_id,driver_id,current_run_id,status,job_date,vehicle_reg,vehicle_make,vehicle_model,vehicle_colour,pickup_contact_name,pickup_contact_phone,pickup_address_line1,pickup_city,pickup_postcode,delivery_contact_name,delivery_contact_phone,delivery_address_line1,delivery_city,delivery_postcode,route_distance_miles,route_eta_minutes,maps_validated)
 VALUES(p_id,pg_temp.o9(),pg_temp.d9(),run,p_status,current_date-n,'SYNTH','Make','Model','Grey','P','070','1 Road','Leeds','LS1 1AA','D','071','2 Road','York','YO1 1AA',CASE WHEN p_miles THEN 100.25 END,CASE WHEN p_miles THEN 65 END,p_miles);
 IF p_evidence THEN
  INSERT INTO public.inspections(id,job_id,org_id,run_id,type,inspected_at,odometer,driver_signature_url,customer_signature_url)
  VALUES(p,p_id,pg_temp.o9(),run,'pickup',pg_temp.day9(n,'09:00'),30000,'s/pd','s/pc'),(d,p_id,pg_temp.o9(),run,'delivery',pg_temp.day9(n,'12:00'),30100,'s/dd','s/dc');
  INSERT INTO public.photos(job_id,org_id,run_id,inspection_id,type,url) VALUES(p_id,pg_temp.o9(),run,p,'pickup_front','s/p.jpg'),(p_id,pg_temp.o9(),run,d,'delivery_front','s/d.jpg');
 END IF;
END $$;
CREATE FUNCTION pg_temp.job9(n integer) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$SELECT ('d0900000-0000-0000-0000-0000000010'||lpad(n::text,2,'0'))::uuid$$;
SELECT pg_temp.done9(pg_temp.job9(1),30),pg_temp.done9(pg_temp.job9(2),10),pg_temp.done9(pg_temp.job9(3),3),pg_temp.done9(pg_temp.job9(4),9,'completed',false),
 pg_temp.done9(pg_temp.job9(5),9,'completed',true,false),pg_temp.done9(pg_temp.job9(6),9,'in_transit'),pg_temp.done9(pg_temp.job9(7),20);
CREATE FUNCTION pg_temp.act9(p_rate text,p_from timestamptz,p_components jsonb DEFAULT NULL,p_cycle text DEFAULT 'weekly') RETURNS jsonb LANGUAGE sql AS $$
 SELECT public.driver_pay_activate_agreement_version(pg_temp.o9(),pg_temp.d9(),p_from,'Signed 09','GBP',2::smallint,'none',0,p_cycle,
  jsonb_build_object('schema_version',1,'base_stack','single','rounding','half_up_per_component','partial_day','full_day','hourly_breaks','approved_net_hours','abort',jsonb_build_object('mode','fixed','rate','10'),
   'expense_policy',jsonb_build_object('allowed_categories',jsonb_build_array('Fuel'),'receipt_required',true),'components',coalesce(p_components,jsonb_build_array(jsonb_build_object('kind','per_mile','unit','mile','rate',p_rate)))),'Test 09',gen_random_uuid())
$$;
CREATE FUNCTION pg_temp.plan9(n integer,p_split jsonb DEFAULT NULL) RETURNS SETOF jsonb LANGUAGE sql AS $$
 SELECT * FROM public.driver_pay_plan_job_segments(pg_temp.o9(),pg_temp.job9(n),(SELECT (x->>'run_id')::uuid FROM public.driver_pay_completed_jobs(pg_temp.o9(),pg_temp.d9()) x WHERE x->>'id'=pg_temp.job9(n)::text),'Backdated pay',gen_random_uuid(),p_split) $$;
CREATE FUNCTION pg_temp.row9(n integer) RETURNS jsonb LANGUAGE sql AS $$SELECT x FROM public.driver_pay_completed_jobs(pg_temp.o9(),pg_temp.d9()) x WHERE x->>'id'=pg_temp.job9(n)::text$$;
DO $$ DECLARE f record; BEGIN FOR f IN SELECT oid::regprocedure sig FROM pg_proc WHERE pronamespace=pg_my_temp_schema() AND proname ~ '9$' LOOP EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO PUBLIC',f.sig); END LOOP; END $$;
SET LOCAL ROLE authenticated;

-- Access.
SELECT pg_temp.as_user('d0900000-0000-0000-0000-0000000000d1');
SELECT pg_temp.denied('SELECT public.driver_pay_completed_jobs(pg_temp.o9(),pg_temp.d9())','DRIVER_PAY_ADMIN_ONLY');
SELECT pg_temp.denied('SELECT public.driver_pay_plan_completed_jobs(pg_temp.o9(),pg_temp.d9(),ARRAY[pg_temp.job9(2)],''x'',gen_random_uuid())','DRIVER_PAY_ADMIN_ONLY');
SELECT pg_temp.as_user('d0300000-0000-0000-0000-0000000000b1');
SELECT pg_temp.denied('SELECT public.driver_pay_completed_jobs(pg_temp.o9(),pg_temp.d9())','DRIVER_PAY_ORGANISATION_NOT_FOUND');
SELECT pg_temp.as_user('d0300000-0000-0000-0000-0000000000a1');

DO $$ DECLARE v1 jsonb; v2 jsonb; r jsonb; req uuid:=gen_random_uuid(); n integer; BEGIN
 -- With an agreement that only starts now, finished work is refused, not guessed.
 v1:=pg_temp.act9('0.35',NULL);
 ASSERT pg_temp.row9(2)->>'issue'='DRIVER_PAY_NO_AGREEMENT_AT_COLLECTION';
 PERFORM pg_temp.denied('SELECT pg_temp.plan9(2)','DRIVER_PAY_NO_AGREEMENT_AT_COLLECTION');
 -- Backdate: covers the gap up to version 1, which stays current.
 v2:=pg_temp.act9('0.40',pg_temp.day9(12));
 ASSERT (v2->>'version_no')::int=2;
 SELECT x INTO r FROM jsonb_array_elements(public.driver_pay_agreement_history(pg_temp.o9(),pg_temp.d9())->'versions') x WHERE x->>'state'='active';
 ASSERT r->>'id'=v1->>'id','version 1 is still current';
 -- Limits: over a year, a start already taken, a future start before a later version.
 PERFORM pg_temp.denied('SELECT pg_temp.act9(''1'',now()-interval ''367 days'')','DRIVER_PAY_EFFECTIVE_DATE_TOO_OLD');
 PERFORM pg_temp.denied('SELECT pg_temp.act9(''1'',pg_temp.day9(12))','DRIVER_PAY_EFFECTIVE_DATE_NOT_INCREASING');
 -- Terms that would split a pay period with the version that follows are refused.
 PERFORM pg_temp.denied('SELECT pg_temp.act9(NULL,pg_temp.day9(5),''[{"kind":"per_day","rate":"90","unit":"day"}]'')','DRIVER_PAY_BACKDATE_TERMS_MISMATCH');
 PERFORM pg_temp.denied('SELECT pg_temp.act9(''0.4'',pg_temp.day9(5),NULL,''monthly'')','DRIVER_PAY_START_BOUNDARY|DRIVER_PAY_BACKDATE');
 -- What each finished job would take.
 ASSERT pg_temp.row9(2)->>'issue' IS NULL AND pg_temp.row9(2)->>'version_no'='2';
 ASSERT pg_temp.row9(1)->>'issue'='DRIVER_PAY_NO_AGREEMENT_AT_COLLECTION','collected before the agreement';
 ASSERT pg_temp.row9(4)->>'issue'='DRIVER_PAY_ROUTE_MILES_REQUIRED';
 ASSERT pg_temp.row9(5)->>'issue'='DRIVER_PAY_COLLECTION_TIME_REQUIRED';
 ASSERT pg_temp.row9(6) IS NULL,'work in progress is not listed';
 PERFORM pg_temp.denied('SELECT pg_temp.plan9(2,''[{},{}]'')','DRIVER_PAY_PAST_SPLIT_NOT_SUPPORTED');
 -- Bulk: the good ones are planned, the others say why, and a retry changes nothing.
 FOR n IN 1..2 LOOP
  SELECT jsonb_object_agg(x->>'job_id',coalesce(x->>'issue','ok')) INTO r FROM public.driver_pay_plan_completed_jobs(pg_temp.o9(),pg_temp.d9(),ARRAY[pg_temp.job9(1),pg_temp.job9(2),pg_temp.job9(3),pg_temp.job9(4),pg_temp.job9(6)],'Backdated pay',req) x;
  ASSERT r->>pg_temp.job9(2)::text='ok' AND r->>pg_temp.job9(3)::text='ok','planned '||r::text;
  ASSERT r->>pg_temp.job9(1)::text='DRIVER_PAY_NO_AGREEMENT_AT_COLLECTION' AND r->>pg_temp.job9(4)::text='DRIVER_PAY_ROUTE_MILES_REQUIRED' AND r->>pg_temp.job9(6)::text='DRIVER_PAY_JOB_NOT_FOUND',r::text;
 END LOOP;
 ASSERT pg_temp.row9(2) IS NULL,'planned jobs leave the list';
END $$;
RESET ROLE;
DO $$ BEGIN
 ASSERT (SELECT count(*) FROM driver_pay.job_segments z JOIN public.jobs j ON j.id=z.job_id WHERE j.driver_id=pg_temp.d9())=2,'refused jobs leave nothing behind';
 ASSERT (SELECT locked_at FROM driver_pay.segment_assignments a JOIN driver_pay.job_segments z ON z.id=a.segment_id WHERE z.job_id=pg_temp.job9(2))=pg_temp.day9(10),'locked from the start of the collection day';
 ASSERT (SELECT count(*) FROM driver_pay.audit_events WHERE action='rate_locked_after_work' AND org_id=pg_temp.o9())=2,'audited as after-work';
END $$;
-- End to end: evidence review, approval and a settlement for a past week.
CREATE TEMP TABLE seg9 AS SELECT z.job_id,z.id FROM driver_pay.job_segments z JOIN public.jobs j ON j.id=z.job_id WHERE j.driver_id=pg_temp.d9();
GRANT SELECT ON seg9 TO PUBLIC;
SET LOCAL ROLE authenticated;
SELECT pg_temp.as_user('d0300000-0000-0000-0000-0000000000a1');
DO $$ DECLARE s uuid; w jsonb; e jsonb; f text; BEGIN
 SELECT id INTO s FROM seg9 WHERE job_id=pg_temp.job9(2);
 f:=public.driver_pay_review_segment_evidence(pg_temp.o9(),s)->>'fingerprint';
 w:=public.driver_pay_record_segment_work(pg_temp.o9(),s,f,'{}','Review 09','Test',gen_random_uuid());
 e:=public.driver_pay_approve_segment_evidence(pg_temp.o9(),(w->>'id')::uuid,w->>'evidence_fingerprint','Approve',gen_random_uuid());
 ASSERT EXISTS(SELECT 1 FROM public.driver_pay_list_earnings(pg_temp.o9(),pg_temp.d9()) x WHERE x->>'gross_minor'='4010'),'100.25 mi at the backdated 0.40 = 40.10: '||e::text;
END $$;
RESET ROLE;
CREATE TEMP TABLE super9 AS SELECT auth_user_id id FROM public.user_profiles WHERE role='super_admin' AND account_status='active' AND org_id=pg_temp.o9() LIMIT 1;
GRANT SELECT ON super9 TO PUBLIC;
DO $$ BEGIN ASSERT (SELECT count(*) FROM super9)=1,'fixture: super admin'; END $$;
SET LOCAL ROLE authenticated;
SELECT pg_temp.as_user((SELECT id::text FROM super9));
SELECT pg_temp.denied('SELECT public.driver_pay_set_pilot_cutoff(pg_temp.o9(),pg_temp.d9(),current_date-400,''Ref'',''Reason'',gen_random_uuid())','DRIVER_PAY_CUTOFF_TOO_OLD');
SELECT public.driver_pay_set_pilot_cutoff(pg_temp.o9(),pg_temp.d9(),current_date-12,'Ref','Reason',gen_random_uuid());
DO $$ DECLARE d jsonb; BEGIN
 d:=public.driver_pay_review_settlement_draft(pg_temp.o9(),pg_temp.d9(),'weekly',date_trunc('week',(current_date-10)::timestamp)::date);
 ASSERT d::text LIKE '%4010%','the past week settles the backdated job: '||left(d::text,600);
END $$;
RESET ROLE;
DO $$ BEGIN
 ASSERT NOT has_function_privilege('anon','public.driver_pay_plan_completed_jobs(uuid,uuid,uuid[],text,uuid)','EXECUTE');
 ASSERT NOT has_function_privilege('anon','public.driver_pay_completed_jobs(uuid,uuid)','EXECUTE');
 ASSERT NOT has_function_privilege('authenticated','driver_pay.add_past_assignment(driver_pay.job_segments,public.jobs,uuid,text,text,uuid)','EXECUTE');
 ASSERT NOT has_function_privilege('authenticated','driver_pay.past_rate(public.jobs)','EXECUTE');
END $$;
\echo PASS: DRIVER PAY 09 BACKDATED AGREEMENTS AND FINISHED JOBS
