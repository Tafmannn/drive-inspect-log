-- Batch 14: the to-do list, drafts and profitability on a long history.
-- Invoked only from the disposable, rolled-back earnings suite, after batch 13's drivers.
RESET ROLE;
-- Everything here was written in this transaction, so gather the statistics a live database would have.
ANALYZE public.jobs,public.inspections,public.photos,public.evidence_items,public.expenses,public.expense_receipts,driver_pay.job_segments,driver_pay.segment_assignments,driver_pay.agreement_versions,
 driver_pay.work_records,driver_pay.evidence_approvals,driver_pay.earning_events,driver_pay.expense_approvals,driver_pay.locked_settlements,driver_pay.locked_settlement_lines,driver_pay.settlement_periods,driver_pay.settlement_drafts;
-- Batch 12's answers first, to compare with batch 14's on the same records.
CREATE FUNCTION pg_temp.all14() RETURNS jsonb LANGUAGE sql AS $$
 SELECT jsonb_build_object(
  'inbox',(SELECT jsonb_agg(x ORDER BY o) FROM public.driver_pay_review_inbox(pg_temp.o9()) WITH ORDINALITY t(x,o)),
  'jobs',(SELECT jsonb_agg(x ORDER BY o) FROM public.driver_pay_workspace_jobs(pg_temp.o9(),current_date-60,current_date) WITH ORDINALITY t(x,o)),
  'waiting',(SELECT jsonb_agg(x ORDER BY o) FROM public.driver_pay_jobs_to_review(pg_temp.o9()) WITH ORDINALITY t(x,o)),
  'one_day',(SELECT jsonb_agg(x ORDER BY o) FROM public.driver_pay_workspace_jobs(pg_temp.o9(),pg_temp.m13(),pg_temp.m13()) WITH ORDINALITY t(x,o)),
  'profit',public.driver_pay_profitability(pg_temp.o9(),current_date-60,current_date),
  'profit_week',public.driver_pay_profitability(pg_temp.o9(),pg_temp.m13(),pg_temp.m13()+6)) $$;
CREATE FUNCTION pg_temp.deep14() RETURNS jsonb LANGUAGE sql AS $$
 SELECT jsonb_build_object(
  'drafts',(SELECT jsonb_object_agg(d.id||w::text,driver_pay.draft_candidate(d.org_id,d.id,'weekly',w)) FROM driver_pay.effective_cutoffs c JOIN public.driver_profiles d ON d.id=c.driver_profile_id CROSS JOIN (VALUES(pg_temp.m13()),(pg_temp.m13()-7)) t(w)
   WHERE d.org_id=pg_temp.o9() AND c.starts_on<w+7 AND NOT EXISTS(SELECT 1 FROM driver_pay.settlement_periods q WHERE q.driver_profile_id=d.id AND q.starts_on<w+7 AND w<q.ends_before AND NOT(q.cycle='weekly' AND q.starts_on=w))),
  'lines',(SELECT jsonb_agg(to_jsonb(l) ORDER BY to_jsonb(l)::text) FROM driver_pay.scoped_lines(pg_temp.o9(),current_date-60,current_date,NULL) l),
  'expenses',(SELECT jsonb_object_agg(a.id,driver_pay.expense_eligibility(a)) FROM driver_pay.expense_approvals a)) $$;
GRANT EXECUTE ON FUNCTION pg_temp.all14(),pg_temp.deep14() TO PUBLIC;
CREATE TEMP TABLE was14(what text PRIMARY KEY,v jsonb); GRANT ALL ON was14 TO PUBLIC;
INSERT INTO was14 VALUES('deep',pg_temp.deep14());
SET LOCAL ROLE authenticated;
SELECT pg_temp.as_user('d0300000-0000-0000-0000-0000000000f1');
INSERT INTO was14 VALUES('all',pg_temp.all14());
RESET ROLE;
\ir ../migrations/20261227170000_driver_pay_14_long_history.sql
DO $$ DECLARE was jsonb:=(SELECT v FROM was14 WHERE what='deep'); BEGIN
 ASSERT (SELECT count(*) FROM jsonb_object_keys(was->'drafts'))>5 AND jsonb_array_length(was->'lines')>5 AND (SELECT count(*) FROM jsonb_object_keys(was->'expenses'))>1,format('nothing to compare: %s drafts, %s lines, %s expenses',(SELECT count(*) FROM jsonb_object_keys(was->'drafts')),jsonb_array_length(was->'lines'),(SELECT count(*) FROM jsonb_object_keys(was->'expenses')));
 ASSERT pg_temp.deep14()=was,'drafts, profitability lines or expense checks changed';
END $$;
SET LOCAL ROLE authenticated;
SELECT pg_temp.as_user('d0300000-0000-0000-0000-0000000000f1');
DO $$ DECLARE was jsonb:=(SELECT v FROM was14 WHERE what='all'); BEGIN
 ASSERT jsonb_array_length(was->'inbox')>5 AND jsonb_array_length(was->'jobs')>20 AND jsonb_array_length(was->'waiting')>2;
 ASSERT pg_temp.all14()=was,'a screen changed';
 ASSERT (SELECT jsonb_agg(x ORDER BY n,o) FROM generate_series(0,jsonb_array_length(was->'waiting')) n CROSS JOIN LATERAL public.driver_pay_jobs_to_review(pg_temp.o9(),1,n) WITH ORDINALITY t(x,o))=was->'waiting','jobs to review a page at a time';
END $$;
RESET ROLE;
-- Jobs found by index are every job with anything on those days: compare with reading every job.
DO $$ DECLARE a date; b date; BEGIN
 FOR a,b IN SELECT current_date-x,current_date-x+n FROM generate_series(0,40) x,(VALUES(0),(6)) t(n) LOOP
  ASSERT NOT EXISTS(SELECT 1 FROM public.jobs j WHERE j.org_id=pg_temp.o9() AND (j.job_date BETWEEN a AND b OR driver_pay.service_day(j) BETWEEN a AND b
    OR EXISTS(SELECT 1 FROM public.inspections i WHERE i.job_id=j.id AND i.archived_at IS NULL AND (i.inspected_at AT TIME ZONE 'Europe/London')::date BETWEEN a AND b)
    OR EXISTS(SELECT 1 FROM public.job_aborts i WHERE i.job_id=j.id AND i.reopened_at IS NULL AND (i.confirmed_at AT TIME ZONE 'Europe/London')::date BETWEEN a AND b)
    OR EXISTS(SELECT 1 FROM public.evidence_items i WHERE i.job_id=j.id AND i.archived_at IS NULL AND i.category='document' AND (i.captured_at AT TIME ZONE 'Europe/London')::date BETWEEN a AND b))
   AND j.id NOT IN (SELECT driver_pay.touched_jobs(pg_temp.o9(),a,b))),a::text;
 END LOOP;
END $$;

-- Pay driver 1 in full. Driver 2 is still owed.
CREATE FUNCTION pg_temp.set14(n integer) RETURNS uuid LANGUAGE sql SECURITY DEFINER AS $$SELECT id FROM driver_pay.locked_settlements WHERE driver_profile_id=pg_temp.d13(n)$$;
CREATE FUNCTION pg_temp.todo14(n integer) RETURNS text LANGUAGE sql AS $$SELECT string_agg(x->>'code',',' ORDER BY x->>'code') FROM public.driver_pay_review_inbox(pg_temp.o9()) x WHERE x->>'driver_profile_id'=pg_temp.d13(n)::text AND x->>'kind'='settlement'$$;
CREATE FUNCTION pg_temp.waits14(n integer) RETURNS boolean LANGUAGE sql AS $$SELECT EXISTS(SELECT 1 FROM public.driver_pay_jobs_to_review(pg_temp.o9()) x WHERE x->>'id'=pg_temp.job13(n,2)::text)$$;
GRANT EXECUTE ON FUNCTION pg_temp.set14(integer),pg_temp.todo14(integer),pg_temp.waits14(integer) TO PUBLIC;
SET LOCAL ROLE authenticated;
SELECT pg_temp.as_user('d0300000-0000-0000-0000-0000000000f1');
SELECT public.driver_pay_record_payment(pg_temp.o9(),pg_temp.d13(1),'GBP',2::smallint,'15000',current_date,'PAID14',jsonb_build_array(jsonb_build_object('settlement_id',pg_temp.set14(1),'amount_minor','15000')),false,false,'Verified synthetic transfer',gen_random_uuid());
TRUNCATE was14;
INSERT INTO was14 SELECT k,pg_temp.all14()->k FROM unnest(ARRAY['inbox','waiting']) k;
DO $$ BEGIN ASSERT pg_temp.todo14(1) IS NULL AND pg_temp.todo14(2)='payment_outstanding'; END $$;
RESET ROLE;
DO $$ DECLARE n integer:=0; k integer; BEGIN
 LOOP k:=driver_pay.refresh_evidence_checks(now(),7); EXIT WHEN k=0; ASSERT k<=7; n:=n+k; ASSERT n<5000,'never finishes'; END LOOP;
 ASSERT n>5 AND n=(SELECT count(*) FROM driver_pay.evidence_checks),'each checked once';
 -- Only fully paid pay is stored, with exactly what the live check says.
 ASSERT EXISTS(SELECT 1 FROM driver_pay.evidence_checks WHERE source_id=pg_temp.set14(1) AND clear) AND NOT EXISTS(SELECT 1 FROM driver_pay.evidence_checks WHERE source_id=pg_temp.set14(2));
 ASSERT NOT EXISTS(SELECT 1 FROM driver_pay.evidence_checks k WHERE k.kind='settlement' AND k.clear=driver_pay.unreversed_hold(k.source_id));
 ASSERT NOT EXISTS(SELECT 1 FROM driver_pay.evidence_checks k WHERE k.kind='segment' AND k.clear<>driver_pay.segment_clear(k.source_id));
 ASSERT driver_pay.refresh_evidence_checks(now()-interval '2 hours',50)=0,'nothing is due again yet';
END $$;
SET LOCAL ROLE authenticated;
SELECT pg_temp.as_user('d0300000-0000-0000-0000-0000000000f1');
DO $$ BEGIN ASSERT pg_temp.all14()->'inbox'=(SELECT v FROM was14 WHERE what='inbox'),'stored checks changed the to-do list';
 ASSERT pg_temp.all14()->'waiting'=(SELECT v FROM was14 WHERE what='waiting'),'stored checks changed the jobs to review'; END $$;
RESET ROLE;
-- Evidence behind both settlements changes.
UPDATE public.photos SET url=url||'?changed' WHERE job_id IN (pg_temp.job13(1,2),pg_temp.job13(2,2));
SET LOCAL ROLE authenticated;
DO $$ BEGIN
 ASSERT pg_temp.todo14(2)='locked_source_hold','owed pay must be checked live';
 ASSERT pg_temp.todo14(1) IS NULL ,'paid pay waits for its next check';
 -- Jobs to review: recent work paid by the day is checked live. Work in locked pay uses its last check.
 ASSERT pg_temp.waits14(1) AND NOT pg_temp.waits14(2),format('jobs to review: %s %s',pg_temp.waits14(1),pg_temp.waits14(2));
 -- Opening the settlement never uses the stored result.
 ASSERT (SELECT (x->>'has_hold')::boolean FROM public.driver_pay_list_locked_settlements(pg_temp.o9(),pg_temp.d13(1)) x),'settlement must be live';
END $$;
RESET ROLE;
UPDATE driver_pay.evidence_checks SET checked_at=now()-interval '3 hours';
DO $$ BEGIN PERFORM driver_pay.refresh_evidence_checks(now()-interval '2 hours',100000); END $$;
SET LOCAL ROLE authenticated;
DO $$ BEGIN ASSERT pg_temp.todo14(1)='locked_source_hold' AND pg_temp.waits14(1) AND pg_temp.waits14(2),'the next check finds it'; END $$;
RESET ROLE;
-- Once it is put right, the list says so at once: a result that is not clear is never trusted.
UPDATE public.photos SET url=replace(url,'?changed','') WHERE job_id IN (pg_temp.job13(1,2),pg_temp.job13(2,2));
SET LOCAL ROLE authenticated;
DO $$ BEGIN ASSERT pg_temp.todo14(1) IS NULL AND pg_temp.todo14(2)='payment_outstanding' AND NOT pg_temp.waits14(1) AND NOT pg_temp.waits14(2); END $$;
RESET ROLE;
-- A check that has stopped is reported, and only for this organisation.
UPDATE driver_pay.evidence_checks SET checked_at=now()-interval '25 hours' WHERE source_id=pg_temp.set14(1);
SET LOCAL ROLE authenticated;
DO $$ BEGIN ASSERT (SELECT count(*) FROM public.driver_pay_review_inbox(pg_temp.o9()) x WHERE x->>'kind'='check' AND x->>'code'='paid_work_check_delayed' AND x->>'driver_profile_id' IS NULL)=1; END $$;
RESET ROLE;
DO $$ BEGIN PERFORM driver_pay.refresh_evidence_checks(now()-interval '2 hours',50); END $$;
SET LOCAL ROLE authenticated;
DO $$ BEGIN ASSERT NOT EXISTS(SELECT 1 FROM public.driver_pay_review_inbox(pg_temp.o9()) x WHERE x->>'kind'='check'); END $$;
RESET ROLE;
-- A check that fails is stored as not clear, so the list looks for itself. A check left behind by a removed settlement goes.
INSERT INTO driver_pay.evidence_checks VALUES(pg_temp.o9(),'settlement',gen_random_uuid(),true,now()-interval '9 hours');
DO $$ BEGIN PERFORM driver_pay.refresh_evidence_checks(now()-interval '2 hours',50);
 ASSERT NOT EXISTS(SELECT 1 FROM driver_pay.evidence_checks k WHERE k.kind='settlement' AND NOT EXISTS(SELECT 1 FROM driver_pay.locked_settlements s WHERE s.id=k.source_id)); END $$;

-- Automatic drafts: every driver who is due, once each, and then it stops.
INSERT INTO driver_pay.automation_settings(org_id,driver_profile_id,revision,enabled,cycle,first_starts_on,overdue_days,reason,request_id,configured_by)
 SELECT pg_temp.o9(),pg_temp.d13(n),1,true,'weekly',pg_temp.m13(),7,'Synthetic',gen_random_uuid(),'d0300000-0000-0000-0000-0000000000f1' FROM generate_series(1,9) n;
DO $$ DECLARE s text; n integer:=0; began timestamptz:=clock_timestamp(); BEGIN
 LOOP s:=driver_pay.prepare_next_draft(began); EXIT WHEN s IS NULL; n:=n+1; ASSERT n<100,'never finishes'; END LOOP;
 ASSERT n=(SELECT count(*) FROM (SELECT DISTINCT ON(org_id,driver_profile_id) enabled FROM driver_pay.automation_settings ORDER BY org_id,driver_profile_id,revision DESC) x WHERE enabled) AND n>=9,n::text;
 -- Driver 6 was the only one without a draft for the week. The others already had a settlement or draft.
 ASSERT EXISTS(SELECT 1 FROM driver_pay.settlement_drafts d JOIN driver_pay.settlement_periods p ON p.id=d.period_id WHERE p.driver_profile_id=pg_temp.d13(6) AND d.created_by IS NULL);
 ASSERT driver_pay.run_draft_scheduler()=0;
END $$;
-- Switched off, nothing runs and nothing is recorded.
CREATE TEMP TABLE off14 AS SELECT (SELECT max(checked_at) FROM driver_pay.evidence_checks) c,(SELECT max(checked_at) FROM driver_pay.automation_health) h;
UPDATE public.app_settings SET value='false' WHERE key='DRIVER_PAY_ENABLED';
DO $$ BEGIN
 ASSERT driver_pay.prepare_next_draft(clock_timestamp()+interval '1 day') IS NULL AND driver_pay.refresh_evidence_checks(clock_timestamp()+interval '1 day',50)=0;
 ASSERT (SELECT c=(SELECT max(checked_at) FROM driver_pay.evidence_checks) AND h=(SELECT max(checked_at) FROM driver_pay.automation_health) FROM off14);
END $$;
UPDATE public.app_settings SET value='true' WHERE key='DRIVER_PAY_ENABLED';

-- Profitability takes 10,000 jobs, and refuses one more.
SET LOCAL session_replication_role=replica;
INSERT INTO public.jobs SELECT (jsonb_populate_record(j,jsonb_build_object('id',gen_random_uuid(),'current_run_id',gen_random_uuid(),'driver_id',NULL,'job_date',current_date-300,'completed_at',NULL,'status','assigned','external_job_number',NULL,'job_number','X14-'||n))).* FROM public.jobs j,generate_series(1,10000) n WHERE j.id=pg_temp.job13(1,1);
SET LOCAL session_replication_role=origin;
SET LOCAL ROLE authenticated;
DO $$ BEGIN PERFORM public.driver_pay_profitability(pg_temp.o9(),current_date-300,current_date-300); END $$;
RESET ROLE;
SET LOCAL session_replication_role=replica;
INSERT INTO public.jobs SELECT (jsonb_populate_record(j,jsonb_build_object('id',gen_random_uuid(),'current_run_id',gen_random_uuid(),'driver_id',NULL,'job_date',current_date-300,'completed_at',NULL,'status','assigned','external_job_number',NULL,'job_number','X14-0'))).* FROM public.jobs j WHERE j.id=pg_temp.job13(1,1);
SET LOCAL session_replication_role=origin;
SET LOCAL ROLE authenticated;
SELECT pg_temp.denied('SELECT public.driver_pay_profitability(pg_temp.o9(),current_date-300,current_date-300)','DRIVER_PAY_NARROW_PROFITABILITY_RANGE');
SELECT pg_temp.as_user('d0300000-0000-0000-0000-0000000000b1');
SELECT pg_temp.denied('SELECT public.driver_pay_review_inbox(pg_temp.o9())','DRIVER_PAY_ORGANISATION_NOT_FOUND');
SELECT pg_temp.denied('SELECT public.driver_pay_jobs_to_review(pg_temp.o9(),1,0)','DRIVER_PAY_ORGANISATION_NOT_FOUND');
RESET ROLE;
DO $$ DECLARE f text; r text; BEGIN
 FOREACH r IN ARRAY ARRAY['anon','authenticated','service_role'] LOOP
  FOREACH f IN ARRAY ARRAY['driver_pay.touched_jobs(uuid,date,date)','driver_pay.segment_clear(uuid)','driver_pay.refresh_evidence_checks(timestamptz,integer)','driver_pay.prepare_next_draft(timestamptz)','driver_pay.run_scheduled_drafts()','driver_pay.run_evidence_checks()'] LOOP
   ASSERT NOT has_function_privilege(r,f,'EXECUTE'),r||' '||f;
  END LOOP;
  ASSERT NOT has_table_privilege(r,'driver_pay.evidence_checks','SELECT,INSERT,UPDATE,DELETE'),r;
 END LOOP;
 ASSERT has_function_privilege('authenticated','public.driver_pay_jobs_to_review(uuid,integer,integer)','EXECUTE') AND NOT has_function_privilege('anon','public.driver_pay_jobs_to_review(uuid,integer,integer)','EXECUTE') AND to_regprocedure('public.driver_pay_jobs_to_review(uuid)') IS NULL;
 ASSERT (SELECT relrowsecurity FROM pg_class WHERE oid='driver_pay.evidence_checks'::regclass);
 ASSERT (SELECT array_agg(jobname||' '||command ORDER BY jobname) FROM cron.job WHERE jobname IN ('driver-pay-draft-scheduler','driver-pay-evidence-checks'))
  =ARRAY['driver-pay-draft-scheduler CALL driver_pay.run_scheduled_drafts();','driver-pay-evidence-checks CALL driver_pay.run_evidence_checks();'];
END $$;
\echo PASS: DRIVER PAY LONG HISTORY, BACKGROUND CHECKS AND SCHEDULED DRAFTS
