-- Batch 06g: a negative period credit nets against outstanding obligations and
-- blocks cash while unused, like a correction credit. A negative period credit
-- from a held settlement waits for review. Advances are unchanged.
-- Synthetic trusted ledger fixtures inside the caller's rolled-back transaction.
DO $$ BEGIN
 IF shobj_description((SELECT oid FROM pg_database WHERE datname=current_database()),'pg_database') IS DISTINCT FROM 'axentra-local-disposable' THEN RAISE EXCEPTION 'REFUSE_NON_DISPOSABLE_DB'; END IF;
END $$;
RESET ROLE;
CREATE OR REPLACE FUNCTION pg_temp.expect_error_6g(p_sql text,p_pattern text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
 BEGIN EXECUTE p_sql; EXCEPTION WHEN OTHERS THEN
 IF SQLERRM !~* p_pattern THEN RAISE EXCEPTION 'expected /%/ got %',p_pattern,SQLERRM; END IF; RETURN; END;
 RAISE EXCEPTION 'unexpected success: %',p_sql;
END $$;
INSERT INTO public.organisations(id,name) VALUES('d0b6a000-0000-0000-0000-000000000a01','Synthetic Pay 06g');
INSERT INTO auth.users(id,email) VALUES('d0b6a000-0000-0000-0000-0000000000a1','06g-admin@example.test'),('d0b6a000-0000-0000-0000-0000000000d1','06g-driver@example.test');
INSERT INTO public.user_profiles(auth_user_id,org_id,role,account_status,email) VALUES
 ('d0b6a000-0000-0000-0000-0000000000a1','d0b6a000-0000-0000-0000-000000000a01','admin','active','06g-admin@example.test'),
 ('d0b6a000-0000-0000-0000-0000000000d1','d0b6a000-0000-0000-0000-000000000a01','driver','active','06g-driver@example.test')
ON CONFLICT(auth_user_id) DO UPDATE SET org_id=excluded.org_id,role=excluded.role,account_status=excluded.account_status;
INSERT INTO public.driver_profiles(id,user_id,org_id,full_name) VALUES('d0b6a000-0000-0000-0000-00000000dd01','d0b6a000-0000-0000-0000-0000000000d1','d0b6a000-0000-0000-0000-000000000a01','Driver 06g');
INSERT INTO driver_pay.settlement_cutoffs(org_id,driver_profile_id,starts_on,verified_reference,reason,created_by,request_id)
VALUES('d0b6a000-0000-0000-0000-000000000a01','d0b6a000-0000-0000-0000-00000000dd01',current_date-60,'Synthetic cutoff','Synthetic','d0b6a000-0000-0000-0000-0000000000a1',gen_random_uuid());
INSERT INTO driver_pay.opening_balances(org_id,driver_profile_id,currency,currency_exponent,signed_minor,cutoff,reference,reason,request_id,created_by)
VALUES('d0b6a000-0000-0000-0000-000000000a01','d0b6a000-0000-0000-0000-00000000dd01','GBP',2,0,current_date-60,'Synthetic','Fixture only',gen_random_uuid(),'d0b6a000-0000-0000-0000-0000000000a1');
-- S1 (oldest) 1000 due and S2 500 due, both unpaid; N1 nets negative. Each
-- later negative settlement is inserted when it is locked, as in the real path.
INSERT INTO driver_pay.locked_settlements(id,org_id,driver_profile_id,driver_name,organisation_name,kind,currency,currency_exponent,net_minor,vat_minor,gross_minor,snapshot,review_fingerprint,reason,request_id,approved_by,approved_at)
SELECT ('d0b6a000-0000-0000-0000-0000000005'||n)::uuid,'d0b6a000-0000-0000-0000-000000000a01','d0b6a000-0000-0000-0000-00000000dd01','x','x','urgent_reimbursement','GBP',2,g,0,g,'{}','fixture','Synthetic lock',gen_random_uuid(),'d0b6a000-0000-0000-0000-0000000000a1',now()-make_interval(days=>d)
FROM (VALUES('01',1000,6),('02',500,5),('11',-1200,4)) v(n,g,d);
CREATE FUNCTION pg_temp.due6g(p text) RETURNS numeric LANGUAGE sql AS $$
 SELECT (driver_pay.settlement_amounts(('d0b6a000-0000-0000-0000-0000000005'||p)::uuid)->>'due_minor')::numeric $$;
CREATE FUNCTION pg_temp.lock6g(p text) RETURNS void LANGUAGE sql AS $$
 SELECT driver_pay.apply_lock_credits(s) FROM driver_pay.locked_settlements s WHERE s.id=('d0b6a000-0000-0000-0000-0000000005'||p)::uuid $$;
CREATE FUNCTION pg_temp.credit6g(p text) RETURNS numeric LANGUAGE sql AS $$
 SELECT c.amount_minor-coalesce((SELECT sum(a.amount_minor) FROM driver_pay.credit_allocations a WHERE a.credit_id=c.id),0)
 FROM driver_pay.driver_credits c WHERE c.source_kind='negative_settlement' AND c.source_id=('d0b6a000-0000-0000-0000-0000000005'||p)::uuid $$;

-- 1. Locking a negative period (-1200) nets the credit against the oldest
-- outstanding obligations straight away, as the lock path really does it.
SELECT pg_temp.lock6g('11');
DO $$ BEGIN
 ASSERT pg_temp.credit6g('11')=0, 'whole negative period credit applied';
 ASSERT pg_temp.due6g('01')=0, 'oldest obligation fully offset';
 ASSERT pg_temp.due6g('02')=300, 'remaining credit offsets the next obligation';
 ASSERT pg_temp.due6g('11')=0, 'a negative settlement owes nothing itself';
 ASSERT (SELECT r->>'difference_minor' FROM driver_pay.reconcile_finance('d0b6a000-0000-0000-0000-000000000a01','d0b6a000-0000-0000-0000-00000000dd01') r)='0','ledger reconciles';
END $$;

-- 2. Cash cannot be allocated while an unused negative period credit could pay
-- the settlement. Netting is switched off for this one lock to reach the guard.
INSERT INTO driver_pay.external_payments(id,org_id,driver_profile_id,currency,currency_exponent,amount_minor,paid_on,bank_reference,reference_key,request_id,request_fingerprint,reason,recorded_by)
VALUES('d0b6a000-0000-0000-0000-000000000701','d0b6a000-0000-0000-0000-000000000a01','d0b6a000-0000-0000-0000-00000000dd01','GBP',2,250,current_date,'BANK-06G-1','bank-06g-1',gen_random_uuid(),'fixture','Synthetic','d0b6a000-0000-0000-0000-0000000000a1');
INSERT INTO driver_pay.locked_settlements(id,org_id,driver_profile_id,driver_name,organisation_name,kind,currency,currency_exponent,net_minor,vat_minor,gross_minor,snapshot,review_fingerprint,reason,request_id,approved_by,approved_at)
VALUES('d0b6a000-0000-0000-0000-000000000512','d0b6a000-0000-0000-0000-000000000a01','d0b6a000-0000-0000-0000-00000000dd01','x','x','urgent_reimbursement','GBP',2,-50,0,-50,'{}','fixture','Synthetic lock',gen_random_uuid(),'d0b6a000-0000-0000-0000-0000000000a1',now()-interval '3 days');
ALTER TABLE driver_pay.driver_credits DISABLE TRIGGER correction_credit_netting;
SELECT pg_temp.lock6g('12');
ALTER TABLE driver_pay.driver_credits ENABLE TRIGGER correction_credit_netting;
DO $$ BEGIN ASSERT pg_temp.credit6g('12')=50 AND pg_temp.due6g('02')=300; END $$;
SELECT pg_temp.expect_error_6g($q$INSERT INTO driver_pay.payment_allocations(org_id,payment_id,settlement_id,amount_minor)
VALUES('d0b6a000-0000-0000-0000-000000000a01','d0b6a000-0000-0000-0000-000000000701','d0b6a000-0000-0000-0000-000000000502',250);$q$,'DRIVER_PAY_UNUSED_CREDIT_AVAILABLE');
DO $$ BEGIN
 ASSERT driver_pay.net_available_credits('d0b6a000-0000-0000-0000-000000000a01','d0b6a000-0000-0000-0000-00000000dd01','GBP',2,true)=50,'netting applies the negative period credit';
 ASSERT pg_temp.due6g('02')=250;
 ASSERT driver_pay.net_available_credits('d0b6a000-0000-0000-0000-000000000a01','d0b6a000-0000-0000-0000-00000000dd01','GBP',2,true)=0,'netting is idempotent';
END $$;
INSERT INTO driver_pay.payment_allocations(org_id,payment_id,settlement_id,amount_minor)
VALUES('d0b6a000-0000-0000-0000-000000000a01','d0b6a000-0000-0000-0000-000000000701','d0b6a000-0000-0000-0000-000000000502',250);
DO $$ BEGIN
 ASSERT pg_temp.due6g('02')=0;
 ASSERT (SELECT sum(a.amount_minor) FROM driver_pay.credit_allocations a JOIN driver_pay.driver_credits c ON c.id=a.credit_id
  WHERE c.driver_profile_id='d0b6a000-0000-0000-0000-00000000dd01')=1250, 'only the negative period credits were applied, nothing invented';
END $$;

-- 3. A negative period credit from a held settlement (its source changed) is
-- neither spent automatically nor allowed to block cash.
INSERT INTO driver_pay.locked_settlements(id,org_id,driver_profile_id,driver_name,organisation_name,kind,currency,currency_exponent,net_minor,vat_minor,gross_minor,snapshot,review_fingerprint,reason,request_id,approved_by,approved_at)
VALUES('d0b6a000-0000-0000-0000-000000000513','d0b6a000-0000-0000-0000-000000000a01','d0b6a000-0000-0000-0000-00000000dd01','x','x','urgent_reimbursement','GBP',2,-70,0,-70,'{}','fixture','Synthetic lock',gen_random_uuid(),'d0b6a000-0000-0000-0000-0000000000a1',now()-interval '2 days');
INSERT INTO driver_pay.locked_settlement_lines(id,org_id,settlement_id,source_kind,source_id,snapshot,net_minor,vat_minor,gross_minor)
VALUES('d0b6a000-0000-0000-0000-000000000613','d0b6a000-0000-0000-0000-000000000a01','d0b6a000-0000-0000-0000-000000000513','expense',gen_random_uuid(),'{}',-70,0,-70);
DO $$ BEGIN ASSERT driver_pay.unreversed_hold('d0b6a000-0000-0000-0000-000000000513'),'fixture: N3 is held'; END $$;
INSERT INTO driver_pay.locked_settlements(id,org_id,driver_profile_id,driver_name,organisation_name,kind,currency,currency_exponent,net_minor,vat_minor,gross_minor,snapshot,review_fingerprint,reason,request_id,approved_by,approved_at)
VALUES('d0b6a000-0000-0000-0000-000000000503','d0b6a000-0000-0000-0000-000000000a01','d0b6a000-0000-0000-0000-00000000dd01','x','x','urgent_reimbursement','GBP',2,400,0,400,'{}','fixture','Synthetic lock',gen_random_uuid(),'d0b6a000-0000-0000-0000-0000000000a1',now()-interval '1 day');
SELECT pg_temp.lock6g('13');
DO $$ BEGIN
 ASSERT pg_temp.credit6g('13')=70, 'held negative period credit is not spent';
 ASSERT pg_temp.due6g('03')=400;
END $$;
INSERT INTO driver_pay.external_payments(id,org_id,driver_profile_id,currency,currency_exponent,amount_minor,paid_on,bank_reference,reference_key,request_id,request_fingerprint,reason,recorded_by)
VALUES('d0b6a000-0000-0000-0000-000000000702','d0b6a000-0000-0000-0000-000000000a01','d0b6a000-0000-0000-0000-00000000dd01','GBP',2,400,current_date,'BANK-06G-2','bank-06g-2',gen_random_uuid(),'fixture','Synthetic','d0b6a000-0000-0000-0000-0000000000a1');
INSERT INTO driver_pay.payment_allocations(org_id,payment_id,settlement_id,amount_minor)
VALUES('d0b6a000-0000-0000-0000-000000000a01','d0b6a000-0000-0000-0000-000000000702','d0b6a000-0000-0000-0000-000000000503',400);
DO $$ BEGIN ASSERT pg_temp.due6g('03')=0, 'a held negative period credit does not block cash'; END $$;

-- 4. Advance credits keep their behaviour: they do not block cash.
INSERT INTO driver_pay.locked_settlements(id,org_id,driver_profile_id,driver_name,organisation_name,kind,currency,currency_exponent,net_minor,vat_minor,gross_minor,snapshot,review_fingerprint,reason,request_id,approved_by,approved_at)
VALUES('d0b6a000-0000-0000-0000-000000000504','d0b6a000-0000-0000-0000-000000000a01','d0b6a000-0000-0000-0000-00000000dd01','x','x','urgent_reimbursement','GBP',2,200,0,200,'{}','fixture','Synthetic lock',gen_random_uuid(),'d0b6a000-0000-0000-0000-0000000000a1',now());
INSERT INTO driver_pay.external_payments(id,org_id,driver_profile_id,currency,currency_exponent,amount_minor,paid_on,bank_reference,reference_key,request_id,request_fingerprint,reason,recorded_by)
VALUES('d0b6a000-0000-0000-0000-000000000703','d0b6a000-0000-0000-0000-000000000a01','d0b6a000-0000-0000-0000-00000000dd01','GBP',2,300,current_date,'BANK-06G-3','bank-06g-3',gen_random_uuid(),'fixture','Synthetic','d0b6a000-0000-0000-0000-0000000000a1');
INSERT INTO driver_pay.driver_credits(org_id,driver_profile_id,currency,currency_exponent,source_kind,source_id,amount_minor)
VALUES('d0b6a000-0000-0000-0000-000000000a01','d0b6a000-0000-0000-0000-00000000dd01','GBP',2,'payment','d0b6a000-0000-0000-0000-000000000703',100);
INSERT INTO driver_pay.payment_allocations(org_id,payment_id,settlement_id,amount_minor)
VALUES('d0b6a000-0000-0000-0000-000000000a01','d0b6a000-0000-0000-0000-000000000703','d0b6a000-0000-0000-0000-000000000504',200);
DO $$ BEGIN
 ASSERT pg_temp.due6g('04')=0, 'advance credit does not block cash';
 ASSERT (SELECT r->>'difference_minor' FROM driver_pay.reconcile_finance('d0b6a000-0000-0000-0000-000000000a01','d0b6a000-0000-0000-0000-00000000dd01') r)='0','ledger reconciles';
 ASSERT NOT has_function_privilege('authenticated','driver_pay.netting_credit(uuid)','EXECUTE');
 ASSERT NOT has_function_privilege('anon','driver_pay.netting_credit(uuid)','EXECUTE');
END $$;
\echo PASS: DRIVER PAY 06G NEGATIVE PERIOD CREDIT NETTING AND PAYMENT GUARD
