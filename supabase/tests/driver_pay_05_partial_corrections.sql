-- Batch 05b: reviewed partial and replacement corrections of locked lines.
-- Synthetic trusted ledger fixtures, rolled back. Disposable DB only.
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
-- Fixed ids: org A/B, admin A/B, driver user/profile, settlements S1..S4, lines L1..L5.
INSERT INTO public.organisations(id,name) VALUES('d0b50000-0000-0000-0000-000000000a01','Synthetic Pay 05b A'),('d0b50000-0000-0000-0000-000000000b01','Synthetic Pay 05b B');
INSERT INTO auth.users(id,email) VALUES('d0b50000-0000-0000-0000-0000000000a1','05b-admin@example.test'),('d0b50000-0000-0000-0000-0000000000b1','05b-admin-b@example.test'),('d0b50000-0000-0000-0000-0000000000d1','05b-driver@example.test');
INSERT INTO public.user_profiles(auth_user_id,org_id,role,account_status,email) VALUES
 ('d0b50000-0000-0000-0000-0000000000a1','d0b50000-0000-0000-0000-000000000a01','admin','active','05b-admin@example.test'),
 ('d0b50000-0000-0000-0000-0000000000b1','d0b50000-0000-0000-0000-000000000b01','admin','active','05b-admin-b@example.test'),
 ('d0b50000-0000-0000-0000-0000000000d1','d0b50000-0000-0000-0000-000000000a01','driver','active','05b-driver@example.test')
ON CONFLICT(auth_user_id) DO UPDATE SET org_id=excluded.org_id,role=excluded.role,account_status=excluded.account_status;
INSERT INTO public.driver_profiles(id,user_id,org_id,full_name) VALUES('d0b50000-0000-0000-0000-00000000dd01','d0b50000-0000-0000-0000-0000000000d1','d0b50000-0000-0000-0000-000000000a01','Driver 05b');
INSERT INTO driver_pay.settlement_cutoffs(org_id,driver_profile_id,starts_on,verified_reference,reason,created_by,request_id)
VALUES('d0b50000-0000-0000-0000-000000000a01','d0b50000-0000-0000-0000-00000000dd01',current_date-60,'Synthetic cutoff','Synthetic','d0b50000-0000-0000-0000-0000000000a1',gen_random_uuid());
INSERT INTO driver_pay.opening_balances(org_id,driver_profile_id,currency,currency_exponent,signed_minor,cutoff,reference,reason,request_id,created_by)
VALUES('d0b50000-0000-0000-0000-000000000a01','d0b50000-0000-0000-0000-00000000dd01','GBP',2,0,current_date-60,'Synthetic zero opening','Synthetic',gen_random_uuid(),'d0b50000-0000-0000-0000-0000000000a1');
INSERT INTO driver_pay.locked_settlements(id,org_id,driver_profile_id,driver_name,organisation_name,kind,currency,currency_exponent,net_minor,vat_minor,gross_minor,snapshot,review_fingerprint,reason,request_id,approved_by)
SELECT ('d0b50000-0000-0000-0000-0000000005'||n)::uuid,'d0b50000-0000-0000-0000-000000000a01','d0b50000-0000-0000-0000-00000000dd01','x','x','urgent_reimbursement','GBP',2,net,vat,net+vat,'{}','fixture','Synthetic lock',gen_random_uuid(),'d0b50000-0000-0000-0000-0000000000a1'
FROM (VALUES('01',10000,0),('02',6000,0),('03',4000,1000),('04',1500,0)) v(n,net,vat);
INSERT INTO driver_pay.locked_settlement_lines(id,org_id,settlement_id,source_kind,source_id,snapshot,net_minor,vat_minor,gross_minor)
SELECT ('d0b50000-0000-0000-0000-0000000006'||n)::uuid,'d0b50000-0000-0000-0000-000000000a01',('d0b50000-0000-0000-0000-0000000005'||s)::uuid,k,gen_random_uuid(),'{}',net,vat,net+vat
FROM (VALUES('01','01','earning',10000,0),('02','02','earning',6000,0),('03','03','expense',4000,1000),('04','04','earning',2000,0),('05','04','earning',-500,0)) v(n,s,k,net,vat);
-- S2 already fully paid by an external transfer.
INSERT INTO driver_pay.external_payments(id,org_id,driver_profile_id,currency,currency_exponent,amount_minor,paid_on,bank_reference,reference_key,request_id,request_fingerprint,reason,recorded_by)
VALUES('d0b50000-0000-0000-0000-000000000701','d0b50000-0000-0000-0000-000000000a01','d0b50000-0000-0000-0000-00000000dd01','GBP',2,6000,current_date,'BANK-05B-1','bank-05b-1',gen_random_uuid(),'fixture','Synthetic','d0b50000-0000-0000-0000-0000000000a1');
INSERT INTO driver_pay.payment_allocations(org_id,payment_id,settlement_id,amount_minor) VALUES('d0b50000-0000-0000-0000-000000000a01','d0b50000-0000-0000-0000-000000000701','d0b50000-0000-0000-0000-000000000502',6000);

CREATE FUNCTION pg_temp.review(p_line text,p_net text,p_vat text DEFAULT '0') RETURNS jsonb LANGUAGE sql AS $$
 SELECT public.driver_pay_review_partial_correction('d0b50000-0000-0000-0000-000000000a01',('d0b50000-0000-0000-0000-0000000006'||p_line)::uuid,p_net,p_vat)
$$;
CREATE FUNCTION pg_temp.approve(p_line text,p_net text,p_vat text,p_fp text,p_req uuid,p_reason text DEFAULT 'Synthetic corrected evidence') RETURNS jsonb LANGUAGE sql AS $$
 SELECT public.driver_pay_approve_partial_correction('d0b50000-0000-0000-0000-000000000a01',('d0b50000-0000-0000-0000-0000000006'||p_line)::uuid,p_net,p_vat,p_fp,'EVID-05B','REV-05B',p_reason,p_req)
$$;
CREATE FUNCTION pg_temp.extra_lock(p_correction uuid) RETURNS jsonb LANGUAGE sql SECURITY DEFINER AS $$
 SELECT to_jsonb(s)||jsonb_build_object('due_minor',driver_pay.settlement_amounts(s.id)->>'due_minor') FROM driver_pay.locked_settlement_lines l JOIN driver_pay.locked_settlements s ON s.id=l.settlement_id WHERE l.source_kind='correction' AND l.source_id=p_correction
$$;
GRANT EXECUTE ON FUNCTION pg_temp.extra_lock(uuid) TO PUBLIC;
CREATE FUNCTION pg_temp.due(p_settlement text) RETURNS numeric LANGUAGE sql SECURITY DEFINER AS $$
 SELECT (driver_pay.settlement_amounts(('d0b50000-0000-0000-0000-0000000005'||p_settlement)::uuid)->>'due_minor')::numeric
$$;
GRANT EXECUTE ON FUNCTION pg_temp.expect_error(text,text),pg_temp.as_user(text),pg_temp.review(text,text,text),pg_temp.approve(text,text,text,text,uuid,text),pg_temp.due(text) TO PUBLIC;

SET LOCAL ROLE authenticated;
-- Access: driver and other-organisation admin are refused.
SELECT pg_temp.as_user('d0b50000-0000-0000-0000-0000000000d1');
SELECT pg_temp.expect_error($q$SELECT pg_temp.review('01','7500')$q$,'DRIVER_PAY_ADMIN_ONLY');
SELECT pg_temp.as_user('d0b50000-0000-0000-0000-0000000000b1');
SELECT pg_temp.expect_error($q$SELECT pg_temp.review('01','7500')$q$,'DRIVER_PAY_ORGANISATION_NOT_FOUND');
SELECT pg_temp.as_user('d0b50000-0000-0000-0000-0000000000a1');
-- Batch 06 policy: no free-form earning corrections or missing expense source.
SELECT pg_temp.expect_error($q$SELECT pg_temp.review('01','7500')$q$,'DRIVER_PAY_VERIFIED_EARNING_RECALCULATION_REQUIRED');
SELECT pg_temp.expect_error($q$SELECT pg_temp.approve('01','7500','0',repeat('0',64),gen_random_uuid())$q$,'DRIVER_PAY_VERIFIED_EARNING_RECALCULATION_REQUIRED');
SELECT pg_temp.expect_error($q$SELECT pg_temp.review('03','4500','1125')$q$,'DRIVER_PAY_CORRECTION_SOURCE_NOT_FOUND');
RESET ROLE;
DO $$ BEGIN
 ASSERT (SELECT count(*) FROM driver_pay.correction_details)=0,'No unsupported correction posted';
 ASSERT NOT has_function_privilege('authenticated','driver_pay.verified_expense_correction(uuid,uuid,numeric,numeric)','EXECUTE');
 ASSERT NOT has_function_privilege('anon','driver_pay.correction_evidence_current(uuid,uuid)','EXECUTE');
END $$;
-- Historical Batch 05 ledger arithmetic only; restore old functions inside
-- this rollback-only transaction, never on a hosted database. Batch 06 source
-- guards are exercised by driver_pay_01_earnings and the real HTTP suite.
\ir ../rollback/20261221200000_driver_pay_06g_negative_period_credit_netting.down.sql
\ir ../rollback/20261219110000_driver_pay_06_payment_credit_guard.down.sql
\ir ../rollback/20261219100500_driver_pay_06_revision_history.down.sql
\ir ../rollback/20261219095300_driver_pay_06_linked_guarantees.down.sql
\ir ../rollback/20261219094100_driver_pay_06_period_recalculation.down.sql
\ir ../rollback/20261219042513_driver_pay_06_verified_earnings.down.sql
\ir ../rollback/20261219033232_driver_pay_06_verified_corrections.down.sql
\ir ../migrations/20261218102000_driver_pay_05_partial_corrections.sql
SET LOCAL ROLE authenticated;
SELECT pg_temp.as_user('d0b50000-0000-0000-0000-0000000000a1');
-- Exact amounts only; zero is the full reversal; no unchanged or invented VAT.
SELECT pg_temp.expect_error($q$SELECT pg_temp.review('01','75.00')$q$,'DRIVER_PAY_INVALID_MINOR_AMOUNT');
SELECT pg_temp.expect_error($q$SELECT pg_temp.review('01','07500')$q$,'DRIVER_PAY_INVALID_MINOR_AMOUNT');
SELECT pg_temp.expect_error($q$SELECT pg_temp.review('01','-0')$q$,'DRIVER_PAY_INVALID_MINOR_AMOUNT');
SELECT pg_temp.expect_error($q$SELECT pg_temp.review('01',NULL)$q$,'DRIVER_PAY_INVALID_MINOR_AMOUNT');
SELECT pg_temp.expect_error($q$SELECT pg_temp.review('01','0')$q$,'DRIVER_PAY_USE_FULL_REVERSAL');
SELECT pg_temp.expect_error($q$SELECT pg_temp.review('01','10000')$q$,'DRIVER_PAY_CORRECTION_UNCHANGED');
SELECT pg_temp.expect_error($q$SELECT pg_temp.review('01','7000','500')$q$,'DRIVER_PAY_CORRECTION_VAT_NOT_APPLICABLE');
SELECT pg_temp.expect_error($q$SELECT pg_temp.review('03','3000','-100')$q$,'DRIVER_PAY_CORRECTION_VAT_SIGN');
SELECT pg_temp.expect_error($q$SELECT pg_temp.approve('01','7500','0',pg_temp.review('01','7500')->>'fingerprint','d0b50000-0000-0000-0000-000000000901','  ')$q$,'DRIVER_PAY_REQUEST_AND_REASON_REQUIRED');
SELECT pg_temp.expect_error($q$SELECT public.driver_pay_approve_partial_correction('d0b50000-0000-0000-0000-000000000a01','d0b50000-0000-0000-0000-000000000601','7500','0',pg_temp.review('01','7500')->>'fingerprint',' ','REV','Reason','d0b50000-0000-0000-0000-000000000901')$q$,'DRIVER_PAY_EVIDENCE_REFERENCE_REQUIRED');

-- 1. Partial reduction of an unpaid line lowers the balance; no credit, no new lock.
DO $$ DECLARE r jsonb; c jsonb; BEGIN
 r:=pg_temp.review('01','7500');
 ASSERT r->>'correction_kind'='partial' AND r->>'gross_minor'='-2500' AND r->>'reduction_minor'='2500' AND r->>'credit_minor'='0' AND r->>'additional_payable_minor'='0',r::text;
 ASSERT r->>'fingerprint'=pg_temp.review('01','7500')->>'fingerprint','stable review';
 c:=pg_temp.approve('01','7500','0',r->>'fingerprint','d0b50000-0000-0000-0000-000000000901');
 ASSERT c->>'correction_kind'='partial' AND c->>'corrected_gross_minor'='7500' AND c->>'gross_delta'='-2500',c::text;
 ASSERT pg_temp.due('01')=7500,'due reduced to corrected amount';
 ASSERT c->>'id'=pg_temp.approve('01','7500','0',r->>'fingerprint','d0b50000-0000-0000-0000-000000000901')->>'id','exact retry returns original';
END $$;
SELECT pg_temp.expect_error($q$SELECT pg_temp.approve('01','7000','0','x','d0b50000-0000-0000-0000-000000000901')$q$,'DRIVER_PAY_REQUEST_CONFLICT');
SELECT pg_temp.expect_error($q$SELECT pg_temp.review('01','5000')$q$,'DRIVER_PAY_LINE_ALREADY_CORRECTED');
SELECT pg_temp.expect_error($q$SELECT public.driver_pay_review_correction('d0b50000-0000-0000-0000-000000000a01','d0b50000-0000-0000-0000-000000000601')$q$,'DRIVER_PAY_LINE_ALREADY_CORRECTED');

-- 2. Partial reduction of a fully paid line: the paid excess becomes a credit.
DO $$ DECLARE r jsonb; BEGIN
 r:=pg_temp.review('02','4000');
 ASSERT r->>'reduction_minor'='0' AND r->>'credit_minor'='2000',r::text;
 PERFORM pg_temp.approve('02','4000','0',r->>'fingerprint',gen_random_uuid());
 ASSERT pg_temp.due('02')=0;
END $$;

-- 3. A stale review is refused once the balance moves.
DO $$ DECLARE r jsonb; BEGIN
 r:=pg_temp.review('03','4500','1125');
 ASSERT r->>'correction_kind'='replacement' AND r->>'gross_minor'='625' AND r->>'vat_minor'='125' AND r->>'additional_payable_minor'='625',r::text;
 ASSERT (r->'new_lock_credit'->>'offset_minor')='625','existing credit will offset the increase';
 PERFORM set_config('pay05b.fp',r->>'fingerprint',true);
END $$;
RESET ROLE;
INSERT INTO driver_pay.external_payments(id,org_id,driver_profile_id,currency,currency_exponent,amount_minor,paid_on,bank_reference,reference_key,request_id,request_fingerprint,reason,recorded_by)
VALUES('d0b50000-0000-0000-0000-000000000702','d0b50000-0000-0000-0000-000000000a01','d0b50000-0000-0000-0000-00000000dd01','GBP',2,100,current_date,'BANK-05B-2','bank-05b-2',gen_random_uuid(),'fixture','Synthetic','d0b50000-0000-0000-0000-0000000000a1');
INSERT INTO driver_pay.payment_allocations(org_id,payment_id,settlement_id,amount_minor) VALUES('d0b50000-0000-0000-0000-000000000a01','d0b50000-0000-0000-0000-000000000702','d0b50000-0000-0000-0000-000000000503',100);
SET LOCAL ROLE authenticated;
SELECT pg_temp.as_user('d0b50000-0000-0000-0000-0000000000a1');
SELECT pg_temp.expect_error($q$SELECT pg_temp.approve('03','4500','1125',current_setting('pay05b.fp'),gen_random_uuid())$q$,'DRIVER_PAY_CORRECTION_REVIEW_CHANGED');

-- 4. Replacement increase: separately locked obligation, offset by the credit.
DO $$ DECLARE r jsonb; c jsonb; extra jsonb; BEGIN
 r:=pg_temp.review('03','4500','1125');
 c:=pg_temp.approve('03','4500','1125',r->>'fingerprint',gen_random_uuid());
 ASSERT c->>'correction_kind'='replacement' AND c->>'gross_delta'='625';
 extra:=pg_temp.extra_lock((c->>'id')::uuid);
 ASSERT extra->>'kind'='correction' AND (extra->>'gross_minor')::numeric=625 AND (extra->>'vat_minor')::numeric=125,'increase locked separately';
 ASSERT extra->>'due_minor'='0','credit offset FIFO';
 ASSERT pg_temp.due('03')=4900,'original lock unchanged except the payment';
END $$;

-- 5. Negative line corrected towards zero is a partial correction that raises pay.
DO $$ DECLARE r jsonb; BEGIN
 r:=pg_temp.review('05','-200');
 ASSERT r->>'correction_kind'='partial' AND r->>'gross_minor'='300' AND r->>'additional_payable_minor'='300',r::text;
 PERFORM pg_temp.approve('05','-200','0',r->>'fingerprint',gen_random_uuid());
 ASSERT jsonb_array_length((SELECT jsonb_agg(x) FROM public.driver_pay_list_correction_details('d0b50000-0000-0000-0000-000000000a01','d0b50000-0000-0000-0000-000000000504') x))=1;
 ASSERT (SELECT x->>'original_gross_minor' FROM public.driver_pay_list_correction_details('d0b50000-0000-0000-0000-000000000a01','d0b50000-0000-0000-0000-000000000504') x)='-500';
END $$;
-- Full reversal still works on an uncorrected line and lists as such.
DO $$ DECLARE r jsonb; BEGIN
 r:=public.driver_pay_review_correction('d0b50000-0000-0000-0000-000000000a01','d0b50000-0000-0000-0000-000000000604');
 PERFORM public.driver_pay_approve_correction('d0b50000-0000-0000-0000-000000000a01','d0b50000-0000-0000-0000-000000000604',r->>'fingerprint','REV-FULL','Synthetic full reversal',gen_random_uuid());
 ASSERT EXISTS(SELECT 1 FROM public.driver_pay_list_correction_details('d0b50000-0000-0000-0000-000000000a01','d0b50000-0000-0000-0000-000000000504') x WHERE x->>'correction_kind'='full_reversal');
END $$;
SELECT pg_temp.expect_error('SELECT * FROM driver_pay.correction_details','permission denied');
RESET ROLE;

-- Ledger still reconciles; history is immutable; contribution uses corrected amounts.
DO $$ DECLARE r jsonb; src uuid; BEGIN
 FOR r IN SELECT driver_pay.reconcile_finance('d0b50000-0000-0000-0000-000000000a01','d0b50000-0000-0000-0000-00000000dd01') LOOP
  ASSERT r->>'difference_minor'='0','reconciled: '||r::text;
 END LOOP;
 SELECT source_id INTO src FROM driver_pay.locked_settlement_lines WHERE id='d0b50000-0000-0000-0000-000000000601';
 ASSERT driver_pay.corrected_gross('d0b50000-0000-0000-0000-000000000a01','earning',src,10000)=7500;
 ASSERT driver_pay.source_corrected_amount('d0b50000-0000-0000-0000-000000000a01','earning',src);
 SELECT source_id INTO src FROM driver_pay.locked_settlement_lines WHERE id='d0b50000-0000-0000-0000-000000000604';
 ASSERT NOT driver_pay.source_corrected_amount('d0b50000-0000-0000-0000-000000000a01','earning',src),'full reversal is not a corrected amount';
 ASSERT (SELECT count(*) FROM driver_pay.audit_events WHERE org_id='d0b50000-0000-0000-0000-000000000a01' AND action IN ('partially_corrected','replaced'))=4;
END $$;
SELECT pg_temp.expect_error('UPDATE driver_pay.correction_details SET evidence_reference=''x''','DRIVER_PAY_AGREEMENT_IMMUTABLE');
SELECT pg_temp.expect_error('DELETE FROM driver_pay.correction_details','DRIVER_PAY_AGREEMENT_IMMUTABLE');
-- Re-apply keeps every row.
CREATE TEMP TABLE details_before AS SELECT jsonb_agg(to_jsonb(x) ORDER BY correction_id) saved FROM driver_pay.correction_details x;
\ir ../migrations/20261218102000_driver_pay_05_partial_corrections.sql
DO $$ BEGIN
 ASSERT (SELECT saved IS NOT DISTINCT FROM (SELECT jsonb_agg(to_jsonb(x) ORDER BY correction_id) FROM driver_pay.correction_details x) FROM details_before);
 ASSERT NOT has_table_privilege('authenticated','driver_pay.correction_details','SELECT');
END $$;
\echo PASS: DRIVER PAY 05 PARTIAL AND REPLACEMENT CORRECTIONS
ROLLBACK;
