-- Jobs already paid in full outside Axentra stay out of settlements. Invoked only from the disposable,
-- rolled-back earnings suite, after 11, with its own driver and two closed weeks.
-- These helpers call functions that the migration below adds.
SET LOCAL check_function_bodies=off;
CREATE FUNCTION pg_temp.d12() RETURNS uuid LANGUAGE sql IMMUTABLE AS $$SELECT 'd1200000-0000-0000-0000-00000000dd12'::uuid$$;
CREATE FUNCTION pg_temp.job12(n integer) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$SELECT ('d1200000-0000-0000-0000-0000000010'||lpad(n::text,2,'0'))::uuid$$;
CREATE FUNCTION pg_temp.week12(n integer) RETURNS date LANGUAGE sql STABLE AS $$SELECT date_trunc('week',current_date::timestamp)::date-7*n$$;
CREATE FUNCTION pg_temp.seg12(n integer) RETURNS uuid LANGUAGE sql SECURITY DEFINER AS $$SELECT id FROM driver_pay.job_segments WHERE job_id=pg_temp.job12(n) ORDER BY segment_no LIMIT 1$$;
-- An item as the screen sends it: with the amount shown, or without one.
CREATE FUNCTION pg_temp.item12(n integer) RETURNS jsonb LANGUAGE sql AS $$
 SELECT jsonb_build_object('segment',x->>'segment','fingerprint',x->>'fingerprint','amount',x->'amount') FROM public.driver_pay_standard_review(pg_temp.o9(),pg_temp.d12(),ARRAY[pg_temp.seg12(n)]) x WHERE x->>'issue' IS NULL $$;
CREATE FUNCTION pg_temp.bare12(n integer) RETURNS jsonb LANGUAGE sql AS $$SELECT jsonb_build_object('segment',pg_temp.seg12(n))$$;
CREATE FUNCTION pg_temp.mark12(p_items jsonb,p_req uuid DEFAULT gen_random_uuid(),p_on date DEFAULT current_date,p_method text DEFAULT 'cash',p_reason text DEFAULT 'Cash in November') RETURNS jsonb LANGUAGE sql AS $$
 SELECT public.driver_pay_mark_paid_outside(pg_temp.o9(),pg_temp.d12(),p_items,p_on,p_method,p_reason,p_req) $$;
CREATE FUNCTION pg_temp.draft12(n integer) RETURNS jsonb LANGUAGE sql AS $$SELECT public.driver_pay_review_settlement_draft(pg_temp.o9(),pg_temp.d12(),'weekly',pg_temp.week12(n))$$;
CREATE FUNCTION pg_temp.waits12(n integer) RETURNS boolean LANGUAGE sql AS $$SELECT EXISTS(SELECT 1 FROM public.driver_pay_jobs_to_review(pg_temp.o9()) x WHERE x->>'id'=pg_temp.job12(n)::text)$$;
CREATE FUNCTION pg_temp.todo12(n integer) RETURNS boolean LANGUAGE sql AS $$SELECT EXISTS(SELECT 1 FROM public.driver_pay_review_inbox(pg_temp.o9()) x WHERE x->>'source_id' IN (pg_temp.job12(n)::text,pg_temp.seg12(n)::text))$$;
CREATE FUNCTION pg_temp.earned12(n integer) RETURNS jsonb LANGUAGE sql AS $$SELECT x FROM public.driver_pay_list_earnings(pg_temp.o9(),pg_temp.d12()) x WHERE x->>'segment_id'=pg_temp.seg12(n)::text AND x->>'event_kind'='segment'$$;
CREATE FUNCTION pg_temp.marked12(n integer) RETURNS jsonb LANGUAGE sql AS $$SELECT x FROM public.driver_pay_list_paid_outside(pg_temp.o9()) x WHERE x->>'job_id'=pg_temp.job12(n)::text$$;
DO $$ DECLARE f record; BEGIN FOR f IN SELECT oid::regprocedure sig FROM pg_proc WHERE pronamespace=pg_my_temp_schema() AND proname ~ '12$' LOOP EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO PUBLIC',f.sig); END LOOP; END $$;
RESET check_function_bodies;

-- The migration, twice, and its rollback leave every function they edit exactly as it was.
CREATE FUNCTION pg_temp.defs12() RETURNS jsonb LANGUAGE sql AS $$SELECT jsonb_object_agg(f,pg_get_functiondef(f::regprocedure)) FROM unnest(ARRAY['driver_pay.draft_sources(uuid,uuid,date)',
 'driver_pay.draft_candidate(uuid,uuid,text,date)','driver_pay.final_candidate(uuid,uuid,date)','public.driver_pay_review_inbox(uuid)','public.driver_pay_jobs_to_review(uuid)','public.driver_pay_list_earnings(uuid,uuid)']) f$$;
SELECT pg_temp.as_user((SELECT id::text FROM super9));
CREATE TEMP TABLE before12 AS SELECT pg_temp.defs12() defs,public.driver_pay_review_settlement_draft(pg_temp.o9(),pg_temp.d9(),'weekly',date_trunc('week',(current_date-10)::timestamp)::date) draft;
\ir ../migrations/20261227183000_driver_pay_paid_outside.sql
CREATE TEMP TABLE after12 AS SELECT pg_temp.defs12() defs;
\ir ../migrations/20261227183000_driver_pay_paid_outside.sql
DO $$ BEGIN
 ASSERT (SELECT defs=pg_temp.defs12() FROM after12),'a second run changes nothing';
 ASSERT (SELECT draft=public.driver_pay_review_settlement_draft(pg_temp.o9(),pg_temp.d9(),'weekly',date_trunc('week',(current_date-10)::timestamp)::date) FROM before12),'existing drafts keep their fingerprint';
END $$;
\ir ../rollback/20261227183000_driver_pay_paid_outside.down.sql
DO $$ BEGIN ASSERT (SELECT defs=pg_temp.defs12() FROM before12) AND to_regclass('driver_pay.paid_outside_entries') IS NULL,'rollback restores every function'; END $$;
\ir ../migrations/20261227183000_driver_pay_paid_outside.sql
DO $$ BEGIN
 ASSERT NOT has_function_privilege('anon','public.driver_pay_mark_paid_outside(uuid,uuid,jsonb,date,text,text,uuid)','EXECUTE');
 ASSERT NOT has_function_privilege('anon','public.driver_pay_undo_paid_outside(uuid,uuid,text,uuid)','EXECUTE') AND NOT has_function_privilege('anon','public.driver_pay_list_paid_outside(uuid)','EXECUTE');
 ASSERT NOT has_function_privilege('authenticated','driver_pay.paid_outside(uuid,uuid)','EXECUTE') AND NOT has_table_privilege('authenticated','driver_pay.paid_outside_entries','SELECT');
END $$;

-- Week 3: job 1 standard, 2 without delivery signatures, 3 standard, 6 split. Week 2: 4 and 5 standard. Job 7 is paid by the day.
INSERT INTO auth.users(id,email) VALUES('d1200000-0000-0000-0000-0000000000d1','12-driver@example.test');
INSERT INTO public.user_profiles(auth_user_id,org_id,role,account_status,email) VALUES('d1200000-0000-0000-0000-0000000000d1',pg_temp.o9(),'driver','active','12-driver@example.test')
 ON CONFLICT(auth_user_id) DO UPDATE SET org_id=excluded.org_id,role=excluded.role,account_status=excluded.account_status;
INSERT INTO public.driver_profiles(id,user_id,org_id,full_name) VALUES(pg_temp.d12(),'d1200000-0000-0000-0000-0000000000d1',pg_temp.o9(),'Paid Already');
SELECT pg_temp.done9(pg_temp.job12(n),current_date-CASE WHEN n IN (4,5) THEN pg_temp.week12(2) WHEN n=7 THEN pg_temp.week12(5) ELSE pg_temp.week12(3) END-1) FROM generate_series(1,7) n;
UPDATE public.jobs SET driver_id=pg_temp.d12() WHERE id IN (SELECT pg_temp.job12(n) FROM generate_series(1,7) n);
-- Older deliveries could be finished unsigned. A trigger stops that now, so step around it.
SET LOCAL session_replication_role=replica;
UPDATE public.inspections SET driver_signature_url=NULL,customer_signature_url=NULL WHERE job_id=pg_temp.job12(2) AND type='delivery';
RESET session_replication_role;
SET LOCAL ROLE authenticated;
SELECT pg_temp.as_user((SELECT id::text FROM super9));
DO $$ DECLARE n integer; terms jsonb:=jsonb_build_object('schema_version',1,'base_stack','single','rounding','half_up_per_component','partial_day','full_day','hourly_breaks','approved_net_hours','abort',jsonb_build_object('mode','fixed','rate','10'),
  'expense_policy',jsonb_build_object('allowed_categories',jsonb_build_array('Fuel'),'receipt_required',true)); BEGIN
 PERFORM public.driver_pay_activate_agreement_version(pg_temp.o9(),pg_temp.d12(),(pg_temp.week12(6)::timestamp AT TIME ZONE 'Europe/London'),'Signed 12','GBP',2::smallint,'none',0,'weekly',
  terms||jsonb_build_object('components',jsonb_build_array(jsonb_build_object('kind','per_day','unit','day','rate','100'))),'Test 12',gen_random_uuid());
 PERFORM public.driver_pay_activate_agreement_version(pg_temp.o9(),pg_temp.d12(),(pg_temp.week12(4)::timestamp AT TIME ZONE 'Europe/London'),'Signed 12','GBP',2::smallint,'none',0,'weekly',
  terms||jsonb_build_object('components',jsonb_build_array(jsonb_build_object('kind','per_mile','unit','mile','rate','0.40'))),'Test 12',gen_random_uuid());
 FOR n IN 1..7 LOOP
  PERFORM public.driver_pay_plan_job_segments(pg_temp.o9(),pg_temp.job12(n),(SELECT current_run_id FROM public.jobs WHERE id=pg_temp.job12(n)),'Backdated pay',gen_random_uuid(),NULL);
 END LOOP;
 PERFORM public.driver_pay_set_pilot_cutoff(pg_temp.o9(),pg_temp.d12(),pg_temp.week12(3),'Ref','Reason',gen_random_uuid());
END $$;
RESET ROLE;
-- A second leg, added directly: the app only splits a job before it starts.
INSERT INTO driver_pay.job_segments SELECT (jsonb_populate_record(s,jsonb_build_object('id',gen_random_uuid(),'segment_no',2,'request_id',gen_random_uuid()))).* FROM driver_pay.job_segments s WHERE s.job_id=pg_temp.job12(6);
SET LOCAL ROLE authenticated;

-- Who may do this, and what is refused.
SELECT pg_temp.as_user('d1200000-0000-0000-0000-0000000000d1');
SELECT pg_temp.denied('SELECT pg_temp.mark12(jsonb_build_array(pg_temp.bare12(1)))','DRIVER_PAY_ADMIN_ONLY');
SELECT pg_temp.denied('SELECT public.driver_pay_list_paid_outside(pg_temp.o9())','DRIVER_PAY_ADMIN_ONLY');
SELECT pg_temp.denied('SELECT public.driver_pay_undo_paid_outside(pg_temp.o9(),gen_random_uuid(),''Undo it'',gen_random_uuid())','DRIVER_PAY_ADMIN_ONLY');
SELECT pg_temp.as_user('d0300000-0000-0000-0000-0000000000b1');
SELECT pg_temp.denied('SELECT pg_temp.mark12(jsonb_build_array(pg_temp.bare12(1)))','DRIVER_PAY_ORGANISATION_NOT_FOUND');
SELECT pg_temp.as_user('d0300000-0000-0000-0000-0000000000a1');
SELECT pg_temp.denied('SELECT pg_temp.mark12(jsonb_build_array(pg_temp.bare12(1)),p_on=>current_date+2)','DRIVER_PAY_PAID_OUTSIDE_INVALID');
SELECT pg_temp.denied('SELECT pg_temp.mark12(jsonb_build_array(pg_temp.bare12(1)),p_on=>NULL)','DRIVER_PAY_PAID_OUTSIDE_INVALID');
SELECT pg_temp.denied('SELECT pg_temp.mark12(jsonb_build_array(pg_temp.bare12(1)),p_method=>''card'')','DRIVER_PAY_PAID_OUTSIDE_INVALID');
SELECT pg_temp.denied('SELECT pg_temp.mark12(jsonb_build_array(pg_temp.bare12(1)),p_reason=>'' ok '')','DRIVER_PAY_PAID_OUTSIDE_INVALID');
SELECT pg_temp.denied('SELECT pg_temp.mark12(''[]'')','DRIVER_PAY_PAID_OUTSIDE_INVALID');
SELECT pg_temp.denied('SELECT pg_temp.mark12(jsonb_build_array(pg_temp.bare12(1),pg_temp.bare12(1)))','DRIVER_PAY_DUPLICATE_SEGMENT');
SELECT pg_temp.denied('SELECT pg_temp.mark12(jsonb_build_array(pg_temp.bare12(6)))','DRIVER_PAY_PAID_OUTSIDE_SPLIT');
SELECT pg_temp.denied('SELECT pg_temp.mark12(jsonb_build_array(pg_temp.bare12(7)))','DRIVER_PAY_PAID_OUTSIDE_TERMS');
SELECT pg_temp.denied('SELECT public.driver_pay_mark_paid_outside(pg_temp.o9(),pg_temp.d9(),jsonb_build_array(pg_temp.bare12(1)),current_date,''cash'',''Wrong driver'',gen_random_uuid())','DRIVER_PAY_BATCH_CHANGED');
SELECT pg_temp.denied('SELECT pg_temp.mark12(jsonb_build_array(pg_temp.bare12(2),jsonb_set(pg_temp.item12(1),''{amount,gross_minor}'',''"9999"'')))','DRIVER_PAY_BATCH_CHANGED');
RESET ROLE;
-- An earlier test closed the accounts for these weeks. Reopen them here.
SET LOCAL session_replication_role=replica;
DELETE FROM driver_pay.finance_closes WHERE org_id=pg_temp.o9();
RESET session_replication_role;
-- The split and day-rate jobs have done their part.
UPDATE public.jobs SET is_hidden=true WHERE id IN (pg_temp.job12(6),pg_temp.job12(7));
SET LOCAL ROLE authenticated;

DO $$ DECLARE req uuid:=gen_random_uuid(); items jsonb; first jsonb; d jsonb; n integer; costs jsonb; BEGIN
 ASSERT NOT EXISTS(SELECT 1 FROM public.driver_pay_list_paid_outside(pg_temp.o9())),'a refused batch marks nothing';
 FOR n IN 1..5 LOOP ASSERT pg_temp.waits12(n) AND pg_temp.todo12(n),'waiting: '||n; END LOOP;
 ASSERT pg_temp.item12(2) IS NULL,'fixture: no signatures';
 PERFORM public.driver_pay_approve_standard(pg_temp.o9(),pg_temp.d12(),jsonb_build_array(pg_temp.item12(3)),'Handover checked',gen_random_uuid());
 ASSERT jsonb_array_length(pg_temp.draft12(3)->'exceptions')=2,'jobs 1 and 2 hold up the week';
 -- Job 1 is approved in the same step. Job 2 can't be, and is marked without an amount.
 items:=jsonb_build_array(pg_temp.item12(1),pg_temp.bare12(2));
 first:=pg_temp.mark12(items,req,current_date-1);
 ASSERT first=pg_temp.mark12(items,req,current_date-1),'a retry returns the first answer';
 PERFORM pg_temp.denied(format('SELECT pg_temp.mark12(%L,%L,current_date)',items,req),'DRIVER_PAY_REQUEST_CONFLICT');
 PERFORM pg_temp.denied('SELECT pg_temp.mark12(jsonb_build_array(pg_temp.bare12(1)))','DRIVER_PAY_PAID_OUTSIDE_ALREADY');
 ASSERT (SELECT count(*) FROM public.driver_pay_list_paid_outside(pg_temp.o9()))=2;
 ASSERT pg_temp.marked12(1)->'amount'->>'gross_minor'='4010' AND pg_temp.marked12(1)->>'method'='cash' AND (pg_temp.marked12(1)->>'paid_on')::date=current_date-1,pg_temp.marked12(1)::text;
 ASSERT pg_temp.marked12(2)->'amount'='null'::jsonb,'an amount nobody approved is unknown, not nil';
 ASSERT NOT pg_temp.waits12(1) AND NOT pg_temp.waits12(2) AND NOT pg_temp.todo12(1) AND NOT pg_temp.todo12(2) AND pg_temp.waits12(4),'marked jobs leave both lists';
 ASSERT (pg_temp.earned12(1)->>'paid_outside')::boolean AND pg_temp.earned12(1)->>'eligibility'='payable' AND NOT (pg_temp.earned12(3)->>'paid_outside')::boolean,'the earning itself is unchanged';
 SELECT jsonb_object_agg(x->>'job_id',x) INTO costs FROM public.driver_pay_job_costs(ARRAY[pg_temp.job12(1),pg_temp.job12(2)]) x;
 ASSERT costs->pg_temp.job12(1)::text->>'remuneration_minor'='4010' AND jsonb_array_length(costs->pg_temp.job12(2)::text->'issues')>0,'job 1 still costs what it cost, and job 2 is still incomplete: '||costs::text;
 -- The week now settles job 3 alone.
 d:=pg_temp.draft12(3);
 ASSERT d->'exceptions'='[]'::jsonb AND jsonb_array_length(d->'items')=1 AND d->'totals'->0->>'gross_minor'='4010',d::text;
END $$;
-- An adjustment on a marked job follows it. It changes the recorded cost, not the settlement.
SELECT public.driver_pay_approve_adjustment(pg_temp.o9(),(pg_temp.earned12(1)->>'id')::uuid,'5.00','Topped up in cash','Paid 45.10 in all',gen_random_uuid());
SELECT pg_temp.as_user((SELECT id::text FROM super9));
DO $$ DECLARE d jsonb; s jsonb; f text; e uuid; req uuid:=gen_random_uuid(); undone jsonb; final jsonb; BEGIN
 ASSERT pg_temp.marked12(1)->'amount'->>'gross_minor'='4510','the amount paid includes the adjustment';
 ASSERT jsonb_array_length(pg_temp.draft12(3)->'items')=1,'and stays out of the week';
 PERFORM public.driver_pay_verify_opening_balance(pg_temp.o9(),pg_temp.d12(),'GBP',2::smallint,'0','Opening 12','Verified zero',gen_random_uuid());
 d:=public.driver_pay_prepare_settlement_draft(pg_temp.o9(),pg_temp.d12(),'weekly',pg_temp.week12(3),pg_temp.draft12(3)->>'fingerprint','Draft 12',gen_random_uuid());
 f:=public.driver_pay_review_settlement_lock(pg_temp.o9(),(d->>'id')::uuid)->>'fingerprint';
 s:=public.driver_pay_approve_settlement(pg_temp.o9(),(d->>'id')::uuid,f,false,'Settle 12',gen_random_uuid());
 ASSERT s->>'gross_minor'='4010','only job 3 is owed: '||s::text;
 PERFORM pg_temp.denied('SELECT pg_temp.mark12(jsonb_build_array(pg_temp.bare12(3)))','DRIVER_PAY_PAID_OUTSIDE_SETTLED');
 -- Pay approved earlier can be marked too.
 PERFORM public.driver_pay_approve_standard(pg_temp.o9(),pg_temp.d12(),jsonb_build_array(pg_temp.item12(4),pg_temp.item12(5)),'Handover checked',gen_random_uuid());
 ASSERT pg_temp.draft12(2)->'totals'->0->>'gross_minor'='8020';
 PERFORM pg_temp.mark12(jsonb_build_array(pg_temp.bare12(4)),p_method=>'bank');
 ASSERT pg_temp.draft12(2)->'totals'->0->>'gross_minor'='4010' AND pg_temp.draft12(2)->'exceptions'='[]'::jsonb,'job 4 has left the week: '||pg_temp.draft12(2)::text;
 final:=public.driver_pay_review_final_settlement(pg_temp.o9(),pg_temp.d12(),current_date-1);
 ASSERT final->'exceptions'='[]'::jsonb AND final->'totals'->0->>'gross_minor'='4010','a leaver is owed job 5 only: '||final::text;
 -- Undo, once, and only the newest mark.
 e:=(pg_temp.marked12(1)->>'id')::uuid;
 PERFORM pg_temp.denied(format('SELECT public.driver_pay_undo_paid_outside(pg_temp.o9(),%L,''no'',gen_random_uuid())',e),'DRIVER_PAY_REASON_REQUIRED');
 undone:=public.driver_pay_undo_paid_outside(pg_temp.o9(),e,'Marked by mistake',req);
 ASSERT undone=public.driver_pay_undo_paid_outside(pg_temp.o9(),e,'Marked by mistake',req),'a retry returns the first answer';
 PERFORM pg_temp.denied(format('SELECT public.driver_pay_undo_paid_outside(pg_temp.o9(),%L,''Undo again'',gen_random_uuid())',e),'DRIVER_PAY_PAID_OUTSIDE_CHANGED');
 -- Its own week is closed, so job 1 and its adjustment carry into the next settlement instead of being lost.
 d:=pg_temp.draft12(2);
 ASSERT pg_temp.marked12(1) IS NULL AND d->'exceptions'='[]'::jsonb AND d->'totals'->0->>'gross_minor'='8520','owed again: '||d::text;
 PERFORM public.driver_pay_undo_paid_outside(pg_temp.o9(),(pg_temp.marked12(2)->>'id')::uuid,'Marked by mistake',gen_random_uuid());
 ASSERT pg_temp.waits12(2) AND pg_temp.todo12(2),'waiting again';
 PERFORM pg_temp.mark12(jsonb_build_array(pg_temp.bare12(2)));
 ASSERT pg_temp.marked12(2) IS NOT NULL AND NOT pg_temp.waits12(2),'and can be marked again';
END $$;
RESET ROLE;
-- The mark holds only while the same driver has the job.
UPDATE public.jobs SET driver_id=pg_temp.d9() WHERE id=pg_temp.job12(2);
SET LOCAL ROLE authenticated;
DO $$ BEGIN ASSERT pg_temp.waits12(2) AND pg_temp.todo12(2),'a new driver has not been paid'; END $$;
RESET ROLE;
DO $$ BEGIN
 BEGIN UPDATE driver_pay.paid_outside_entries SET reason='Changed'; RAISE EXCEPTION 'History was changed'; EXCEPTION WHEN OTHERS THEN IF SQLERRM='History was changed' THEN RAISE; END IF; END;
END $$;
\echo PASS: DRIVER PAY 12 JOBS ALREADY PAID OUTSIDE AXENTRA
