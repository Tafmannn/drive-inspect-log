-- Scratch/staging only; no provider calls. Migration must already be applied.
\set ON_ERROR_STOP 1
BEGIN;
INSERT INTO public.organisations(id,name) VALUES ('d9010000-0000-4000-8000-000000000001','Queue test org');
INSERT INTO public.invoices(id,org_id,invoice_number,client_name,subtotal,total)
VALUES ('d9010000-0000-4000-8000-000000000002','d9010000-0000-4000-8000-000000000001','AX26-QUEUE-TEST','Queue fixture',100,100);
DO $$
DECLARE
  org constant uuid := 'd9010000-0000-4000-8000-000000000001';
  inv constant uuid := 'd9010000-0000-4000-8000-000000000002';
  actor constant uuid := 'd9010000-0000-4000-8000-000000000003';
  q public.invoice_email_outbox;
  another public.invoice_email_outbox;
  other_org constant uuid := 'd9010000-0000-4000-8000-000000000005';
  stale_lease uuid;
  original_payload constant jsonb := '{"subject":"fixture","to":["client@example.invalid"]}';
  path text := org::text || '/pack-v1-' || inv::text || '/d9010000-0000-4000-8000-000000000004/AXENTRA_INV_AX26-QUEUE-TEST.pdf';
BEGIN
  ASSERT NOT has_table_privilege('authenticated','public.invoice_email_outbox','SELECT');
  ASSERT NOT has_function_privilege('authenticated','public.claim_invoice_email(uuid,uuid)','EXECUTE');
  ASSERT NOT has_function_privilege('anon','public.enqueue_invoice_email(uuid,uuid,uuid,text,text,text,text[],text[])','EXECUTE');
  q := public.enqueue_invoice_email(inv,org,actor,'actor@example.invalid','attempt-01','client@example.invalid','{}','{}');
  ASSERT q.status = 'awaiting_pack';
  another := public.enqueue_invoice_email(inv,org,actor,'actor@example.invalid','attempt-02','client@example.invalid','{}','{}');
  ASSERT q.id = another.id, 'second request must reuse active intent';
  BEGIN
    PERFORM public.enqueue_invoice_email(inv,org,actor,'actor@example.invalid','attempt-03','wrong@example.invalid','{}','{}');
    RAISE EXCEPTION 'different recipient was accepted';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'An email request already exists with different recipients' THEN RAISE; END IF;
  END;
  another := public.claim_invoice_email(org,q.id);
  ASSERT another.id IS NULL, 'must not dispatch without pack';
  BEGIN
    UPDATE public.invoices SET total=999 WHERE id=inv;
    RAISE EXCEPTION 'invoice mutation was accepted';
  EXCEPTION WHEN check_violation THEN NULL; END;
  UPDATE public.invoices SET pdf_url=path WHERE id=inv;
  q := public.claim_invoice_email(org,q.id);
  ASSERT q.status='sending' AND q.attempts=1 AND q.pdf_path=path;
  another := public.claim_invoice_email(org,q.id);
  ASSERT another.id IS NULL, 'second worker must not claim live lease';
  ASSERT NOT public.cancel_queued_invoice_email(q.id,org), 'cannot cancel in-flight request';
  ASSERT NOT public.finish_invoice_email(q.id,gen_random_uuid(),'accepted','provider-test',NULL), 'stale lease cannot finalize';
  ASSERT public.finish_invoice_email(q.id,q.lease_token,'accepted','provider-test',NULL);
  ASSERT (SELECT status='sent' AND sent_at IS NOT NULL FROM public.invoices WHERE id=inv);
  ASSERT (SELECT count(*)=1 FROM public.admin_audit_log WHERE after_state->>'queue_id'=q.id::text);
  ASSERT NOT public.finish_invoice_email(q.id,q.lease_token,'accepted','provider-test',NULL), 'must not duplicate audit';
  another := public.enqueue_invoice_email(inv,org,actor,'actor@example.invalid','attempt-04','client@example.invalid','{}','{}');
  ASSERT another.id=q.id, 'immediate repeat after acceptance must be coalesced';
  UPDATE public.invoice_email_outbox SET updated_at=now()-interval '2 minutes' WHERE id=q.id;
  another := public.enqueue_invoice_email(inv,org,actor,'actor@example.invalid','attempt-05','client@example.invalid','{}','{}');
  ASSERT another.status='queued' AND another.id<>q.id, 'deliberate resend after acceptance allowed';
  ASSERT NOT public.cancel_queued_invoice_email(another.id,other_org), 'cross-organisation cancel refused';
  q := public.claim_invoice_email(other_org,another.id);
  ASSERT q.id IS NULL, 'cross-organisation claim refused';
  ASSERT public.cancel_queued_invoice_email(another.id,org);

  -- Provider timeout, expired lease and bounded retries preserve the exact
  -- request; a stale worker cannot update a new worker's outcome.
  q := public.enqueue_invoice_email(inv,org,actor,'actor@example.invalid','attempt-06','client@example.invalid','{}','{}');
  q := public.claim_invoice_email(org,q.id);
  stale_lease := q.lease_token;
  UPDATE public.invoice_email_outbox SET provider_payload=original_payload,
    lease_expires_at=now()-interval '1 second' WHERE id=q.id;
  q := public.claim_invoice_email(org,q.id);
  ASSERT q.attempts=2 AND q.lease_token<>stale_lease AND q.provider_payload=original_payload;
  ASSERT NOT public.finish_invoice_email(q.id,stale_lease,'accepted','provider-stale',NULL);
  ASSERT public.finish_invoice_email(q.id,q.lease_token,'retry_wait',NULL,'PROVIDER_TIMEOUT');
  ASSERT (SELECT status='retry_wait' AND provider_payload=original_payload AND next_attempt_at>now()
    FROM public.invoice_email_outbox WHERE id=q.id);
  another := public.claim_invoice_email(org,q.id);
  ASSERT another.id IS NULL, 'retry backoff cannot be skipped';
  ASSERT NOT public.cancel_queued_invoice_email(q.id,org), 'possibly sent request cannot be cancelled';
  UPDATE public.invoice_email_outbox SET next_attempt_at=now()-interval '1 second', attempts=4 WHERE id=q.id;
  q := public.claim_invoice_email(org,q.id);
  ASSERT q.attempts=5;
  ASSERT public.finish_invoice_email(q.id,q.lease_token,'retry_wait',NULL,'PROVIDER_TIMEOUT');
  ASSERT (SELECT status='review_required' AND provider_payload=original_payload
    FROM public.invoice_email_outbox WHERE id=q.id), 'ambiguous exhausted attempts require manual review';
  another := public.enqueue_invoice_email(inv,org,actor,'actor@example.invalid','attempt-07','client@example.invalid','{}','{}');
  ASSERT another.id=q.id, 'ambiguous dispatch must not be blindly resent';
  ASSERT NOT public.cancel_queued_invoice_email(q.id,org);
END $$;
ROLLBACK;
