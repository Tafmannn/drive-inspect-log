\ir ../migrations/20261218101600_driver_pay_03_statement_delivery.sql
CREATE TEMP TABLE statement_test(label text PRIMARY KEY,doc jsonb);
GRANT SELECT,INSERT ON statement_test TO PUBLIC;
CREATE FUNCTION pg_temp.delivery_statement() RETURNS uuid LANGUAGE sql AS $$ SELECT (doc->>'id')::uuid FROM statement_test WHERE label='statement' $$;
CREATE FUNCTION pg_temp.delivery_recipient() RETURNS uuid LANGUAGE sql AS $$ SELECT (doc->>'id')::uuid FROM statement_test WHERE label='recipient' $$;
CREATE FUNCTION pg_temp.delivery_id() RETURNS uuid LANGUAGE sql AS $$ SELECT (doc->>'id')::uuid FROM statement_test WHERE label='delivery' $$;
GRANT EXECUTE ON FUNCTION pg_temp.delivery_statement(),pg_temp.delivery_recipient(),pg_temp.delivery_id() TO PUBLIC;
SET LOCAL ROLE authenticated;
SELECT pg_temp.as_user('d0300000-0000-0000-0000-0000000000a1');
INSERT INTO statement_test SELECT 'statement',public.driver_pay_issue_statement(pg_temp.ledger_org(),(x->>'id')::uuid,gen_random_uuid()) FROM public.driver_pay_list_locked_settlements(pg_temp.ledger_org(),pg_temp.leaver_driver()) x WHERE x->>'kind'='final';
SELECT pg_temp.denied('SELECT public.driver_pay_archive_statement_pdf(pg_temp.ledger_org(),pg_temp.delivery_statement(),gen_random_uuid(),NULL,NULL)','permission denied');
SELECT pg_temp.denied($q$SELECT public.driver_pay_verify_statement_recipient(pg_temp.ledger_org(),pg_temp.leaver_driver(),'wrong@example.test',true,'Independent check','Verified',gen_random_uuid())$q$,'DRIVER_PAY_RECIPIENT_DOES_NOT_MATCH_DRIVER_ACCOUNT');
INSERT INTO statement_test VALUES('recipient',public.driver_pay_verify_statement_recipient(pg_temp.ledger_org(),pg_temp.leaver_driver(),'03-leaver@example.test',true,'Independent check','Verified synthetic mailbox',gen_random_uuid()));
INSERT INTO statement_test VALUES('source',public.driver_pay_statement_source(pg_temp.ledger_org(),pg_temp.delivery_statement()));
DO $$ BEGIN ASSERT (SELECT doc->'payload'->'period'->>'cycle' FROM statement_test WHERE label='source')='final'; END $$;
SELECT pg_temp.denied($q$SELECT public.driver_pay_request_statement_delivery(pg_temp.ledger_org(),pg_temp.delivery_statement(),pg_temp.delivery_recipient(),'Synthetic send',gen_random_uuid())$q$,'DRIVER_PAY_STATEMENT_PDF_NOT_ARCHIVED');
SELECT pg_temp.as_user('d0300000-0000-0000-0000-0000000000d1');
SELECT pg_temp.denied('SELECT public.driver_pay_statement_source(pg_temp.ledger_org(),pg_temp.delivery_statement())','DRIVER_PAY_ADMIN_ONLY');
RESET ROLE;
SET LOCAL ROLE service_role;
-- This tests the archive contract only. The real PDF renderer is exercised by
-- Vitest, and no provider request is made by any SQL fixture.
DO $$ DECLARE m jsonb; b text:=encode(convert_to('%PDF-1.4'||repeat('x',120),'UTF8'),'base64'); BEGIN
 PERFORM pg_temp.denied(format('SELECT public.driver_pay_archive_statement_pdf(pg_temp.ledger_org(),pg_temp.delivery_statement(),%L,%L,%L)','d0300000-0000-0000-0000-0000000000d1',(SELECT doc->>'payload_hash' FROM statement_test WHERE label='source'),b),'DRIVER_PAY_STATEMENT_ACCESS_DENIED');
 m:=public.driver_pay_archive_statement_pdf(pg_temp.ledger_org(),pg_temp.delivery_statement(),'d0300000-0000-0000-0000-0000000000a1',(SELECT doc->>'payload_hash' FROM statement_test WHERE label='source'),b);
 ASSERT m->>'pdf_sha256'=encode(extensions.digest(decode(b,'base64'),'sha256'),'hex');
 ASSERT m->>'pdf_base64'=replace(b,chr(10),'');
 ASSERT m->>'pdf_sha256'=public.driver_pay_archive_statement_pdf(pg_temp.ledger_org(),pg_temp.delivery_statement(),'d0300000-0000-0000-0000-0000000000a1',(SELECT doc->>'payload_hash' FROM statement_test WHERE label='source'),'ignored_on_archive_retry')->>'pdf_sha256';
END $$;
RESET ROLE;
SET LOCAL ROLE authenticated;
SELECT pg_temp.as_user('d0300000-0000-0000-0000-0000000000a1');
DO $$ DECLARE req uuid:=gen_random_uuid(); q jsonb; BEGIN
 q:=public.driver_pay_request_statement_delivery(pg_temp.ledger_org(),pg_temp.delivery_statement(),pg_temp.delivery_recipient(),'Synthetic manual send',req);
 ASSERT q->>'id'=public.driver_pay_request_statement_delivery(pg_temp.ledger_org(),pg_temp.delivery_statement(),pg_temp.delivery_recipient(),'Synthetic manual send',req)->>'id';
 INSERT INTO statement_test VALUES('delivery',q);
 PERFORM pg_temp.denied($q$SELECT public.driver_pay_request_statement_delivery(pg_temp.ledger_org(),pg_temp.delivery_statement(),pg_temp.delivery_recipient(),'Duplicate',gen_random_uuid())$q$,'DRIVER_PAY_DUPLICATE_OR_AMBIGUOUS_STATEMENT_DELIVERY');
END $$;
SELECT pg_temp.denied('SELECT public.driver_pay_claim_statement_delivery(pg_temp.ledger_org(),pg_temp.delivery_id(),gen_random_uuid())','permission denied');
RESET ROLE;
SET LOCAL ROLE service_role;
DO $$ DECLARE m jsonb; BEGIN
 m:=public.driver_pay_claim_statement_delivery(pg_temp.ledger_org(),pg_temp.delivery_id(),'d0300000-0000-0000-0000-0000000000a1');
 ASSERT m->>'status'='claimed' AND m->>'email'='03-leaver@example.test';
 ASSERT public.driver_pay_claim_statement_delivery(pg_temp.ledger_org(),pg_temp.delivery_id(),'d0300000-0000-0000-0000-0000000000a1')->>'status'='sending';
 ASSERT public.driver_pay_finish_statement_delivery(pg_temp.ledger_org(),pg_temp.delivery_id(),'review_required',NULL,'SYNTHETIC_TIMEOUT');
 ASSERT NOT public.driver_pay_finish_statement_delivery(pg_temp.ledger_org(),pg_temp.delivery_id(),'accepted','fake',NULL);
 ASSERT public.driver_pay_claim_statement_delivery(pg_temp.ledger_org(),pg_temp.delivery_id(),'d0300000-0000-0000-0000-0000000000a1')->>'status'='review_required';
END $$;
RESET ROLE;
DO $$ BEGIN
 ASSERT NOT has_table_privilege('authenticated','driver_pay.statement_files','SELECT');
 ASSERT NOT has_table_privilege('service_role','driver_pay.statement_files','UPDATE');
 ASSERT EXISTS(SELECT 1 FROM driver_pay.audit_events WHERE entity_id=pg_temp.delivery_id() AND action='review_required');
END $$;
\ir ../migrations/20261218101600_driver_pay_03_statement_delivery.sql
\echo PASS: DRIVER PAY BATCH 03 PRIVATE STATEMENT ARCHIVE AND MANUAL DELIVERY CLAIM
