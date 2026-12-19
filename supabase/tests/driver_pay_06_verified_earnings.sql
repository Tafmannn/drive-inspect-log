-- Invoked by driver_pay_01_earnings.sql inside its disposable transaction.
RESET ROLE;
SELECT pg_temp.make_driver('recalc','[{"kind":"hourly","rate":"10","unit":"hour"},{"kind":"daily_guarantee","rate":"25","unit":"day"}]','{"mode":"fixed","rate":"20"}');
SELECT pg_temp.make_job('recalc','recalc',current_date-2);
INSERT INTO public.evidence_items(id,job_id,org_id,run_id,stage,category,storage_path,captured_at)
 SELECT 'd0300000-0000-0000-0000-00000000e601',job_id,'d0300000-0000-0000-0000-000000000a01',run_id,'delivery','document','synthetic/hours.pdf',now()
 FROM fixture_job WHERE label='recalc';
SET LOCAL ROLE authenticated;
SELECT pg_temp.as_user('d0300000-0000-0000-0000-0000000000a1');
DO $$ DECLARE e jsonb; BEGIN
 e:=pg_temp.approve(pg_temp.record('recalc',gen_random_uuid(),'{"approved_hours":"2"}'));
 ASSERT e->'earning'->>'gross_minor'='2000',e::text;
 ASSERT pg_temp.agg('recalc','day',current_date-2)->>'gross_minor'='500';
END $$;
RESET ROLE;
INSERT INTO driver_pay.settlement_cutoffs(org_id,driver_profile_id,starts_on,verified_reference,reason,created_by,request_id)
 SELECT 'd0300000-0000-0000-0000-000000000a01',driver_id,current_date-10,'Synthetic cutoff','Test','d0300000-0000-0000-0000-0000000000a1',gen_random_uuid()
 FROM fixture_driver WHERE label='recalc';
INSERT INTO driver_pay.opening_balances(org_id,driver_profile_id,currency,currency_exponent,signed_minor,cutoff,reference,reason,request_id,created_by)
 SELECT 'd0300000-0000-0000-0000-000000000a01',driver_id,'GBP',2,0,current_date-10,'Synthetic opening','Test',gen_random_uuid(),'d0300000-0000-0000-0000-0000000000a1'
 FROM fixture_driver WHERE label='recalc';
INSERT INTO driver_pay.locked_settlements(id,org_id,driver_profile_id,kind,currency,currency_exponent,net_minor,vat_minor,gross_minor,snapshot,review_fingerprint,reason,request_id,approved_by)
 SELECT 'd0300000-0000-0000-0000-00000000e602',e.org_id,e.driver_profile_id,'urgent_reimbursement',e.currency,e.currency_exponent,2500,0,2500,
 '{}','fixture','Synthetic locked earning',gen_random_uuid(),'d0300000-0000-0000-0000-0000000000a1'
 FROM driver_pay.earning_events e JOIN fixture_driver d ON d.driver_id=e.driver_profile_id WHERE d.label='recalc' AND e.event_kind='segment';
INSERT INTO driver_pay.locked_settlement_lines(id,org_id,settlement_id,source_kind,source_id,snapshot,net_minor,vat_minor,gross_minor)
 SELECT 'd0300000-0000-0000-0000-00000000e603',e.org_id,'d0300000-0000-0000-0000-00000000e602','earning',e.id,'{}',e.net_minor,e.vat_minor,e.gross_minor
 FROM driver_pay.earning_events e JOIN fixture_driver d ON d.driver_id=e.driver_profile_id WHERE d.label='recalc' AND e.event_kind='segment';
CREATE FUNCTION pg_temp.recalc_get() RETURNS jsonb LANGUAGE sql AS $$
 SELECT public.driver_pay_get_earning_correction('d0300000-0000-0000-0000-000000000a01','d0300000-0000-0000-0000-00000000e603')
$$;
CREATE FUNCTION pg_temp.recalc_propose(facts jsonb,doc uuid DEFAULT 'd0300000-0000-0000-0000-00000000e601',req uuid DEFAULT gen_random_uuid()) RETURNS jsonb LANGUAGE sql AS $$
 SELECT public.driver_pay_propose_earning_correction('d0300000-0000-0000-0000-000000000a01','d0300000-0000-0000-0000-00000000e603',facts,doc,'Verified time sheet',req)
$$;
CREATE FUNCTION pg_temp.recalc_approve(p jsonb,req uuid DEFAULT 'd0300000-0000-0000-0000-00000000e605') RETURNS jsonb LANGUAGE sql AS $$
 SELECT public.driver_pay_approve_partial_correction('d0300000-0000-0000-0000-000000000a01','d0300000-0000-0000-0000-00000000e603',
 p->'corrected'->>'net_minor',p->'corrected'->>'vat_minor',p->>'fingerprint','d0300000-0000-0000-0000-00000000e601','Independent time sheet check','Verified correction',req)
$$;
SET LOCAL ROLE authenticated;
SELECT pg_temp.as_user('d0300000-0000-0000-0000-0000000000d1');
SELECT pg_temp.denied('SELECT pg_temp.recalc_get()','DRIVER_PAY_ADMIN_ONLY');
SELECT pg_temp.as_user('d0300000-0000-0000-0000-0000000000b1');
SELECT pg_temp.denied('SELECT pg_temp.recalc_get()','DRIVER_PAY_ORGANISATION_NOT_FOUND');
SELECT pg_temp.as_user('d0300000-0000-0000-0000-0000000000a1');
DO $$ BEGIN ASSERT pg_temp.recalc_get()->'unlocked_day'->>'id' IS NOT NULL; END $$;
SELECT pg_temp.denied($q$ SELECT pg_temp.recalc_propose('{"approved_hours":"1"}') $q$,'DRIVER_PAY_LINKED_PERIOD_LOCK_REQUIRED');
RESET ROLE;
INSERT INTO driver_pay.locked_settlement_lines(org_id,settlement_id,source_kind,source_id,snapshot,net_minor,vat_minor,gross_minor)
 SELECT e.org_id,'d0300000-0000-0000-0000-00000000e602','earning',e.id,'{}',e.net_minor,e.vat_minor,e.gross_minor
 FROM driver_pay.earning_events e JOIN fixture_driver d ON d.driver_id=e.driver_profile_id WHERE d.label='recalc' AND e.event_kind='day';
SAVEPOINT paid_case;
INSERT INTO driver_pay.external_payments(id,org_id,driver_profile_id,currency,currency_exponent,amount_minor,paid_on,bank_reference,reference_key,request_id,request_fingerprint,reason,recorded_by)
 SELECT 'd0300000-0000-0000-0000-00000000e608',org_id,driver_profile_id,'GBP',2,2500,current_date,'TEST06','test06',gen_random_uuid(),'test','Synthetic payment',approved_by
 FROM driver_pay.locked_settlements WHERE id='d0300000-0000-0000-0000-00000000e602';
INSERT INTO driver_pay.payment_allocations VALUES('d0300000-0000-0000-0000-000000000a01','d0300000-0000-0000-0000-00000000e608','d0300000-0000-0000-0000-00000000e602',2500);
SET LOCAL ROLE authenticated;
DO $$ DECLARE r jsonb; BEGIN
 r:=pg_temp.recalc_propose('{"approved_hours":"1"}')->'preview';
 ASSERT r->>'combined_minor'='0' AND r->>'credit_offset_minor'='1000',r::text;
 PERFORM pg_temp.as_user('d0300000-0000-0000-0000-0000000000a2');
 PERFORM pg_temp.recalc_approve(r||jsonb_build_object('fingerprint','linked:'||(r->>'fingerprint')));
END $$;
RESET ROLE;
DO $$ BEGIN
 ASSERT EXISTS(SELECT 1 FROM driver_pay.credit_allocations ca JOIN driver_pay.driver_credits dc ON dc.id=ca.credit_id
 JOIN driver_pay.settlement_corrections c ON c.id=dc.source_id WHERE c.line_id='d0300000-0000-0000-0000-00000000e603' AND ca.amount_minor=1000);
END $$;
ROLLBACK TO paid_case;
SET LOCAL ROLE authenticated;
SELECT pg_temp.denied($q$ SELECT pg_temp.recalc_propose('{"approved_hours":"2"}') $q$,'DRIVER_PAY_CORRECTION_UNCHANGED');
SELECT pg_temp.denied($q$ SELECT pg_temp.recalc_propose('{"approved_hours":"3","rate":"100"}') $q$,'DRIVER_PAY_INVALID_WORK_FACTS');
SELECT pg_temp.denied($q$ SELECT pg_temp.recalc_propose('{"approved_hours":"3"}',gen_random_uuid()) $q$,'DRIVER_PAY_CORRECTION_DOCUMENT_REQUIRED');
DO $$ DECLARE p jsonb; q jsonb; BEGIN
 p:=pg_temp.recalc_propose('{"approved_hours":"3"}','d0300000-0000-0000-0000-00000000e601','d0300000-0000-0000-0000-00000000e604');
 ASSERT p->'original_facts'->>'approved_hours'='2' AND p->'proposal'->>'is_own'='true',p::text;
 ASSERT p->'preview'->'corrected'->>'gross_minor'='3000' AND p->'preview'->>'additional_payable_minor'='1000',p::text;
 q:=pg_temp.recalc_propose('{"approved_hours":"3"}','d0300000-0000-0000-0000-00000000e601','d0300000-0000-0000-0000-00000000e604');
 ASSERT q->'proposal'->>'id'=p->'proposal'->>'id';
END $$;
SELECT pg_temp.denied($q$ SELECT pg_temp.recalc_approve(pg_temp.recalc_get()->'preview') $q$,'DRIVER_PAY_INDEPENDENT_CORRECTION_CHECK_REQUIRED');
SELECT pg_temp.as_user('d0300000-0000-0000-0000-0000000000a2');
SELECT pg_temp.denied($q$ SELECT public.driver_pay_review_partial_correction('d0300000-0000-0000-0000-000000000a01','d0300000-0000-0000-0000-00000000e603','4000','0') $q$,'DRIVER_PAY_CORRECTION_AMOUNT_NOT_VERIFIED');
-- Inject a failure on entry two to prove the first write is rolled back.
RESET ROLE;
CREATE FUNCTION pg_temp.reject_linked_detail() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'TEST_SECOND_ENTRY_REJECTED'; END $$;
CREATE TRIGGER reject_linked_detail BEFORE INSERT ON driver_pay.correction_details
 FOR EACH ROW WHEN (NEW.linked_parent IS NOT NULL) EXECUTE FUNCTION pg_temp.reject_linked_detail();
SET LOCAL ROLE authenticated;
SELECT pg_temp.denied($q$SELECT pg_temp.recalc_approve(r||jsonb_build_object('fingerprint','linked:'||(r->>'fingerprint')))
 FROM (SELECT pg_temp.recalc_get()->'preview' r) t$q$,'TEST_SECOND_ENTRY_REJECTED');
RESET ROLE;
DO $$ BEGIN
 ASSERT NOT EXISTS(SELECT 1 FROM driver_pay.settlement_corrections WHERE settlement_id='d0300000-0000-0000-0000-00000000e602');
END $$;
DROP TRIGGER reject_linked_detail ON driver_pay.correction_details;
SET LOCAL ROLE authenticated;
DO $$ DECLARE p jsonb; c jsonb; BEGIN
 p:=pg_temp.recalc_get();
 ASSERT p->'proposal'->>'is_own'='false' AND p->'preview'->>'gross_minor'='1000',p::text;
 ASSERT p->'preview'->'linked'->'corrected'->>'gross_minor'='0' AND p->'preview'->>'combined_minor'='500',p::text;
 PERFORM pg_temp.denied($q$SELECT pg_temp.recalc_approve(pg_temp.recalc_get()->'preview')$q$,'DRIVER_PAY_CORRECTION_REVIEW_CHANGED');
 p:=jsonb_set(p,'{preview,fingerprint}',to_jsonb('linked:'||(p->'preview'->>'fingerprint')));
 c:=pg_temp.recalc_approve(p->'preview');
 ASSERT c->>'corrected_gross_minor'='3000' AND c->>'gross_delta'='1000',c::text;
 ASSERT pg_temp.recalc_approve(p->'preview')->>'id'=c->>'id','exact retry';
END $$;
RESET ROLE;
DO $$ DECLARE org uuid:='d0300000-0000-0000-0000-000000000a01'; c uuid; e uuid; BEGIN
 SELECT id INTO c FROM driver_pay.settlement_corrections WHERE line_id='d0300000-0000-0000-0000-00000000e603';
 SELECT source_id INTO e FROM driver_pay.locked_settlement_lines WHERE id='d0300000-0000-0000-0000-00000000e603';
 ASSERT EXISTS(SELECT 1 FROM driver_pay.correction_details d WHERE d.linked_parent=c AND d.corrected_gross_minor=0 AND driver_pay.correction_evidence_current(org,d.correction_id));
 ASSERT (driver_pay.settlement_amounts('d0300000-0000-0000-0000-00000000e602')->>'due_minor')::numeric=2000;
 ASSERT driver_pay.source_current(org,'earning',e)='payable';
 ASSERT driver_pay.source_current(org,'correction',c)='payable';
 ASSERT (SELECT gross_minor FROM driver_pay.earning_events WHERE id=e)=2000;
 ASSERT (SELECT count(*) FROM driver_pay.earning_correction_proposals WHERE line_id='d0300000-0000-0000-0000-00000000e603')=1;
 ASSERT NOT has_table_privilege('authenticated','driver_pay.earning_correction_proposals','SELECT');
 ASSERT NOT has_function_privilege('authenticated','driver_pay.verified_source_correction(uuid,uuid,numeric,numeric)','EXECUTE');
END $$;
SAVEPOINT repeat_case;
SELECT pg_temp.as_user('d0300000-0000-0000-0000-0000000000a2');
SELECT public.driver_pay_approve_adjustment('d0300000-0000-0000-0000-000000000a01',
 (SELECT source_id FROM driver_pay.locked_settlement_lines WHERE id='d0300000-0000-0000-0000-00000000e603'),
 '4','Existing fixed bonus 06','Synthetic bonus',gen_random_uuid());
SET LOCAL ROLE authenticated;
DO $$ DECLARE r jsonb; q jsonb; req uuid:=gen_random_uuid(); BEGIN
 ASSERT pg_temp.recalc_get()->'original_facts'->>'approved_hours'='3';
 ASSERT pg_temp.recalc_get()->'proposal'='null'::jsonb;
 r:=pg_temp.recalc_propose('{"approved_hours":"2"}')->'preview';
 ASSERT r->'original'->>'gross_minor'='3000' AND r->>'gross_minor'='-1000' AND r->>'combined_minor'='-500',r::text;
 ASSERT r->'linked'->'original'->>'gross_minor'='0',r::text;
 PERFORM pg_temp.as_user('d0300000-0000-0000-0000-0000000000a1');
 r:=r||jsonb_build_object('fingerprint','linked:'||(r->>'fingerprint'));
 q:=pg_temp.recalc_approve(r,req);
 ASSERT q->>'id'=pg_temp.recalc_approve(r,req)->>'id';
END $$;
RESET ROLE;
DO $$ DECLARE org uuid:='d0300000-0000-0000-0000-000000000a01'; BEGIN
 ASSERT (SELECT count(*) FROM driver_pay.settlement_corrections sc WHERE sc.line_id='d0300000-0000-0000-0000-00000000e603')=2;
 ASSERT NOT EXISTS(SELECT 1 FROM driver_pay.settlement_corrections sc WHERE sc.settlement_id='d0300000-0000-0000-0000-00000000e602' AND NOT driver_pay.correction_evidence_current(org,sc.id));
 ASSERT (SELECT sum(sc.gross_delta) FROM driver_pay.settlement_corrections sc WHERE sc.settlement_id='d0300000-0000-0000-0000-00000000e602')=0;
 ASSERT (driver_pay.effective_lock_line(org,'d0300000-0000-0000-0000-00000000e603')).gross_minor=2000;
END $$;
ROLLBACK TO repeat_case;
DO $$ DECLARE org uuid:='d0300000-0000-0000-0000-000000000a01'; c uuid; e uuid; BEGIN
 SELECT id INTO c FROM driver_pay.settlement_corrections WHERE line_id='d0300000-0000-0000-0000-00000000e603';
 SELECT source_id INTO e FROM driver_pay.locked_settlement_lines WHERE id='d0300000-0000-0000-0000-00000000e603';
 UPDATE public.evidence_items SET review_status='rejected' WHERE id='d0300000-0000-0000-0000-00000000e601';
 ASSERT NOT EXISTS(SELECT 1 FROM driver_pay.correction_details d WHERE d.linked_parent=c AND driver_pay.correction_evidence_current(org,d.correction_id));
 ASSERT driver_pay.source_current(org,'earning',e)='held:DRIVER_PAY_CORRECTION_EVIDENCE_CHANGED',coalesce(driver_pay.source_current(org,'earning',e),'NULL')||'; doc='||(SELECT to_jsonb(x)::text FROM public.evidence_items x WHERE id='d0300000-0000-0000-0000-00000000e601');
 ASSERT driver_pay.source_current(org,'correction',c)='held:DRIVER_PAY_CORRECTION_EVIDENCE_CHANGED',coalesce(driver_pay.source_current(org,'correction',c),'NULL');
END $$;
SELECT pg_temp.denied('DELETE FROM driver_pay.earning_correction_proposals','DRIVER_PAY_AGREEMENT_IMMUTABLE');
\echo PASS: DRIVER PAY VERIFIED EARNING RECALCULATION, INDEPENDENT APPROVAL AND STALE EVIDENCE HOLD

DO $$ DECLARE w driver_pay.work_records%ROWTYPE; result jsonb; BEGIN
 SELECT x.* INTO STRICT w FROM driver_pay.work_records x JOIN fixture_job j ON j.segment_id=x.segment_id WHERE j.label='week1';
 SELECT driver_pay.correction_periods(w,e.calculation_result) INTO result FROM driver_pay.earning_events e
 JOIN driver_pay.evidence_approvals a ON e.approval_id=a.id WHERE a.work_record_id=w.id;
 ASSERT result->0->>'period_kind'='week' AND result->0->'result'->>'gross_minor'='30000',result::text;
 ASSERT EXISTS(SELECT 1 FROM driver_pay.earning_correction_proposals WHERE source_snapshot->'period_reviews'->0->'context'->>'day_other_base_minor'='3000');
END $$;
\echo PASS: DAY GUARANTEE AND WEEKLY RETAINER RECOMPUTATION
