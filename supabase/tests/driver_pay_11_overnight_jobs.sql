-- Batches 11 and 12: jobs that run past midnight, and the dated company-wide lists.
-- Invoked only from the disposable, rolled-back earnings suite using the 09 helpers.
-- An earlier test put back the scheduler from before the feature switch. Batch 11 checks it builds on the live one.
\ir ../migrations/20261218101900_driver_pay_05_feature_switch.sql
\ir ../migrations/20261227190000_driver_pay_11_overnight_jobs.sql
\ir ../migrations/20261227200000_driver_pay_12_large_fleet_reads.sql
CREATE FUNCTION pg_temp.d11() RETURNS uuid LANGUAGE sql IMMUTABLE AS $$SELECT 'd0110000-0000-0000-0000-00000000dd01'::uuid$$;
CREATE FUNCTION pg_temp.job11(n integer) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$SELECT ('d0110000-0000-0000-0000-0000000010'||lpad(n::text,2,'0'))::uuid$$;
INSERT INTO auth.users(id,email) VALUES('d0110000-0000-0000-0000-0000000000d1','11-driver@example.test');
INSERT INTO public.user_profiles(auth_user_id,org_id,role,account_status,email) VALUES('d0110000-0000-0000-0000-0000000000d1',pg_temp.o9(),'driver','active','11-driver@example.test')
 ON CONFLICT(auth_user_id) DO UPDATE SET org_id=excluded.org_id,role=excluded.role,account_status=excluded.account_status;
INSERT INTO public.driver_profiles(id,user_id,org_id,full_name) VALUES(pg_temp.d11(),'d0110000-0000-0000-0000-0000000000d1',pg_temp.o9(),'Overnight Driver');
-- Job 1: a normal job nine days ago. Job 2: collected that evening, delivered 00:30 the next day.
SELECT pg_temp.done9(pg_temp.job11(1),9),pg_temp.done9(pg_temp.job11(2),9);
UPDATE public.jobs SET driver_id=pg_temp.d11() WHERE id IN (pg_temp.job11(1),pg_temp.job11(2));
UPDATE public.inspections SET inspected_at=pg_temp.day9(9,'22:00') WHERE job_id=pg_temp.job11(2) AND type='pickup';
UPDATE public.inspections SET inspected_at=pg_temp.day9(8,'00:30') WHERE job_id=pg_temp.job11(2) AND type='delivery';
CREATE FUNCTION pg_temp.work11(n integer) RETURNS jsonb LANGUAGE sql AS $$
 SELECT public.driver_pay_record_segment_work(pg_temp.o9(),(x->>'id')::uuid,public.driver_pay_review_segment_evidence(pg_temp.o9(),(x->>'id')::uuid)->>'fingerprint','{}','Checked 11','Handover verified',gen_random_uuid())
 FROM public.driver_pay_list_job_segments(pg_temp.o9(),pg_temp.job11(n)) x $$;
CREATE FUNCTION pg_temp.day11(n integer) RETURNS jsonb LANGUAGE sql AS $$SELECT public.driver_pay_review_aggregate(pg_temp.o9(),pg_temp.d11(),'day',current_date-n)$$;
CREATE FUNCTION pg_temp.payday11(n integer) RETURNS jsonb LANGUAGE sql AS $$
 SELECT public.driver_pay_approve_aggregate(pg_temp.o9(),pg_temp.d11(),'day',current_date-n,pg_temp.day11(n)->>'fingerprint','1','Checked 11','Day verified',gen_random_uuid())$$;
DO $$ DECLARE f record; BEGIN FOR f IN SELECT oid::regprocedure sig FROM pg_proc WHERE pronamespace=pg_my_temp_schema() AND proname ~ '11$' LOOP EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO PUBLIC',f.sig); END LOOP; END $$;

SET LOCAL ROLE authenticated;
SELECT pg_temp.as_user('d0300000-0000-0000-0000-0000000000a1');
DO $$ DECLARE org uuid:=pg_temp.o9(); dr uuid:=pg_temp.d11(); r jsonb; w1 jsonb; w2 jsonb; seg uuid; n integer; BEGIN
 PERFORM public.driver_pay_activate_agreement_version(org,dr,pg_temp.day9(12),'Signed 11','GBP',2::smallint,'none',0,'weekly',
  jsonb_build_object('schema_version',1,'base_stack','single','rounding','half_up_per_component','partial_day','full_day','hourly_breaks','approved_net_hours','abort',jsonb_build_object('mode','fixed','rate','10'),
   'expense_policy',jsonb_build_object('allowed_categories',jsonb_build_array('Fuel'),'receipt_required',true),'components','[{"kind":"per_day","unit":"day","rate":"120"}]'::jsonb),'Test 11',gen_random_uuid());
 FOR r IN SELECT * FROM public.driver_pay_plan_completed_jobs(org,dr,ARRAY[pg_temp.job11(1),pg_temp.job11(2)],'Backdated pay',gen_random_uuid()) LOOP ASSERT r->>'issue' IS NULL,r::text; END LOOP;

 -- The overnight job can be reviewed, counts on its delivery day, and says so.
 SELECT (x->>'id')::uuid INTO STRICT seg FROM public.driver_pay_list_job_segments(pg_temp.o9(),pg_temp.job11(2)) x;
 r:=public.driver_pay_review_segment_evidence(org,seg);
 ASSERT (r->>'work_date')::date=current_date-8 AND (r->>'collected_on')::date=current_date-9,r::text;
 SELECT public.driver_pay_review_segment_evidence(org,(x->>'id')::uuid) INTO r FROM public.driver_pay_list_job_segments(pg_temp.o9(),pg_temp.job11(1)) x;
 ASSERT r ? 'collected_on' AND r->>'collected_on' IS NULL,'same-day job carries no note';

 w1:=pg_temp.work11(1); w2:=pg_temp.work11(2);
 ASSERT (w2->>'work_date')::date=current_date-8,w2::text;
 -- Work still to approve is listed whatever dates are asked for.
 SELECT count(*) INTO n FROM public.driver_pay_list_work_records(org,dr,current_date-3,current_date); ASSERT n=2,n::text;
 PERFORM pg_temp.approve(w1); PERFORM pg_temp.approve(w2);
 SELECT count(*) INTO n FROM public.driver_pay_list_work_records(org,dr,current_date-3,current_date); ASSERT n=0,n::text;
 SELECT count(*) INTO n FROM public.driver_pay_list_work_records(org,dr,current_date-8,current_date-8); ASSERT n=1,n::text;

 -- One job, one day: each day has exactly one source, and only the second is overnight only.
 ASSERT jsonb_array_length(pg_temp.day11(9)->'work_sources')=1 AND NOT (pg_temp.day11(9)->>'overnight_only')::boolean,pg_temp.day11(9)::text;
 ASSERT jsonb_array_length(pg_temp.day11(8)->'work_sources')=1 AND (pg_temp.day11(8)->>'overnight_only')::boolean,pg_temp.day11(8)::text;
 PERFORM pg_temp.payday11(9); PERFORM pg_temp.payday11(8);
 SELECT count(*),jsonb_agg(x) INTO n,r FROM public.driver_pay_list_earnings(org,dr) x WHERE x->>'event_kind'='day';
 ASSERT n=2 AND NOT EXISTS(SELECT 1 FROM jsonb_array_elements(r) x WHERE x->>'gross_minor'<>'12000' OR x->>'eligibility'<>'payable'),r::text;

 -- Dates limit the earnings list; without dates it is unchanged.
 SELECT count(*) INTO n FROM public.driver_pay_list_earnings(org,dr,current_date-9,current_date-9) x WHERE x->>'event_kind'='day'; ASSERT n=1,n::text;
 SELECT count(*) INTO n FROM public.driver_pay_list_earnings(org,dr,current_date-3,current_date); ASSERT n=0,n::text;
 ASSERT (SELECT jsonb_agg(x) FROM public.driver_pay_list_earnings(org) x)=(SELECT jsonb_agg(x) FROM public.driver_pay_list_earnings(org,NULL,NULL,NULL) x);
 -- Pages join up to the whole list, in order, for earnings, work and jobs.
 ASSERT (SELECT count(*) FROM public.driver_pay_list_earnings(org))>4;
 ASSERT (SELECT jsonb_agg(x ORDER BY o) FROM public.driver_pay_list_earnings(org) WITH ORDINALITY t(x,o))=
  (SELECT jsonb_agg(x ORDER BY p,o) FROM generate_series(0,400) p,public.driver_pay_list_earnings(org,NULL,NULL,NULL,2,p*2) WITH ORDINALITY t(x,o));
 ASSERT (SELECT jsonb_agg(x ORDER BY o) FROM public.driver_pay_list_work_records(org) WITH ORDINALITY t(x,o))=
  (SELECT jsonb_agg(x ORDER BY p,o) FROM generate_series(0,400) p,public.driver_pay_list_work_records(org,NULL,NULL,NULL,2,p*2) WITH ORDINALITY t(x,o));
 ASSERT (SELECT jsonb_agg(x ORDER BY o) FROM public.driver_pay_workspace_jobs(org,current_date-40,current_date) WITH ORDINALITY t(x,o))=
  (SELECT jsonb_agg(x ORDER BY p,o) FROM generate_series(0,400) p,public.driver_pay_workspace_jobs(org,current_date-40,current_date,2,p*2) WITH ORDINALITY t(x,o));
 -- A date never hides a settlement that is still owed.
 ASSERT NOT EXISTS(SELECT 1 FROM public.driver_pay_list_locked_settlements(org) x WHERE (x->>'due_minor')::numeric>0
  AND NOT EXISTS(SELECT 1 FROM public.driver_pay_list_locked_settlements(org,NULL,current_date+1) y WHERE y->>'id'=x->>'id')),'owed settlement hidden';
 ASSERT NOT EXISTS(SELECT 1 FROM public.driver_pay_list_locked_settlements(org,NULL,current_date+1) y WHERE (y->>'due_minor')::numeric<=0),'settled one still listed';
END $$;
SELECT pg_temp.as_user('d0110000-0000-0000-0000-0000000000d1');
SELECT pg_temp.denied('SELECT public.driver_pay_list_earnings(pg_temp.o9(),pg_temp.d11(),current_date-9,current_date)','DRIVER_PAY_ADMIN_ONLY');
SELECT pg_temp.as_user('d0300000-0000-0000-0000-0000000000b1');
SELECT pg_temp.denied('SELECT public.driver_pay_list_earnings(pg_temp.o9(),NULL,current_date-9,current_date)','DRIVER_PAY_ORGANISATION_NOT_FOUND');
RESET ROLE;
-- The balance without the evidence check is the balance with it, and the shared hold is the same hold.
DO $$ BEGIN
 ASSERT (SELECT count(*) FROM driver_pay.locked_settlements)>0;
 ASSERT NOT EXISTS(SELECT 1 FROM driver_pay.locked_settlements s CROSS JOIN LATERAL driver_pay.settlement_amounts(s.id) a CROSS JOIN LATERAL driver_pay.settlement_balance(s.id) b CROSS JOIN LATERAL driver_pay.locked_json(s) l
  WHERE (a->>'due_minor')::numeric<>b.due OR (a->>'has_hold')::boolean<>driver_pay.unreversed_hold(s.id) OR a->'has_hold'<>l->'has_hold'),'balances differ';
END $$;
-- What the rollback's guard looks for: it must see this approved overnight job.
DO $$ BEGIN
 ASSERT EXISTS(SELECT 1 FROM driver_pay.evidence_approvals a JOIN driver_pay.work_records w ON w.id=a.work_record_id
  WHERE w.driver_profile_id=pg_temp.d11() AND driver_pay.collected_on(w.org_id,w.evidence_manifest)<>w.work_date);
END $$;
\echo PASS: DRIVER PAY OVERNIGHT JOBS AND DATED COMPANY LISTS
