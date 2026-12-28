-- Batch 16: approved pay not yet settled is listed whatever dates are chosen.
-- Invoked only from the disposable, rolled-back earnings suite, on every driver batches 9 to 15 left behind.
RESET ROLE;
CREATE FUNCTION pg_temp.list16(p_from date DEFAULT NULL,p_to date DEFAULT NULL,p_driver uuid DEFAULT NULL) RETURNS jsonb LANGUAGE sql AS $$
 SELECT coalesce(jsonb_agg(x ORDER BY o),'[]') FROM public.driver_pay_list_earnings(pg_temp.o9(),p_driver,p_from,p_to) WITH ORDINALITY t(x,o) $$;
GRANT EXECUTE ON FUNCTION pg_temp.list16(date,date,uuid) TO PUBLIC;
CREATE TEMP TABLE was16(what text PRIMARY KEY,v jsonb); GRANT ALL ON was16 TO PUBLIC;
SET LOCAL ROLE authenticated;
SELECT pg_temp.as_user('d0300000-0000-0000-0000-0000000000f1');
INSERT INTO was16 VALUES('all',pg_temp.list16()),('later',pg_temp.list16(current_date+20,current_date+30)),('week',pg_temp.list16(pg_temp.m13(),pg_temp.m13()+6));
RESET ROLE;
\ir ../migrations/20261227233000_driver_pay_16_unsettled_earnings_any_date.sql
SET LOCAL ROLE authenticated;
INSERT INTO was16 VALUES('now',pg_temp.list16());
DO $$ DECLARE was jsonb:=(SELECT v FROM was16 WHERE what='all'); now jsonb:=(SELECT v FROM was16 WHERE what='now'); later jsonb:=pg_temp.list16(current_date+20,current_date+30); wk jsonb; BEGIN
 -- Without dates: the same earnings in the same order, with the two new answers added.
 ASSERT (SELECT jsonb_agg(x-'settled'-'to_settle' ORDER BY o) FROM jsonb_array_elements(now) WITH ORDINALITY t(x,o))=was,'the whole ledger changed';
 ASSERT NOT EXISTS(SELECT 1 FROM jsonb_array_elements(now) x WHERE (x->>'settled')::boolean IS NULL OR (x->>'to_settle')::boolean IS NULL OR (x->>'settled')::boolean AND (x->>'to_settle')::boolean);
 -- The fault: dates with no work in them showed nothing, although pay was waiting.
 ASSERT (SELECT v FROM was16 WHERE what='later')='[]'::jsonb AND jsonb_array_length(later)>5,'nothing was waiting to begin with';
 ASSERT later=(SELECT jsonb_agg(x ORDER BY o) FROM jsonb_array_elements(now) WITH ORDINALITY t(x,o) WHERE (x->>'to_settle')::boolean),'only pay still to settle is added';
 ASSERT EXISTS(SELECT 1 FROM jsonb_array_elements(later) x WHERE x->>'eligibility'='payable') AND EXISTS(SELECT 1 FROM jsonb_array_elements(later) x WHERE x->>'eligibility' LIKE 'held:%' OR x->>'eligibility'='superseded'),'held pay is listed too';
 -- A chosen week still shows everything in it, settled or not.
 wk:=pg_temp.list16(pg_temp.m13(),pg_temp.m13()+6);
 ASSERT wk=(SELECT jsonb_agg(x ORDER BY o) FROM jsonb_array_elements(now) WITH ORDINALITY t(x,o) WHERE (x->>'period_end')::date BETWEEN pg_temp.m13() AND pg_temp.m13()+6 OR (x->>'to_settle')::boolean);
 ASSERT NOT EXISTS(SELECT 1 FROM jsonb_array_elements((SELECT v FROM was16 WHERE what='week')) o WHERE NOT EXISTS(SELECT 1 FROM jsonb_array_elements(wk) x WHERE x->>'id'=o->>'id')) AND EXISTS(SELECT 1 FROM jsonb_array_elements(wk) x WHERE (x->>'settled')::boolean);
 -- Pay that nobody is waiting for stays with its own dates: settled, already paid, and jobs a day rate or retainer pays for.
 ASSERT EXISTS(SELECT 1 FROM jsonb_array_elements(now) x WHERE (x->>'settled')::boolean) AND EXISTS(SELECT 1 FROM jsonb_array_elements(now) x WHERE (x->>'paid_outside')::boolean) AND EXISTS(SELECT 1 FROM jsonb_array_elements(now) x WHERE x->>'eligibility'='approved_aggregate_source');
 ASSERT NOT EXISTS(SELECT 1 FROM jsonb_array_elements(later) x WHERE (x->>'settled')::boolean OR (x->>'paid_outside')::boolean OR x->>'eligibility'='approved_aggregate_source');
 -- One driver, and a page at a time.
 ASSERT pg_temp.list16(current_date+20,current_date+30,pg_temp.d15(5))=(SELECT jsonb_agg(x ORDER BY o) FROM jsonb_array_elements(later) WITH ORDINALITY t(x,o) WHERE x->>'driver_profile_id'=pg_temp.d15(5)::text);
 ASSERT (SELECT jsonb_agg(x ORDER BY p,o) FROM generate_series(0,jsonb_array_length(later)) p,public.driver_pay_list_earnings(pg_temp.o9(),NULL,current_date+20,current_date+30,2,p*2) WITH ORDINALITY t(x,o))=later,'a page at a time';
END $$;
RESET ROLE;
-- The page and the settlement agree on every earning: what a settlement would include or hold is what is still to settle.
CREATE FUNCTION pg_temp.differs16() RETURNS bigint LANGUAGE sql AS $$
 SELECT count(*) FROM driver_pay.earning_events e LEFT JOIN driver_pay.effective_cutoffs c ON c.org_id=e.org_id AND c.driver_profile_id=e.driver_profile_id
  LEFT JOIN LATERAL (SELECT x FROM driver_pay.draft_sources(e.org_id,e.driver_profile_id,e.period_end+1) x WHERE x->>'kind'='earning' AND x->>'source_id'=e.id::text) s ON true
 WHERE (e.id IN (SELECT driver_pay.earnings_to_settle(e.org_id))) IS DISTINCT FROM (s.x IS NOT NULL AND e.period_start>=coalesce(c.starts_on,e.period_start) AND NOT (e.event_kind IN ('segment','abort') AND e.calculation_result->'lines'='[]'::jsonb)) $$;
DO $$ DECLARE d uuid:=pg_temp.d15(5); n bigint; BEGIN
 ASSERT pg_temp.differs16()=0,'the ledger and the settlement disagree';
 -- Work before the first pay date was settled before Axentra, so it is not waiting here.
 SELECT count(*) INTO n FROM driver_pay.earning_events e WHERE e.driver_profile_id=d AND e.id IN (SELECT driver_pay.earnings_to_settle(e.org_id,d));
 ASSERT n>0;
 SET LOCAL session_replication_role=replica;
 UPDATE driver_pay.settlement_cutoffs SET starts_on=current_date+1 WHERE driver_profile_id=d;
 RESET session_replication_role;
 ASSERT NOT EXISTS(SELECT 1 FROM driver_pay.earning_events e WHERE e.driver_profile_id=d AND e.id IN (SELECT driver_pay.earnings_to_settle(e.org_id,d))) AND pg_temp.differs16()=0,'before the first pay date';
 -- With no first pay date yet, nothing can be settled, so everything waits and is shown.
 SET LOCAL session_replication_role=replica;
 DELETE FROM driver_pay.settlement_cutoffs WHERE driver_profile_id=d;
 RESET session_replication_role;
 ASSERT (SELECT count(*) FROM driver_pay.earning_events e WHERE e.driver_profile_id=d AND e.id IN (SELECT driver_pay.earnings_to_settle(e.org_id,d)))>=n AND pg_temp.differs16()=0,'no first pay date';
END $$;
SET LOCAL ROLE authenticated;
SELECT pg_temp.as_user('d0150000-0000-0000-0000-0000000000e5');
SELECT pg_temp.denied('SELECT public.driver_pay_list_earnings(pg_temp.o9(),pg_temp.d15(5),current_date+20,current_date+30)','DRIVER_PAY_ADMIN_ONLY');
DO $$ BEGIN PERFORM driver_pay.earnings_to_settle(pg_temp.o9()); RAISE EXCEPTION 'callable'; EXCEPTION WHEN insufficient_privilege THEN NULL; END $$;
RESET ROLE;
\echo PASS: DRIVER PAY 16 UNSETTLED EARNINGS LISTED WHATEVER THE DATES
