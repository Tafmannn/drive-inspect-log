\ir ../migrations/20261218101700_driver_pay_04_reviewed_advance_reversal.sql
-- The existing ledger fixture has a correction touching an affected lock.
SET LOCAL ROLE authenticated;
SELECT pg_temp.as_user('d0300000-0000-0000-0000-0000000000a1');
DO $$ DECLARE m jsonb; BEGIN
 m:=public.driver_pay_review_advance_reversal(pg_temp.ledger_org(),pg_temp.ledger_id('advance'),current_date);
 ASSERT (m->>'blocked')::boolean;
 PERFORM pg_temp.denied(format('SELECT public.driver_pay_approve_advance_reversal(pg_temp.ledger_org(),pg_temp.ledger_id(''advance''),current_date,''ADV-BLOCKED'',%L,''Test'',gen_random_uuid())',m->>'fingerprint'),'DRIVER_PAY_REVERSAL_RECONCILIATION_REQUIRED');
END $$;
RESET ROLE;
SELECT pg_temp.make_driver('advance-reversal','[{"kind":"per_job","rate":"100","unit":"job"}]','{"mode":"full_agreed"}');
SELECT pg_temp.make_job('advance-work1','advance-reversal',date_trunc('week',now())::date-12);
SELECT pg_temp.make_job('advance-work2','advance-reversal',date_trunc('week',now())::date-5);
CREATE FUNCTION pg_temp.adv_driver() RETURNS uuid LANGUAGE sql AS $$ SELECT driver_id FROM fixture_driver WHERE label='advance-reversal' $$;
GRANT EXECUTE ON FUNCTION pg_temp.adv_driver() TO PUBLIC;
INSERT INTO driver_pay.settlement_cutoffs(org_id,driver_profile_id,starts_on,verified_reference,reason,created_by,request_id)
VALUES(pg_temp.ledger_org(),pg_temp.adv_driver(),date_trunc('week',now())::date-14,'Synthetic','Fixture only','d0300000-0000-0000-0000-0000000000f1',gen_random_uuid());
-- Synthetic historical opening only, since the previous month was already closed by another scenario.
INSERT INTO driver_pay.opening_balances(org_id,driver_profile_id,currency,currency_exponent,signed_minor,cutoff,reference,reason,request_id,created_by)
VALUES(pg_temp.ledger_org(),pg_temp.adv_driver(),'GBP',2,0,date_trunc('week',now())::date-14,'Synthetic','Fixture only',gen_random_uuid(),'d0300000-0000-0000-0000-0000000000f1');
SET LOCAL ROLE authenticated;
SELECT pg_temp.as_user('d0300000-0000-0000-0000-0000000000a1');
SELECT pg_temp.approve(pg_temp.record('advance-work1'));
SELECT pg_temp.approve(pg_temp.record('advance-work2'));
DO $$ DECLARE d uuid; st date; f text; s jsonb; n integer; BEGIN
 FOR n IN 1..2 LOOP
  st:=date_trunc('week',now())::date-(21-n*7);
  f:=public.driver_pay_review_settlement_draft(pg_temp.ledger_org(),pg_temp.adv_driver(),'weekly',st)->>'fingerprint';
  d:=(public.driver_pay_prepare_settlement_draft(pg_temp.ledger_org(),pg_temp.adv_driver(),'weekly',st,f,'Synthetic',gen_random_uuid())->>'id')::uuid;
  f:=public.driver_pay_review_settlement_lock(pg_temp.ledger_org(),d)->>'fingerprint';
  s:=public.driver_pay_approve_settlement(pg_temp.ledger_org(),d,f,false,'Synthetic',gen_random_uuid());
  INSERT INTO ledger_fixture VALUES('adv-lock'||n,s);
  IF n=1 THEN
   INSERT INTO ledger_fixture VALUES('adv-first',public.driver_pay_record_payment(pg_temp.ledger_org(),pg_temp.adv_driver(),'GBP',2::smallint,'19000',current_date,'ADV-MIXED',pg_temp.ledger_alloc('adv-lock1','4000'),true,false,'Synthetic mixed payment',gen_random_uuid()));
  END IF;
 END LOOP;
END $$;
SELECT pg_temp.as_user('d0300000-0000-0000-0000-0000000000d1');
SELECT pg_temp.denied('SELECT public.driver_pay_review_advance_reversal(pg_temp.ledger_org(),pg_temp.ledger_id(''adv-first''),current_date)','DRIVER_PAY_ADMIN_ONLY');
SELECT pg_temp.as_user('d0300000-0000-0000-0000-0000000000b1');
SELECT pg_temp.denied('SELECT public.driver_pay_review_advance_reversal(pg_temp.ledger_org(),pg_temp.ledger_id(''adv-first''),current_date)','DRIVER_PAY_ORGANISATION_NOT_FOUND');
SELECT pg_temp.as_user('d0300000-0000-0000-0000-0000000000a1');
DO $$ DECLARE m jsonb; req uuid:=gen_random_uuid(); r jsonb; old jsonb; BEGIN
 m:=public.driver_pay_review_advance_reversal(pg_temp.ledger_org(),pg_temp.ledger_id('adv-first'),current_date);
 ASSERT NOT (m->>'blocked')::boolean,m::text;
 ASSERT m->>'credit_reopened_minor'='10000' AND m->>'cash_reopened_minor'='4000' AND m->>'unused_credit_cancelled_minor'='5000' AND jsonb_array_length(m->'impacts')=2;
 PERFORM pg_temp.denied('SELECT public.driver_pay_reverse_payment(pg_temp.ledger_org(),pg_temp.ledger_id(''adv-first''),current_date,''ADV-REVERSE'', ''Test'',gen_random_uuid())','DRIVER_PAY_REVERSAL_RECONCILIATION_REQUIRED');
 PERFORM pg_temp.denied('SELECT public.driver_pay_approve_advance_reversal(pg_temp.ledger_org(),pg_temp.ledger_id(''adv-first''),current_date,''ADV-REVERSE'',repeat(''0'',64),''Test'',gen_random_uuid())','DRIVER_PAY_REVERSAL_REVIEW_CHANGED');
 -- A later cash allocation changes the reviewed due balance: stale review is refused.
 PERFORM public.driver_pay_record_payment(pg_temp.ledger_org(),pg_temp.adv_driver(),'GBP',2::smallint,'1000',current_date,'ADV-ADDITIONAL',pg_temp.ledger_alloc('adv-lock1','1000'),false,false,'Synthetic cash',gen_random_uuid());
 PERFORM pg_temp.denied(format('SELECT public.driver_pay_approve_advance_reversal(pg_temp.ledger_org(),pg_temp.ledger_id(''adv-first''),current_date,''ADV-REVERSE'',%L,''Test'',gen_random_uuid())',m->>'fingerprint'),'DRIVER_PAY_REVERSAL_REVIEW_CHANGED');
 m:=public.driver_pay_review_advance_reversal(pg_temp.ledger_org(),pg_temp.ledger_id('adv-first'),current_date);
 old:=public.driver_pay_issue_statement(pg_temp.ledger_org(),pg_temp.ledger_id('adv-lock2'),gen_random_uuid());
 ASSERT old->'payload'->'summary'->>'due_minor'='0';
 r:=public.driver_pay_approve_advance_reversal(pg_temp.ledger_org(),pg_temp.ledger_id('adv-first'),current_date,'ADV-REVERSE',m->>'fingerprint','Synthetic verified bank reversal',req);
 ASSERT r->'reversal'->>'id'=public.driver_pay_approve_advance_reversal(pg_temp.ledger_org(),pg_temp.ledger_id('adv-first'),current_date,'ADV-REVERSE',m->>'fingerprint','Synthetic verified bank reversal',req)->'reversal'->>'id';
 ASSERT EXISTS(SELECT 1 FROM public.driver_pay_list_statements(pg_temp.ledger_org(),pg_temp.ledger_id('adv-lock2')) x WHERE x->'payload'->'summary'->>'due_minor'='0');
 ASSERT EXISTS(SELECT 1 FROM public.driver_pay_list_locked_settlements(pg_temp.ledger_org(),pg_temp.adv_driver()) x WHERE x->>'id'=pg_temp.ledger_id('adv-lock1')::text AND x->>'due_minor'='9000' AND x->>'credit_minor'='0');
 ASSERT EXISTS(SELECT 1 FROM public.driver_pay_list_locked_settlements(pg_temp.ledger_org(),pg_temp.adv_driver()) x WHERE x->>'id'=pg_temp.ledger_id('adv-lock2')::text AND x->>'due_minor'='10000');
 ASSERT EXISTS(SELECT 1 FROM public.driver_pay_reconcile_finance(pg_temp.ledger_org(),pg_temp.adv_driver()) x WHERE x->>'difference_minor'='0' AND x->>'outstanding_minor'='19000' AND x->>'cash_minor'='1000' AND x->>'available_credit_minor'='0');
 ASSERT public.driver_pay_issue_statement(pg_temp.ledger_org(),pg_temp.ledger_id('adv-lock2'),gen_random_uuid())->'payload'->'summary'->>'credit_minor'='0';
END $$;
RESET ROLE;
\ir ../migrations/20261218101700_driver_pay_04_reviewed_advance_reversal.sql
DO $$ BEGIN
 ASSERT (SELECT count(*) FROM driver_pay.credit_allocations a JOIN driver_pay.driver_credits c ON c.id=a.credit_id WHERE c.source_id=pg_temp.ledger_id('adv-first'))=1;
 ASSERT NOT has_function_privilege('authenticated','driver_pay.advance_reversal_candidate(uuid,uuid,date)','EXECUTE');
END $$;
\echo PASS: DRIVER PAY BATCH 04 REVIEWED CONSUMED ADVANCE REVERSAL
