-- Jobs already paid in full outside Axentra stay out of settlements. Invoked only from the disposable,
-- rolled-back earnings suite, after 11, with its own driver and two closed weeks.
-- The checks themselves are in 12_paid_outside_checks and run twice: here with the rule alone, and again
-- after batch 14 with a new driver, because batches 11 to 14 replace most of the functions that hold the rule.
SET LOCAL pay_test.run='0';
-- These helpers call functions that the migration below adds.
SET LOCAL check_function_bodies=off;
CREATE FUNCTION pg_temp.d12() RETURNS uuid LANGUAGE sql STABLE AS $$SELECT ('d120000'||current_setting('pay_test.run')||'-0000-0000-0000-00000000dd12')::uuid$$;
CREATE FUNCTION pg_temp.user12() RETURNS uuid LANGUAGE sql STABLE AS $$SELECT ('d120000'||current_setting('pay_test.run')||'-0000-0000-0000-0000000000d1')::uuid$$;
CREATE FUNCTION pg_temp.job12(n integer) RETURNS uuid LANGUAGE sql STABLE AS $$SELECT ('d120000'||current_setting('pay_test.run')||'-0000-0000-0000-0000000010'||lpad(n::text,2,'0'))::uuid$$;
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

\ir driver_pay_12_paid_outside_checks.sql
\echo PASS: DRIVER PAY 12 JOBS ALREADY PAID OUTSIDE AXENTRA
