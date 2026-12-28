-- Every finished job waiting for its evidence review, whatever its date. Invoked only from the
-- disposable, rolled-back earnings suite, after 10, using the 09 fixtures.
CREATE FUNCTION pg_temp.rows11() RETURNS jsonb LANGUAGE sql AS $$
 SELECT jsonb_agg(x) FROM public.driver_pay_workspace_jobs(pg_temp.o9(),current_date-360,current_date) x $$;
GRANT EXECUTE ON FUNCTION pg_temp.rows11() TO PUBLIC;
SELECT pg_temp.as_user('d0300000-0000-0000-0000-0000000000a1');
CREATE TEMP TABLE before11 AS SELECT pg_temp.rows11() saved;
\ir ../migrations/20261227110000_driver_pay_jobs_to_review.sql
CREATE FUNCTION pg_temp.waiting11(n integer) RETURNS jsonb LANGUAGE sql AS $$
 SELECT x FROM public.driver_pay_jobs_to_review(pg_temp.o9()) x WHERE x->>'id'=pg_temp.job9(n)::text $$;
GRANT EXECUTE ON FUNCTION pg_temp.waiting11(integer) TO PUBLIC;
DO $$ BEGIN
 ASSERT (SELECT jsonb_array_length(saved)>=10 AND saved=pg_temp.rows11() FROM before11),'the dated list is unchanged';
 ASSERT NOT has_function_privilege('anon','public.driver_pay_jobs_to_review(uuid)','EXECUTE');
 ASSERT NOT has_function_privilege('authenticated','driver_pay.workspace_job(public.jobs)','EXECUTE');
END $$;
-- 11: a year old. 12: no dates left. 13: hidden. 14: test data. 15: reopened. 16: stays as it is.
SELECT pg_temp.done9(pg_temp.job9(n),5,CASE n WHEN 12 THEN 'pod_ready' ELSE 'completed' END) FROM generate_series(11,16) n;
SET LOCAL ROLE authenticated;
SELECT pg_temp.as_user('d0900000-0000-0000-0000-0000000000d1');
SELECT pg_temp.denied('SELECT public.driver_pay_jobs_to_review(pg_temp.o9())','DRIVER_PAY_ADMIN_ONLY');
SELECT pg_temp.as_user('d0300000-0000-0000-0000-0000000000b1');
SELECT pg_temp.denied('SELECT public.driver_pay_jobs_to_review(pg_temp.o9())','DRIVER_PAY_ORGANISATION_NOT_FOUND');
SELECT pg_temp.as_user('d0300000-0000-0000-0000-0000000000a1');
DO $$ DECLARE n integer; BEGIN
 ASSERT pg_temp.waiting11(16) IS NULL,'finished but not in pay yet';
 FOR n IN 11..16 LOOP
  PERFORM pg_temp.plan9(n);
  ASSERT pg_temp.waiting11(n)=(SELECT x FROM public.driver_pay_workspace_jobs(pg_temp.o9(),current_date-5,current_date-5) x WHERE x->>'id'=pg_temp.job9(n)::text),'both lists describe a job the same way';
 END LOOP;
 ASSERT pg_temp.waiting11(2) IS NULL AND pg_temp.waiting11(3) IS NULL,'already recorded';
END $$;
RESET ROLE;
UPDATE public.jobs SET job_date=current_date-400,completed_at=NULL WHERE id=pg_temp.job9(11);
UPDATE public.inspections SET inspected_at=inspected_at-interval '395 days' WHERE job_id=pg_temp.job9(11);
UPDATE public.jobs SET job_date=NULL,completed_at=NULL WHERE id=pg_temp.job9(12);
UPDATE public.inspections SET archived_at=now() WHERE job_id=pg_temp.job9(12);
UPDATE public.jobs SET is_hidden=true WHERE id=pg_temp.job9(13);
UPDATE public.jobs SET is_test=true WHERE id=pg_temp.job9(14);
UPDATE public.jobs SET status='in_transit' WHERE id=pg_temp.job9(15);
SET LOCAL ROLE authenticated;
DO $$ DECLARE s uuid; f text; w jsonb; listed jsonb; BEGIN
 ASSERT (pg_temp.waiting11(11)->>'job_date')::date=current_date-400,'older than the dated list can reach';
 ASSERT pg_temp.waiting11(12)->'job_date'='null'::jsonb,'no date at all: '||coalesce(pg_temp.waiting11(12)::text,'not listed');
 ASSERT NOT EXISTS(SELECT FROM jsonb_array_elements(pg_temp.rows11()) x WHERE x->>'id' IN (pg_temp.job9(11)::text,pg_temp.job9(12)::text)),'the dated list still goes by date';
 ASSERT pg_temp.waiting11(13) IS NULL AND pg_temp.waiting11(14) IS NULL AND pg_temp.waiting11(15) IS NULL,'hidden, test and unfinished jobs stay out';
 SELECT jsonb_agg(x->'job_date') INTO listed FROM public.driver_pay_jobs_to_review(pg_temp.o9()) x;
 ASSERT listed->>0=(current_date-400)::text AND listed->-1='null'::jsonb,'longest waiting first, undated last: '||listed::text;
 -- Recording the work takes a job off the list. Changed evidence puts it back.
 s:=(pg_temp.waiting11(16)->'segments'->0->>'id')::uuid;
 f:=public.driver_pay_review_segment_evidence(pg_temp.o9(),s)->>'fingerprint';
 w:=public.driver_pay_record_segment_work(pg_temp.o9(),s,f,'{}','Review 11','Test',gen_random_uuid());
 ASSERT w->>'id' IS NOT NULL AND pg_temp.waiting11(16) IS NULL,'recorded';
END $$;
RESET ROLE;
UPDATE public.inspections SET odometer=odometer+1 WHERE job_id=pg_temp.job9(16) AND type='delivery';
SET LOCAL ROLE authenticated;
DO $$ BEGIN ASSERT pg_temp.waiting11(16) IS NOT NULL,'evidence changed after it was recorded'; END $$;
RESET ROLE;
-- Rollback withdraws the new list and leaves the dated one as it was. Then apply again.
CREATE TEMP TABLE dated11 AS SELECT pg_temp.rows11() saved;
\ir ../rollback/20261227110000_driver_pay_jobs_to_review.down.sql
DO $$ BEGIN
 ASSERT to_regprocedure('public.driver_pay_jobs_to_review(uuid)') IS NULL AND to_regprocedure('driver_pay.workspace_job(public.jobs)') IS NULL;
 ASSERT (SELECT saved=pg_temp.rows11() FROM dated11),'the dated list survives a rollback';
END $$;
\ir ../migrations/20261227110000_driver_pay_jobs_to_review.sql
DO $$ BEGIN ASSERT (SELECT saved=pg_temp.rows11() FROM dated11) AND pg_temp.waiting11(11) IS NOT NULL,'applied again'; END $$;
\echo PASS: DRIVER PAY 11 JOBS WAITING FOR REVIEW WHATEVER THEIR DATE

\ir ../migrations/20261227160000_driver_pay_job_refresh.sql
do $$ begin
 assert not has_function_privilege('anon','public.driver_pay_workspace_job(uuid,uuid,uuid)','execute');
end $$;
set local role authenticated;
select pg_temp.as_user('d0900000-0000-0000-0000-0000000000d1');
select pg_temp.denied('select public.driver_pay_workspace_job(pg_temp.o9(),pg_temp.job9(3),gen_random_uuid())','DRIVER_PAY_ADMIN_ONLY');
select pg_temp.as_user('d0300000-0000-0000-0000-0000000000a1');
do $$ declare j jsonb; run uuid; begin
 select x into strict j from jsonb_array_elements(pg_temp.rows11()) x where x->>'id'=pg_temp.job9(3)::text;
 run:=(j->>'run_id')::uuid;
 assert public.driver_pay_workspace_job(pg_temp.o9(),pg_temp.job9(3),run)=j,'same projection';
 assert public.driver_pay_workspace_job(pg_temp.o9(),pg_temp.job9(3),gen_random_uuid()) is null,'stale run';
end $$;
reset role;
\ir ../rollback/20261227160000_driver_pay_job_refresh.down.sql
\ir ../migrations/20261227160000_driver_pay_job_refresh.sql
\echo PASS: SINGLE JOB REFRESH
