\ir ../migrations/20261218101300_driver_pay_03_final_settlement.sql
-- Use automation fixture whose only approved job falls in the still-open
-- settlement cycle when the driver leaves before the next normal cycle end.
SELECT pg_temp.make_driver('leaver','[{"kind":"per_job","rate":"100","unit":"job"}]','{"mode":"full_agreed"}');
SELECT pg_temp.make_job('leaver-work','leaver',current_date-2);
INSERT INTO driver_pay.settlement_cutoffs(org_id,driver_profile_id,starts_on,verified_reference,reason,created_by,request_id)
SELECT pg_temp.ledger_org(),driver_id,current_date-14,'Synthetic only','Synthetic cutoff','d0300000-0000-0000-0000-0000000000f1',gen_random_uuid() FROM fixture_driver WHERE label='leaver';
CREATE FUNCTION pg_temp.leaver_driver() RETURNS uuid LANGUAGE sql AS $$ SELECT driver_id FROM fixture_driver WHERE label='leaver' $$;
CREATE FUNCTION pg_temp.leaver_preview() RETURNS jsonb LANGUAGE sql AS $$ SELECT public.driver_pay_review_final_settlement(pg_temp.ledger_org(),pg_temp.leaver_driver(),current_date-1) $$;
CREATE FUNCTION pg_temp.leaver_approve(p_fingerprint text,p_req uuid DEFAULT gen_random_uuid()) RETURNS jsonb LANGUAGE sql AS $$
 SELECT public.driver_pay_approve_final_settlement(pg_temp.ledger_org(),pg_temp.leaver_driver(),current_date-1,p_fingerprint,'Verified last day','Synthetic final review',p_req) $$;
GRANT EXECUTE ON FUNCTION pg_temp.leaver_driver(),pg_temp.leaver_preview(),pg_temp.leaver_approve(text,uuid) TO PUBLIC;
SET LOCAL ROLE authenticated;
SELECT pg_temp.as_user('d0300000-0000-0000-0000-0000000000d1');
SELECT pg_temp.denied('SELECT pg_temp.leaver_preview()','DRIVER_PAY_ADMIN_ONLY');
SELECT pg_temp.as_user('d0300000-0000-0000-0000-0000000000b1');
SELECT pg_temp.denied('SELECT pg_temp.leaver_preview()','DRIVER_PAY_ORGANISATION_NOT_FOUND');
SELECT pg_temp.as_user('d0300000-0000-0000-0000-0000000000a1');
SELECT pg_temp.denied('SELECT pg_temp.leaver_preview()','DRIVER_PAY_VERIFIED_OPENING_REQUIRED');
SELECT pg_temp.as_user('d0300000-0000-0000-0000-0000000000f1');
SELECT public.driver_pay_verify_opening_balance(pg_temp.ledger_org(),pg_temp.leaver_driver(),'GBP',2::smallint,'-1000','Synthetic verified opening','Test only',gen_random_uuid());
SELECT pg_temp.as_user('d0300000-0000-0000-0000-0000000000a1');
DO $$ DECLARE m jsonb; BEGIN
 m:=pg_temp.leaver_preview();
 ASSERT jsonb_array_length(m->'exceptions')>0;
 PERFORM pg_temp.denied(format('SELECT pg_temp.leaver_approve(%L)',m->>'fingerprint'),'DRIVER_PAY_FINAL_REVIEW_BLOCKED');
END $$;
-- A pre-cutoff scheduled job actually inspected after cutoff cannot disappear
-- from final reconciliation just because the planned date was historical.
RESET ROLE;
UPDATE public.jobs SET job_date=current_date-15 WHERE id=(SELECT job_id FROM fixture_job WHERE label='leaver-work');
SET LOCAL ROLE authenticated;
SELECT pg_temp.as_user('d0300000-0000-0000-0000-0000000000a1');
DO $$ BEGIN
 ASSERT EXISTS(SELECT 1 FROM jsonb_array_elements(pg_temp.leaver_preview()->'exceptions') x WHERE x->>'exception'='unresolved_or_later_job');
END $$;
RESET ROLE;
UPDATE public.jobs SET job_date=current_date-2 WHERE id=(SELECT job_id FROM fixture_job WHERE label='leaver-work');
SET LOCAL ROLE authenticated;
SELECT pg_temp.as_user('d0300000-0000-0000-0000-0000000000a1');
SELECT pg_temp.approve(pg_temp.record('leaver-work'));
DO $$ DECLARE m jsonb; final jsonb; req uuid:=gen_random_uuid(); BEGIN
 m:=pg_temp.leaver_preview();
 ASSERT jsonb_array_length(m->'exceptions')=0,m::text;
 ASSERT m->'totals'->0->>'gross_minor'='10000';
 ASSERT m->'credit'->>'offset_minor'='1000';
 PERFORM pg_temp.denied(format('SELECT pg_temp.leaver_approve(%L)',repeat('0',64)),'DRIVER_PAY_FINAL_REVIEW_CHANGED');
 final:=pg_temp.leaver_approve(m->>'fingerprint',req);
 ASSERT final->>'id'=pg_temp.leaver_approve(m->>'fingerprint',req)->>'id';
 ASSERT EXISTS(SELECT 1 FROM public.driver_pay_list_locked_settlements(pg_temp.ledger_org(),pg_temp.leaver_driver()) x WHERE x->>'kind'='final' AND x->>'due_minor'='9000');
 ASSERT EXISTS(SELECT 1 FROM public.driver_pay_list_final_reviews(pg_temp.ledger_org()) x WHERE x->>'id'=final->>'id');
 ASSERT EXISTS(SELECT 1 FROM public.driver_pay_reconcile_finance(pg_temp.ledger_org(),pg_temp.leaver_driver()) x WHERE x->>'difference_minor'='0');
 PERFORM pg_temp.denied('SELECT pg_temp.leaver_preview()','DRIVER_PAY_FINAL_ALREADY_REVIEWED');
END $$;
RESET ROLE;
DO $$ BEGIN
 ASSERT (SELECT count(*) FROM driver_pay.draft_sources(pg_temp.ledger_org(),pg_temp.leaver_driver(),current_date+1))=0,'cannot pay leaver source again';
 ASSERT NOT EXISTS(SELECT 1 FROM driver_pay.external_payments WHERE driver_profile_id=pg_temp.leaver_driver());
END $$;
\ir ../migrations/20261218101300_driver_pay_03_final_settlement.sql
DO $$ BEGIN ASSERT (SELECT count(*) FROM driver_pay.final_reviews WHERE driver_profile_id=pg_temp.leaver_driver())=1; END $$;
\echo PASS: DRIVER PAY BATCH 03 FINAL SETTLEMENT AND CARRY CREDIT
