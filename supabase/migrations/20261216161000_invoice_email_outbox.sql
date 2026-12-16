-- Durable send intent. Private service-role-only table; the browser never sees
-- signed URLs, provider payloads, or other organisations' queued messages.
CREATE TABLE IF NOT EXISTS public.invoice_email_outbox (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  invoice_id uuid NOT NULL REFERENCES public.invoices(id) ON DELETE CASCADE,
  org_id uuid NOT NULL REFERENCES public.organisations(id),
  requested_by uuid NOT NULL,
  actor_email text NOT NULL,
  attempt_id text NOT NULL CHECK (attempt_id ~ '^[A-Za-z0-9-]{8,64}$'),
  recipient text NOT NULL,
  cc text[] NOT NULL DEFAULT '{}',
  bcc text[] NOT NULL DEFAULT '{}',
  status text NOT NULL CHECK (status IN ('awaiting_pack','queued','sending','retry_wait','accepted','failed','review_required','cancelled')),
  pdf_path text,
  provider_payload jsonb,
  provider_id text,
  attempts integer NOT NULL DEFAULT 0,
  first_attempt_at timestamptz,
  lease_token uuid,
  lease_expires_at timestamptz,
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  error_code text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (invoice_id, attempt_id)
);
ALTER TABLE public.invoice_email_outbox ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.invoice_email_outbox FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.invoice_email_outbox TO service_role;
CREATE UNIQUE INDEX IF NOT EXISTS invoice_email_outbox_one_active ON public.invoice_email_outbox(invoice_id)
  WHERE status IN ('awaiting_pack','queued','sending','retry_wait','review_required');
CREATE INDEX IF NOT EXISTS invoice_email_outbox_work ON public.invoice_email_outbox(next_attempt_at, created_at)
  WHERE status IN ('awaiting_pack','queued','sending','retry_wait');
CREATE INDEX IF NOT EXISTS invoice_email_outbox_org ON public.invoice_email_outbox(org_id, created_at DESC);

CREATE OR REPLACE FUNCTION public.invoice_email_pack_valid(p_path text, p_org uuid, p_invoice uuid)
RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  SELECT coalesce(p_path ~ ('^' || p_org::text || '/pack-v1-' || p_invoice::text ||
       '/[0-9a-fA-F-]{36}/AXENTRA_INV_[A-Za-z0-9_-]+[.]pdf$'), false)
$$;

-- Acquire the invoice lock before the queue lock everywhere. Freeze billing
-- content and the pack pointer while a dispatch is outstanding. Preparing a
-- previously missing pack is the sole allowed change before dispatch.
CREATE OR REPLACE FUNCTION public.invoice_email_guard_invoice()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE q public.invoice_email_outbox;
BEGIN
  SELECT * INTO q FROM public.invoice_email_outbox WHERE invoice_id = OLD.id
    AND status IN ('awaiting_pack','queued','sending','retry_wait','review_required');
  IF NOT FOUND THEN RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END; END IF;
  IF TG_OP = 'UPDATE' AND
    (to_jsonb(NEW) - ARRAY['pdf_url','updated_at']) = (to_jsonb(OLD) - ARRAY['pdf_url','updated_at'])
    AND (NEW.pdf_url IS NOT DISTINCT FROM OLD.pdf_url OR
      (q.status = 'awaiting_pack' AND q.pdf_path IS NULL
        AND NOT public.invoice_email_pack_valid(OLD.pdf_url, OLD.org_id, OLD.id)
        AND public.invoice_email_pack_valid(NEW.pdf_url, NEW.org_id, NEW.id)))
  THEN RETURN NEW; END IF;
  RAISE EXCEPTION 'Invoice email is pending. Cancel the queued request before changing the invoice, or wait for delivery review.' USING ERRCODE = '23514';
END $$;
DROP TRIGGER IF EXISTS trg_invoice_email_guard ON public.invoices;
CREATE TRIGGER trg_invoice_email_guard BEFORE UPDATE OR DELETE ON public.invoices
  FOR EACH ROW EXECUTE FUNCTION public.invoice_email_guard_invoice();

CREATE OR REPLACE FUNCTION public.invoice_email_guard_lines()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE ids uuid[];
BEGIN
  ids := CASE WHEN TG_OP = 'INSERT' THEN ARRAY[NEW.invoice_id]
              WHEN TG_OP = 'DELETE' THEN ARRAY[OLD.invoice_id]
              ELSE ARRAY[OLD.invoice_id, NEW.invoice_id] END;
  PERFORM id FROM public.invoices WHERE id = ANY(ids) ORDER BY id FOR UPDATE;
  IF EXISTS (SELECT 1 FROM public.invoice_email_outbox WHERE invoice_id = ANY(ids)
    AND status IN ('awaiting_pack','queued','sending','retry_wait','review_required'))
  THEN RAISE EXCEPTION 'Invoice email is pending; billed lines cannot change.' USING ERRCODE = '23514'; END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END $$;
DROP TRIGGER IF EXISTS trg_invoice_email_items_guard ON public.invoice_items;
CREATE TRIGGER trg_invoice_email_items_guard BEFORE INSERT OR UPDATE OR DELETE ON public.invoice_items
  FOR EACH ROW EXECUTE FUNCTION public.invoice_email_guard_lines();
DROP TRIGGER IF EXISTS trg_invoice_email_expenses_guard ON public.invoice_expenses;
CREATE TRIGGER trg_invoice_email_expenses_guard BEFORE INSERT OR UPDATE OR DELETE ON public.invoice_expenses
  FOR EACH ROW EXECUTE FUNCTION public.invoice_email_guard_lines();

CREATE OR REPLACE FUNCTION public.enqueue_invoice_email(
  p_invoice uuid, p_org uuid, p_actor uuid, p_actor_email text, p_attempt text,
  p_recipient text, p_cc text[], p_bcc text[]
) RETURNS public.invoice_email_outbox LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE i public.invoices; q public.invoice_email_outbox; ready boolean;
BEGIN
  SELECT * INTO i FROM public.invoices WHERE id = p_invoice AND org_id = p_org FOR UPDATE;
  IF NOT FOUND OR i.status NOT IN ('draft','sent','paid') OR i.document_type <> 'invoice' OR i.self_billed
    THEN RAISE EXCEPTION 'Invoice cannot be emailed'; END IF;
  SELECT * INTO q FROM public.invoice_email_outbox WHERE invoice_id = p_invoice AND attempt_id = p_attempt;
  IF NOT FOUND THEN
    SELECT * INTO q FROM public.invoice_email_outbox WHERE invoice_id = p_invoice
      AND status IN ('awaiting_pack','queued','sending','retry_wait','review_required');
  END IF;
  IF FOUND THEN
    IF q.recipient <> p_recipient OR q.cc <> p_cc OR q.bcc <> p_bcc
      THEN RAISE EXCEPTION 'An email request already exists with different recipients'; END IF;
    RETURN q;
  END IF;
  -- A separate dialog/tab may race a very fast acceptance. Coalesce an
  -- immediate identical repeat for one minute; intentional resends remain possible.
  SELECT * INTO q FROM public.invoice_email_outbox WHERE invoice_id=p_invoice AND status='accepted'
    AND recipient=p_recipient AND cc=p_cc AND bcc=p_bcc AND updated_at > now()-interval '1 minute'
    ORDER BY updated_at DESC LIMIT 1;
  IF FOUND THEN RETURN q; END IF;
  ready := public.invoice_email_pack_valid(i.pdf_url, i.org_id, i.id);
  IF i.status <> 'draft' AND NOT ready THEN RAISE EXCEPTION 'Issued invoice pack unavailable'; END IF;
  INSERT INTO public.invoice_email_outbox(invoice_id,org_id,requested_by,actor_email,attempt_id,recipient,cc,bcc,status,pdf_path)
    VALUES (i.id,i.org_id,p_actor,p_actor_email,p_attempt,p_recipient,p_cc,p_bcc,
      CASE WHEN ready THEN 'queued' ELSE 'awaiting_pack' END, CASE WHEN ready THEN i.pdf_url ELSE NULL END)
    RETURNING * INTO q;
  RETURN q;
END $$;

CREATE OR REPLACE FUNCTION public.claim_invoice_email(p_org uuid DEFAULT NULL, p_id uuid DEFAULT NULL)
RETURNS public.invoice_email_outbox LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE i public.invoices; q public.invoice_email_outbox; candidate uuid; owner_id uuid;
BEGIN
  -- Find an eligible job without locking it, then acquire its invoice first.
  SELECT o.id, o.invoice_id INTO candidate, owner_id
  FROM public.invoice_email_outbox o JOIN public.invoices inv ON inv.id = o.invoice_id
  WHERE (p_org IS NULL OR o.org_id = p_org) AND (p_id IS NULL OR o.id = p_id)
    AND ((o.status = 'awaiting_pack' AND (public.invoice_email_pack_valid(inv.pdf_url,inv.org_id,inv.id)
      OR o.created_at < now() - interval '24 hours'))
      OR (o.status IN ('queued','retry_wait') AND o.next_attempt_at <= now())
      OR (o.status = 'sending' AND o.lease_expires_at <= now()))
  ORDER BY o.next_attempt_at, o.created_at LIMIT 1;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT * INTO i FROM public.invoices WHERE id = owner_id FOR UPDATE SKIP LOCKED;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT * INTO q FROM public.invoice_email_outbox WHERE id = candidate FOR UPDATE;
  IF NOT FOUND OR q.status NOT IN ('awaiting_pack','queued','retry_wait','sending')
    OR (q.status = 'sending' AND q.lease_expires_at > now())
    OR (q.status = 'retry_wait' AND q.next_attempt_at > now()) THEN RETURN NULL; END IF;
  IF q.status = 'awaiting_pack' AND NOT public.invoice_email_pack_valid(i.pdf_url,i.org_id,i.id) THEN
    IF q.created_at < now() - interval '24 hours' THEN
      UPDATE public.invoice_email_outbox SET status='failed', error_code='PACK_PREPARATION_EXPIRED', updated_at=now() WHERE id=q.id;
    END IF;
    RETURN NULL;
  END IF;
  IF q.attempts >= 5 OR q.first_attempt_at < now() - interval '12 hours'
    OR i.org_id <> q.org_id OR i.status NOT IN ('draft','sent','paid')
    OR NOT public.invoice_email_pack_valid(i.pdf_url,i.org_id,i.id)
    OR (q.pdf_path IS NOT NULL AND q.pdf_path IS DISTINCT FROM i.pdf_url) THEN
    UPDATE public.invoice_email_outbox SET status=CASE WHEN q.provider_payload IS NULL THEN 'failed' ELSE 'review_required' END,
      error_code='DISPATCH_REVIEW_REQUIRED', updated_at=now(), lease_token=NULL,lease_expires_at=NULL WHERE id=q.id;
    RETURN NULL;
  END IF;
  UPDATE public.invoice_email_outbox SET status='sending', pdf_path=i.pdf_url,
    attempts=attempts+1, first_attempt_at=coalesce(first_attempt_at,now()),
    lease_token=gen_random_uuid(), lease_expires_at=now()+interval '90 seconds', updated_at=now()
    WHERE id=q.id RETURNING * INTO q;
  RETURN q;
END $$;

CREATE OR REPLACE FUNCTION public.finish_invoice_email(p_id uuid,p_lease uuid,p_status text,p_provider_id text,p_error text)
RETURNS boolean LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE q public.invoice_email_outbox; i public.invoices; owner_id uuid;
BEGIN
  IF p_status NOT IN ('accepted','failed','retry_wait','review_required') THEN RAISE EXCEPTION 'Invalid outcome'; END IF;
  SELECT invoice_id INTO owner_id FROM public.invoice_email_outbox WHERE id=p_id;
  SELECT * INTO i FROM public.invoices WHERE id=owner_id FOR UPDATE;
  SELECT * INTO q FROM public.invoice_email_outbox WHERE id=p_id FOR UPDATE;
  IF NOT FOUND OR q.status <> 'sending' OR q.lease_token IS DISTINCT FROM p_lease THEN RETURN false; END IF;
  IF p_status='accepted' AND nullif(p_provider_id,'') IS NULL THEN RAISE EXCEPTION 'Provider ID required'; END IF;
  IF p_status='retry_wait' AND (q.attempts >= 5 OR q.first_attempt_at < now()-interval '12 hours') THEN
    p_status := CASE WHEN q.provider_payload IS NULL THEN 'failed' ELSE 'review_required' END;
    p_error := 'DISPATCH_REVIEW_REQUIRED';
  END IF;
  UPDATE public.invoice_email_outbox SET status=p_status, provider_id=p_provider_id, error_code=p_error,
    provider_payload=CASE WHEN p_status IN ('accepted','failed') THEN NULL ELSE provider_payload END,
    lease_token=NULL,lease_expires_at=NULL,updated_at=now(),
    next_attempt_at=now()+make_interval(mins => least(30, power(2,q.attempts)::integer)) WHERE id=q.id;
  IF p_status='accepted' THEN
    -- One transaction: no successful send is recorded without its invoice stamp
    -- and audit record. A crash before commit can replay the same provider key.
    UPDATE public.invoices SET sent_at=now() WHERE id=i.id AND sent_at IS NULL;
    INSERT INTO public.admin_audit_log(performed_by,performed_by_email,action,target_org_id,after_state)
      VALUES (q.requested_by,q.actor_email,'invoice_emailed',q.org_id,
        jsonb_build_object('invoice_id',i.id,'invoice_number',i.invoice_number,'recipient',q.recipient,
          'cc_count',cardinality(q.cc),'bcc_count',cardinality(q.bcc),'provider','resend','provider_id',p_provider_id,'queue_id',q.id));
  END IF;
  RETURN true;
END $$;

CREATE OR REPLACE FUNCTION public.cancel_queued_invoice_email(p_id uuid,p_org uuid)
RETURNS boolean LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE owner_id uuid;
BEGIN
  SELECT invoice_id INTO owner_id FROM public.invoice_email_outbox WHERE id=p_id AND org_id=p_org;
  PERFORM id FROM public.invoices WHERE id=owner_id FOR UPDATE;
  UPDATE public.invoice_email_outbox SET status='cancelled', updated_at=now()
    WHERE id=p_id AND org_id=p_org AND status IN ('awaiting_pack','queued') AND attempts=0;
  RETURN FOUND;
END $$;

REVOKE ALL ON FUNCTION public.invoice_email_pack_valid(text,uuid,uuid),
 public.invoice_email_guard_invoice(), public.invoice_email_guard_lines(),
 public.enqueue_invoice_email(uuid,uuid,uuid,text,text,text,text[],text[]),
 public.claim_invoice_email(uuid,uuid), public.finish_invoice_email(uuid,uuid,text,text,text),
 public.cancel_queued_invoice_email(uuid,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.invoice_email_pack_valid(text,uuid,uuid),
 public.enqueue_invoice_email(uuid,uuid,uuid,text,text,text,text[],text[]),
 public.claim_invoice_email(uuid,uuid), public.finish_invoice_email(uuid,uuid,text,text,text),
 public.cancel_queued_invoice_email(uuid,uuid) TO service_role;
