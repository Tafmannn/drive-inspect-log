-- Invoked inside the synthetic Part 01 evidence transaction; all rolled back.
-- Reapply Batch 02 after the earlier populated Part 01 reapply test.
\ir ../migrations/20261218101000_driver_pay_02_settlement_ledger.sql
\ir ../migrations/20261218101100_driver_pay_02_finance_reporting.sql
SELECT pg_temp.make_driver('ledger','[{"kind":"per_job","rate":"100","unit":"job"}]','{"mode":"full_agreed"}');
SELECT pg_temp.make_job('ledger1','ledger',date_trunc('week',now())::date-12);
SELECT pg_temp.make_job('ledger2','ledger',date_trunc('week',now())::date-5);
INSERT INTO driver_pay.settlement_cutoffs(org_id,driver_profile_id,starts_on,verified_reference,reason,created_by,request_id)
SELECT 'd0300000-0000-0000-0000-000000000a01',driver_id,date_trunc('week',now())::date-14,'Synthetic only','Synthetic cutoff','d0300000-0000-0000-0000-0000000000f1',gen_random_uuid() FROM fixture_driver WHERE label='ledger';
CREATE TEMP TABLE ledger_fixture(label text PRIMARY KEY,doc jsonb);
GRANT SELECT,INSERT ON ledger_fixture TO PUBLIC;
CREATE FUNCTION pg_temp.ledger_driver() RETURNS uuid LANGUAGE sql AS $$ SELECT driver_id FROM fixture_driver WHERE label='ledger' $$;
CREATE FUNCTION pg_temp.ledger_org() RETURNS uuid LANGUAGE sql AS $$ SELECT 'd0300000-0000-0000-0000-000000000a01'::uuid $$;
CREATE FUNCTION pg_temp.ledger_open() RETURNS jsonb LANGUAGE sql AS $$ SELECT public.driver_pay_verify_opening_balance(pg_temp.ledger_org(),pg_temp.ledger_driver(),'GBP',2::smallint,'-1000','Synthetic opening verification','Verified advance opening','d0300000-0000-0000-0000-000000000901') $$;
CREATE FUNCTION pg_temp.ledger_draft(p_start date) RETURNS jsonb LANGUAGE sql AS $$
 SELECT public.driver_pay_prepare_settlement_draft(pg_temp.ledger_org(),pg_temp.ledger_driver(),'weekly',p_start,public.driver_pay_review_settlement_draft(pg_temp.ledger_org(),pg_temp.ledger_driver(),'weekly',p_start)->>'fingerprint','Synthetic draft',gen_random_uuid())
$$;
CREATE FUNCTION pg_temp.ledger_id(p_label text) RETURNS uuid LANGUAGE sql AS $$ SELECT (doc->>'id')::uuid FROM ledger_fixture WHERE label=p_label $$;
CREATE FUNCTION pg_temp.ledger_cash(p_amount text,p_ref text,p_alloc jsonb,p_credit boolean DEFAULT false,p_similar boolean DEFAULT false,p_req uuid DEFAULT gen_random_uuid()) RETURNS jsonb LANGUAGE sql AS $$
 SELECT public.driver_pay_record_payment(pg_temp.ledger_org(),pg_temp.ledger_driver(),'GBP',2::smallint,p_amount,current_date,p_ref,p_alloc,p_credit,p_similar,'Verified synthetic transfer',p_req)
$$;
CREATE FUNCTION pg_temp.ledger_lock_review(p_label text) RETURNS jsonb LANGUAGE sql AS $$ SELECT public.driver_pay_review_settlement_lock(pg_temp.ledger_org(),pg_temp.ledger_id(p_label)) $$;
CREATE FUNCTION pg_temp.ledger_lock(p_label text,p_fingerprint text,p_req uuid DEFAULT gen_random_uuid()) RETURNS jsonb LANGUAGE sql AS $$
 SELECT public.driver_pay_approve_settlement(pg_temp.ledger_org(),pg_temp.ledger_id(p_label),p_fingerprint,false,'Approved synthetic statement',p_req)
$$;
CREATE FUNCTION pg_temp.ledger_bal(p_label text) RETURNS jsonb LANGUAGE sql AS $$
 SELECT x FROM public.driver_pay_list_locked_settlements(pg_temp.ledger_org(),pg_temp.ledger_driver()) x WHERE x->>'id'=pg_temp.ledger_id(p_label)::text
$$;
CREATE FUNCTION pg_temp.ledger_alloc(p_label text,p_amount text) RETURNS jsonb LANGUAGE sql AS $$ SELECT jsonb_build_array(jsonb_build_object('settlement_id',pg_temp.ledger_id(p_label),'amount_minor',p_amount)) $$;
GRANT EXECUTE ON FUNCTION pg_temp.ledger_driver(),pg_temp.ledger_org(),pg_temp.ledger_open(),pg_temp.ledger_draft(date),pg_temp.ledger_id(text),pg_temp.ledger_cash(text,text,jsonb,boolean,boolean,uuid),pg_temp.ledger_lock_review(text),pg_temp.ledger_lock(text,text,uuid),pg_temp.ledger_bal(text),pg_temp.ledger_alloc(text,text) TO PUBLIC;
SET LOCAL ROLE authenticated;
SELECT pg_temp.as_user('d0300000-0000-0000-0000-0000000000d1');
SELECT pg_temp.denied('SELECT public.driver_pay_list_locked_settlements(pg_temp.ledger_org(),NULL)','DRIVER_PAY_ADMIN_ONLY');
SELECT pg_temp.denied('SELECT public.driver_pay_list_payments(pg_temp.ledger_org(),NULL)','DRIVER_PAY_ADMIN_ONLY');
SELECT pg_temp.denied('SELECT * FROM driver_pay.external_payments','permission denied');
SELECT pg_temp.as_user('d0300000-0000-0000-0000-0000000000b1');
SELECT pg_temp.denied('SELECT public.driver_pay_list_locked_settlements(pg_temp.ledger_org(),NULL)','DRIVER_PAY_ORGANISATION_NOT_FOUND');
SELECT pg_temp.as_user('d0300000-0000-0000-0000-0000000000a1');
SELECT pg_temp.denied('SELECT pg_temp.ledger_open()','PERMISSION_DENIED|SUPER_ADMIN_ONLY');
SELECT pg_temp.approve(pg_temp.record('ledger1'));
SELECT pg_temp.approve(pg_temp.record('ledger2'));
INSERT INTO ledger_fixture VALUES('draft1',pg_temp.ledger_draft(date_trunc('week',now())::date-14));
INSERT INTO ledger_fixture VALUES('draft2',pg_temp.ledger_draft(date_trunc('week',now())::date-7));
SELECT pg_temp.denied($q$SELECT pg_temp.ledger_lock('draft1',pg_temp.ledger_lock_review('draft1')->>'fingerprint')$q$,'DRIVER_PAY_VERIFIED_OPENING_REQUIRED');
SELECT pg_temp.as_user('d0300000-0000-0000-0000-0000000000f1');
DO $$ BEGIN ASSERT pg_temp.ledger_open()->>'signed_minor'='-1000'; ASSERT pg_temp.ledger_open()->>'signed_minor'='-1000'; END $$;
SELECT pg_temp.as_user('d0300000-0000-0000-0000-0000000000a1');
SELECT pg_temp.denied($q$SELECT pg_temp.ledger_cash('2000',chr(9),'[]',true)$q$,'DRIVER_PAY_BANK_REFERENCE_REQUIRED');
SELECT pg_temp.denied($q$SELECT pg_temp.ledger_cash('2000','BANK-ADV','[]')$q$,'DRIVER_PAY_ADVANCE_CONFIRMATION_REQUIRED');
INSERT INTO ledger_fixture VALUES('advance',pg_temp.ledger_cash('2000','BANK-ADV','[]',true));
SELECT pg_temp.denied($q$SELECT pg_temp.ledger_cash('2000',' bank-adv ','[]',true,true)$q$,'DRIVER_PAY_BANK_REFERENCE_DUPLICATE');
DO $$ DECLARE m jsonb; f text; req uuid:=gen_random_uuid(); s jsonb; BEGIN
 m:=pg_temp.ledger_lock_review('draft1');
 ASSERT m->'credit'->>'offset_minor'='3000';
 f:=m->>'fingerprint';
 PERFORM pg_temp.denied($q$SELECT pg_temp.ledger_lock('draft1',repeat('0',64))$q$,'DRIVER_PAY_LOCK_REVIEW_CHANGED');
 s:=pg_temp.ledger_lock('draft1',f,req);
 ASSERT s->>'gross_minor'='10000' AND s->>'due_minor'='7000';
 ASSERT s->>'id'=pg_temp.ledger_lock('draft1',f,req)->>'id';
 INSERT INTO ledger_fixture VALUES('lock1',s);
END $$;
SELECT pg_temp.denied($q$SELECT pg_temp.ledger_lock_review('draft1')$q$,'DRIVER_PAY_SETTLEMENT_LOCKED');
SELECT pg_temp.denied($q$SELECT pg_temp.ledger_draft(date_trunc('week',now())::date-14)$q$,'DRIVER_PAY_SETTLEMENT_LOCKED');
SELECT pg_temp.denied($q$SELECT pg_temp.ledger_cash('8000','BANK-TOO-MUCH',pg_temp.ledger_alloc('lock1','8000'))$q$,'DRIVER_PAY_INVALID_ALLOCATION_AMOUNT_OR_DATE');
DO $$ DECLARE p jsonb; req uuid:=gen_random_uuid(); a jsonb; BEGIN
 a:=pg_temp.ledger_alloc('lock1','5000');
 p:=pg_temp.ledger_cash('5000','BANK-PART',a,false,false,req);
 ASSERT p->>'id'=pg_temp.ledger_cash('5000','BANK-PART',a,false,false,req)->>'id';
 ASSERT pg_temp.ledger_bal('lock1')->>'due_minor'='2000';
 ASSERT pg_temp.ledger_bal('lock1')->>'payment_status'='partially_paid';
 INSERT INTO ledger_fixture VALUES('part',p);
END $$;
SELECT pg_temp.denied($q$SELECT pg_temp.ledger_cash('5000','BANK-SIMILAR','[]',true)$q$,'DRIVER_PAY_POSSIBLE_DUPLICATE_CONFIRM_REQUIRED');
INSERT INTO ledger_fixture VALUES('finalcash',pg_temp.ledger_cash('2500','BANK-FINAL',pg_temp.ledger_alloc('lock1','2000'),true));
DO $$ BEGIN
 ASSERT pg_temp.ledger_bal('lock1')->>'due_minor'='0';
 ASSERT pg_temp.ledger_bal('lock1')->>'payment_status'='fully_paid';
 ASSERT (SELECT sum((x->>'remaining_minor')::numeric) FROM public.driver_pay_list_credits(pg_temp.ledger_org(),pg_temp.ledger_driver()) x)=500;
END $$;
SELECT pg_temp.denied($q$SELECT public.driver_pay_reverse_payment(pg_temp.ledger_org(),pg_temp.ledger_id('advance'),current_date,'BANK-REV-ADV','Test',gen_random_uuid())$q$,'DRIVER_PAY_REVERSAL_RECONCILIATION_REQUIRED');
-- A reversible transfer on a settlement without a subsequent correction.
SELECT public.driver_pay_reverse_payment(pg_temp.ledger_org(),pg_temp.ledger_id('finalcash'),current_date,'BANK-REV-FINAL','Synthetic bank reversal',gen_random_uuid());
DO $$ BEGIN ASSERT pg_temp.ledger_bal('lock1')->>'due_minor'='2000'; END $$;
SELECT pg_temp.ledger_cash('2000','BANK-FINAL-2',pg_temp.ledger_alloc('lock1','2000'),false,true);
INSERT INTO ledger_fixture VALUES('statement',public.driver_pay_issue_statement(pg_temp.ledger_org(),pg_temp.ledger_id('lock1'),'d0300000-0000-0000-0000-000000000902'));
DO $$ DECLARE p jsonb; BEGIN
 SELECT doc->'payload' INTO p FROM ledger_fixture WHERE label='statement';
 ASSERT p->>'gross_minor'='10000';
 ASSERT p::text NOT LIKE '%mile%' AND p::text NOT LIKE '%snapshot%' AND p::text NOT LIKE '%BANK-%';
 ASSERT public.driver_pay_issue_statement(pg_temp.ledger_org(),pg_temp.ledger_id('lock1'),'d0300000-0000-0000-0000-000000000902')->>'id'=pg_temp.ledger_id('statement')::text;
END $$;
RESET ROLE;
UPDATE public.photos SET url='synthetic/changed-after-lock.jpg' WHERE job_id=(SELECT job_id FROM fixture_job WHERE label='ledger1');
SET LOCAL ROLE authenticated;
SELECT pg_temp.as_user('d0300000-0000-0000-0000-0000000000a1');
DO $$ DECLARE line uuid; m jsonb; c jsonb; req uuid:=gen_random_uuid(); BEGIN
 ASSERT pg_temp.ledger_bal('lock1')->>'has_hold'='true';
 PERFORM pg_temp.denied($q$SELECT public.driver_pay_finance_export(pg_temp.ledger_org(),current_date,current_date)$q$,'DRIVER_PAY_EXPORT_HELD_SETTLEMENTS');
 line:=(pg_temp.ledger_bal('lock1')->'lines'->0->>'id')::uuid;
 m:=public.driver_pay_review_correction(pg_temp.ledger_org(),line);
 ASSERT m->>'credit_minor'='10000' AND m->>'reduction_minor'='0';
 c:=public.driver_pay_approve_correction(pg_temp.ledger_org(),line,m->>'fingerprint','Verified superseded evidence','Reverse invalid original',req);
 ASSERT c->>'gross_delta'='-10000';
 ASSERT c->>'id'=public.driver_pay_approve_correction(pg_temp.ledger_org(),line,m->>'fingerprint','Verified superseded evidence','Reverse invalid original',req)->>'id';
 ASSERT pg_temp.ledger_bal('lock1')->>'has_hold'='false';
 ASSERT pg_temp.ledger_bal('lock1')->>'gross_minor'='10000','original immutable';
END $$;
DO $$ DECLARE m jsonb; s jsonb; BEGIN
 m:=pg_temp.ledger_lock_review('draft2');
 ASSERT m->'credit'->>'offset_minor'='10000';
 s:=pg_temp.ledger_lock('draft2',m->>'fingerprint');
 ASSERT s->>'due_minor'='0';
 INSERT INTO ledger_fixture VALUES('lock2',s);
END $$;
DO $$ DECLARE report jsonb; BEGIN
 report:=public.driver_pay_finance_export(pg_temp.ledger_org(),current_date,current_date);
 ASSERT NOT report::text LIKE '%driver_profile_id%';
 ASSERT EXISTS(SELECT 1 FROM public.driver_pay_reconcile_finance(pg_temp.ledger_org(),pg_temp.ledger_driver()) x WHERE x->>'difference_minor'='0' AND x->>'outstanding_minor'='0');
 ASSERT EXISTS (SELECT 1 FROM jsonb_array_elements(report->'rows') x WHERE x->>'account'='driver_remuneration' AND x->>'gross_minor'='10000');
 ASSERT EXISTS (SELECT 1 FROM jsonb_array_elements(report->'rows') x WHERE x->>'basis'='cash_date' AND x->>'gross_minor'='9000');
END $$;
SELECT pg_temp.denied($q$SELECT public.driver_pay_review_finance_close(pg_temp.ledger_org(),date_trunc('month',now())::date)$q$,'PERMISSION_DENIED|SUPER_ADMIN_ONLY');
RESET ROLE;
-- Exceptional reimbursement approval removes the expense from future drafts.
DO $$ DECLARE j record; dr uuid; eid uuid:=gen_random_uuid(); BEGIN
 SELECT * INTO j FROM fixture_job WHERE label='settlement';
 SELECT driver_id INTO dr FROM fixture_driver WHERE label='settle';
 INSERT INTO public.expenses(id,job_id,org_id,date,amount,currency,category,run_id,ownership_source,funded_by,claimant_driver_profile_id,incurred_by_driver_profile_id)
 VALUES(eid,j.job_id,pg_temp.ledger_org(),current_date,8.75,'GBP','Fuel',j.run_id,'admin_on_behalf','driver_personal',dr,dr);
 INSERT INTO public.expense_receipts(expense_id,url,backend,backend_ref) VALUES(eid,'synthetic://urgent','supabase','unique-urgent');
 INSERT INTO fixture_expense VALUES('urgent',eid);
END $$;
SET LOCAL ROLE authenticated;
SELECT pg_temp.as_user('d0300000-0000-0000-0000-0000000000f1');
SELECT public.driver_pay_verify_opening_balance(pg_temp.ledger_org(),(SELECT driver_id FROM fixture_driver WHERE label='settle'),'GBP',2::smallint,'0','Synthetic opening','Verified zero',gen_random_uuid());
SELECT pg_temp.as_user('d0300000-0000-0000-0000-0000000000a1');
INSERT INTO ledger_fixture VALUES('urgent_expense',pg_temp.expense_approve('urgent'));
DO $$ DECLARE m jsonb; s jsonb; req uuid:=gen_random_uuid(); BEGIN
 m:=public.driver_pay_review_urgent_reimbursement(pg_temp.ledger_org(),pg_temp.ledger_id('urgent_expense'));
 s:=public.driver_pay_approve_urgent_reimbursement(pg_temp.ledger_org(),pg_temp.ledger_id('urgent_expense'),m->>'fingerprint','Urgent evidence reviewed',req);
 ASSERT s->>'due_minor'='875' AND s->>'kind'='urgent_reimbursement';
 ASSERT s->>'id'=public.driver_pay_approve_urgent_reimbursement(pg_temp.ledger_org(),pg_temp.ledger_id('urgent_expense'),m->>'fingerprint','Urgent evidence reviewed',req)->>'id';
 INSERT INTO ledger_fixture VALUES('urgent_lock',s);
END $$;
SELECT pg_temp.denied($q$SELECT public.driver_pay_review_urgent_reimbursement(pg_temp.ledger_org(),pg_temp.ledger_id('urgent_expense'))$q$,'DRIVER_PAY_SOURCE_ALREADY_LOCKED');
RESET ROLE;
DO $$ BEGIN ASSERT NOT EXISTS(SELECT 1 FROM driver_pay.draft_sources(pg_temp.ledger_org(),(SELECT driver_id FROM fixture_driver WHERE label='settle'),current_date+1) x WHERE x->>'source_id'=pg_temp.ledger_id('urgent_expense')::text); END $$;
-- Closing an accounting period is blocked by a previous-period outstanding
-- approved settlement, even if its approval was recorded in the current month.
SELECT pg_temp.make_driver('closing','[{"kind":"per_job","rate":"20","unit":"job"}]','{"mode":"full_agreed"}');
SELECT pg_temp.make_job('closing1','closing',date_trunc('week',date_trunc('month',now())-interval '1 day')::date-5);
INSERT INTO driver_pay.settlement_cutoffs(org_id,driver_profile_id,starts_on,verified_reference,reason,created_by,request_id)
SELECT pg_temp.ledger_org(),driver_id,date_trunc('week',date_trunc('month',now())-interval '1 day')::date-7,'Synthetic only','Synthetic cutoff','d0300000-0000-0000-0000-0000000000f1',gen_random_uuid() FROM fixture_driver WHERE label='closing';
SET LOCAL ROLE authenticated;
SELECT pg_temp.as_user('d0300000-0000-0000-0000-0000000000f1');
SELECT public.driver_pay_verify_opening_balance(pg_temp.ledger_org(),(SELECT driver_id FROM fixture_driver WHERE label='closing'),'GBP',2::smallint,'0','Synthetic opening','Verified zero',gen_random_uuid());
SELECT pg_temp.approve(pg_temp.record('closing1'));
DO $$ DECLARE d uuid; f text; s jsonb; st date:=date_trunc('week',date_trunc('month',now())-interval '1 day')::date-7; drv uuid; BEGIN
 SELECT driver_id INTO drv FROM fixture_driver WHERE label='closing';
 f:=public.driver_pay_review_settlement_draft(pg_temp.ledger_org(),drv,'weekly',st)->>'fingerprint';
 d:=(public.driver_pay_prepare_settlement_draft(pg_temp.ledger_org(),drv,'weekly',st,f,'Synthetic',gen_random_uuid())->>'id')::uuid;
 f:=public.driver_pay_review_settlement_lock(pg_temp.ledger_org(),d)->>'fingerprint';
 s:=public.driver_pay_approve_settlement(pg_temp.ledger_org(),d,f,false,'Synthetic',gen_random_uuid());
 INSERT INTO ledger_fixture VALUES('close_lock',s);
END $$;
DO $$ DECLARE m jsonb; period_end date:=date_trunc('month',now())::date; BEGIN
 m:=public.driver_pay_review_finance_close(pg_temp.ledger_org(),period_end);
 ASSERT (m->>'unpaid_count')::integer>=1;
 PERFORM pg_temp.denied(format('SELECT public.driver_pay_close_finance_period(pg_temp.ledger_org(),%L,%L,%L,gen_random_uuid())',period_end,m->>'fingerprint','Test close'),'DRIVER_PAY_UNPAID_OR_HELD_SETTLEMENTS');
END $$;
SELECT public.driver_pay_record_payment(pg_temp.ledger_org(),(SELECT driver_id FROM fixture_driver WHERE label='closing'),'GBP',2::smallint,'2000',current_date,'BANK-CLOSE',pg_temp.ledger_alloc('close_lock','2000'),false,false,'Verified',gen_random_uuid());
DO $$ DECLARE m jsonb; period_end date:=date_trunc('month',now())::date; req uuid:=gen_random_uuid(); c jsonb; BEGIN
 m:=public.driver_pay_review_finance_close(pg_temp.ledger_org(),period_end);
 ASSERT (m->>'unpaid_count')::integer=0 AND (m->>'held_count')::integer=0 AND (m->>'imbalance_count')::integer=0;
 c:=public.driver_pay_close_finance_period(pg_temp.ledger_org(),period_end,m->>'fingerprint','Reconciled period',req);
 ASSERT c->>'id'=public.driver_pay_close_finance_period(pg_temp.ledger_org(),period_end,m->>'fingerprint','Reconciled period',req)->>'id';
END $$;
SELECT pg_temp.denied($q$SELECT public.driver_pay_record_payment(pg_temp.ledger_org(),pg_temp.ledger_driver(),'GBP',2::smallint,'100',date_trunc('month',now())::date-1,'BANK-CLOSED-DATE','[]',true,false,'Verified',gen_random_uuid())$q$,'DRIVER_PAY_CLOSED_OR_INVALID_FINANCE_DATE');
RESET ROLE;
SELECT pg_temp.denied('UPDATE driver_pay.locked_settlements SET gross_minor=0','DRIVER_PAY_AGREEMENT_IMMUTABLE');
SELECT pg_temp.denied('DELETE FROM driver_pay.external_payments','DRIVER_PAY_AGREEMENT_IMMUTABLE');
SELECT pg_temp.denied('TRUNCATE driver_pay.issued_statements CASCADE','DRIVER_PAY_AGREEMENT_IMMUTABLE');
CREATE TEMP TABLE locked_before AS SELECT jsonb_agg(to_jsonb(x) ORDER BY id) saved FROM driver_pay.locked_settlements x;
\ir ../migrations/20261218101000_driver_pay_02_settlement_ledger.sql
\ir ../migrations/20261218101100_driver_pay_02_finance_reporting.sql
DO $$ BEGIN
 ASSERT (SELECT saved IS NOT DISTINCT FROM (SELECT jsonb_agg(to_jsonb(x) ORDER BY id) FROM driver_pay.locked_settlements x) FROM locked_before);
 ASSERT NOT has_table_privilege('authenticated','driver_pay.locked_settlements','SELECT');
 ASSERT NOT has_table_privilege('service_role','driver_pay.external_payments','INSERT');
END $$;
\echo PASS: DRIVER PAY BATCH 02 LOCKS, CREDIT OFFSET, PAYMENT, REVERSAL, CORRECTION, STATEMENT AND EXPORT
