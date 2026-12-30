-- Movex intake: accepted jobs, job price after fees, and paid invoices.
--
--   movex_settings   one row per organisation: which client is Movex, the fee, and the hash of the
--                    key the owner's Gmail script sends. The key itself is never stored.
--   movex_jobs       one row per Movex job ID. One agreed price covers the outbound car and, when
--                    there is one, the return car.
--   movex_invoices   one row per paid invoice Movex emails, recorded automatically or waiting for a check.
--
-- PRICE RULE. Movex agrees one price for the whole job and keeps a fee (6% + VAT today). The job
-- price is what is left. For a job with a return car it sits on the outbound job; the return job
-- is £0 and says so in job_pricing.pricing_metadata.included_with_job_id. A price somebody has
-- already set is never overwritten by an import.
--
-- ACCOUNTS RULE. The invoice is recorded at the full amount (Movex's self-billing invoice); the fee
-- stays on movex_invoices and is read into the accounts as a cost.
--
-- Writes only happen in the functions below. The import functions are service-role only (called by
-- the movex-intake edge function); the rest check the caller is an admin of the organisation.
-- Expand-only and re-runnable: nothing existing is changed.

BEGIN;

CREATE TABLE IF NOT EXISTS public.movex_settings (
  org_id            uuid PRIMARY KEY REFERENCES public.organisations(id) ON DELETE CASCADE,
  client_id         uuid NOT NULL REFERENCES public.clients(id),
  fee_percent       numeric(5,2) NOT NULL DEFAULT 6 CHECK (fee_percent >= 0 AND fee_percent < 100),
  fee_vat_percent   numeric(5,2) NOT NULL DEFAULT 20 CHECK (fee_vat_percent >= 0 AND fee_vat_percent <= 100),
  intake_key_hash   text UNIQUE CHECK (intake_key_hash ~ '^[0-9a-f]{64}$'),
  intake_key_set_at timestamptz,
  last_received_at  timestamptz,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.movex_jobs (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id           uuid NOT NULL REFERENCES public.organisations(id) ON DELETE CASCADE,
  movex_job_id     text NOT NULL CHECK (movex_job_id ~ '^[0-9]{5,12}$'),
  job_id           uuid UNIQUE REFERENCES public.jobs(id) ON DELETE SET NULL,
  return_job_id    uuid UNIQUE REFERENCES public.jobs(id) ON DELETE SET NULL,
  username         text,
  movement_type    text,
  from_postcode    text,
  to_postcode      text,
  collection_date  date,
  delivery_date    date,
  miles            numeric,
  has_release_note boolean NOT NULL DEFAULT false,
  agreed_price     numeric(10,2) CHECK (agreed_price > 0),
  fee_amount       numeric(10,2),
  fee_vat_amount   numeric(10,2),
  net_price        numeric(10,2),
  -- Set when Movex emails that the job is cancelled. The Axentra job is never cancelled automatically.
  cancelled_at     timestamptz,
  message_id       text,
  accepted_at      timestamptz,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, movex_job_id),
  CHECK (return_job_id IS NULL OR return_job_id IS DISTINCT FROM job_id)
);

CREATE TABLE IF NOT EXISTS public.movex_invoices (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id          uuid NOT NULL REFERENCES public.organisations(id) ON DELETE CASCADE,
  invoice_number  text NOT NULL CHECK (invoice_number ~ '^[0-9]{4,12}$'),
  movex_job_id    text NOT NULL,
  payment_ref     text,
  invoice_date    date NOT NULL,
  paid_at         date NOT NULL,
  collection_date date,
  delivery_date   date,
  regs            text[] NOT NULL,
  gross           numeric(10,2) NOT NULL CHECK (gross > 0),
  fee_amount      numeric(10,2) NOT NULL CHECK (fee_amount >= 0),
  fee_vat_amount  numeric(10,2) NOT NULL CHECK (fee_vat_amount >= 0),
  net_paid        numeric(10,2) NOT NULL,
  pdf_path        text NOT NULL,
  message_id      text,
  status          text NOT NULL DEFAULT 'needs_check' CHECK (status IN ('needs_check', 'recorded', 'dismissed')),
  -- Why it is waiting (a code the app puts into words). Null once recorded.
  reason          text,
  invoice_id      uuid REFERENCES public.invoices(id) ON DELETE SET NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, invoice_number)
);

-- A Movex email that could not be used (their layout changed, say), so it is never lost silently.
CREATE TABLE IF NOT EXISTS public.movex_problems (
  org_id      uuid NOT NULL REFERENCES public.organisations(id) ON DELETE CASCADE,
  message_id  text NOT NULL,
  subject     text NOT NULL,
  reason      text NOT NULL,
  received_at timestamptz NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (org_id, message_id)
);

CREATE INDEX IF NOT EXISTS movex_settings_client_idx ON public.movex_settings (client_id);
CREATE INDEX IF NOT EXISTS movex_invoices_org_status_idx ON public.movex_invoices (org_id, status);
CREATE INDEX IF NOT EXISTS movex_invoices_invoice_idx ON public.movex_invoices (invoice_id);

ALTER TABLE public.movex_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.movex_jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.movex_invoices ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.movex_problems ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS movex_settings_read ON public.movex_settings;
CREATE POLICY movex_settings_read ON public.movex_settings FOR SELECT TO authenticated
  USING (public.is_admin_or_super_admin() AND org_id = public.user_org_id());
DROP POLICY IF EXISTS movex_jobs_read ON public.movex_jobs;
CREATE POLICY movex_jobs_read ON public.movex_jobs FOR SELECT TO authenticated
  USING (public.is_admin_or_super_admin() AND org_id = public.user_org_id());
DROP POLICY IF EXISTS movex_invoices_read ON public.movex_invoices;
CREATE POLICY movex_invoices_read ON public.movex_invoices FOR SELECT TO authenticated
  USING (public.is_admin_or_super_admin() AND org_id = public.user_org_id());
DROP POLICY IF EXISTS movex_problems_read ON public.movex_problems;
CREATE POLICY movex_problems_read ON public.movex_problems FOR SELECT TO authenticated
  USING (public.is_admin_or_super_admin() AND org_id = public.user_org_id());
DROP POLICY IF EXISTS movex_problems_clear ON public.movex_problems;
CREATE POLICY movex_problems_clear ON public.movex_problems FOR DELETE TO authenticated
  USING (public.is_admin_or_super_admin() AND org_id = public.user_org_id());

REVOKE ALL ON public.movex_settings, public.movex_jobs, public.movex_invoices, public.movex_problems FROM PUBLIC, anon, authenticated;
-- The key hash is not readable by anyone signed in.
GRANT SELECT (org_id, client_id, fee_percent, fee_vat_percent, intake_key_set_at, last_received_at, created_at, updated_at)
  ON public.movex_settings TO authenticated;
GRANT SELECT ON public.movex_jobs, public.movex_invoices TO authenticated;
GRANT SELECT, DELETE ON public.movex_problems TO authenticated;
GRANT SELECT ON public.movex_settings TO service_role;
GRANT SELECT, INSERT ON public.movex_problems TO service_role;

-- ── small helpers ─────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION axentra_private.movex_key(p text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  SELECT upper(regexp_replace(coalesce(p, ''), '[^A-Za-z0-9]', '', 'g'));
$$;

/** What Movex keeps from an agreed price. Each part is rounded to a penny, as on their invoice. */
CREATE OR REPLACE FUNCTION axentra_private.movex_fees(p_agreed numeric, p_fee numeric, p_vat numeric,
  OUT fee numeric, OUT vat numeric, OUT net numeric)
LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  SELECT f, round(f * p_vat / 100, 2), p_agreed - f - round(f * p_vat / 100, 2)
    FROM (SELECT round(p_agreed * p_fee / 100, 2) AS f) x;
$$;

/** The signed-in admin's organisation, or an error. */
CREATE OR REPLACE FUNCTION axentra_private.movex_admin_org() RETURNS uuid
LANGUAGE plpgsql STABLE SET search_path = '' AS $$
DECLARE v_org uuid;
BEGIN
  v_org := public.user_org_id();
  IF auth.uid() IS NULL OR v_org IS NULL OR public.is_admin_or_super_admin() IS NOT TRUE THEN
    RAISE EXCEPTION 'ADMIN_REQUIRED' USING ERRCODE = '42501';
  END IF;
  RETURN v_org;
END $$;

/** One price for the whole Movex job: on the outbound job, with the return job at £0. */
CREATE OR REPLACE FUNCTION axentra_private.movex_set_price(p_movex public.movex_jobs, p_price numeric)
RETURNS void LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF p_movex.job_id IS NOT NULL THEN
    INSERT INTO public.job_pricing (job_id, org_id, total_price) VALUES (p_movex.job_id, p_movex.org_id, p_price)
    ON CONFLICT (job_id) DO UPDATE SET total_price = EXCLUDED.total_price;
  END IF;
  IF p_movex.return_job_id IS NOT NULL THEN
    INSERT INTO public.job_pricing (job_id, org_id, total_price, pricing_metadata)
    VALUES (p_movex.return_job_id, p_movex.org_id, 0, jsonb_build_object('included_with_job_id', p_movex.job_id))
    ON CONFLICT (job_id) DO UPDATE SET total_price = 0,
      pricing_metadata = coalesce(public.job_pricing.pricing_metadata, '{}'::jsonb) || EXCLUDED.pricing_metadata;
  END IF;
END $$;

/** A new draft job. Addresses already used at a postcode are filled in; contact names never are. */
CREATE OR REPLACE FUNCTION axentra_private.movex_new_draft(p_movex public.movex_jobs, p_client uuid, p_return boolean)
RETURNS uuid LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_client public.clients%ROWTYPE;
  v_from text := CASE WHEN p_return THEN p_movex.to_postcode ELSE p_movex.from_postcode END;
  v_to   text := CASE WHEN p_return THEN p_movex.from_postcode ELSE p_movex.to_postcode END;
  v_a record; v_b record; v_id uuid;
BEGIN
  SELECT * INTO v_client FROM public.clients WHERE id = p_client;
  SELECT * INTO v_a FROM axentra_private.movex_known_place(p_movex.org_id, v_from);
  SELECT * INTO v_b FROM axentra_private.movex_known_place(p_movex.org_id, v_to);
  INSERT INTO public.jobs (org_id, client_id, client_name, client_company, client_email, status, job_source, external_job_number,
    vehicle_reg, vehicle_make, vehicle_model, vehicle_colour,
    pickup_contact_name, pickup_contact_phone, pickup_company, pickup_address_line1, pickup_address_line2, pickup_city, pickup_postcode,
    delivery_contact_name, delivery_contact_phone, delivery_company, delivery_address_line1, delivery_address_line2, delivery_city, delivery_postcode,
    job_date, earliest_delivery_date, distance_miles, job_notes)
  VALUES (p_movex.org_id, v_client.id, v_client.name, coalesce(v_client.company, v_client.name), v_client.email, 'draft', 'movex',
    'AX' || lpad(nextval('public.job_number_seq')::text, 4, '0'), '', '', '', '',
    '', coalesce(v_a.phone, ''), v_a.company, coalesce(v_a.line1, ''), v_a.line2, coalesce(v_a.city, ''), coalesce(v_from, ''),
    '', coalesce(v_b.phone, ''), v_b.company, coalesce(v_b.line1, ''), v_b.line2, coalesce(v_b.city, ''), coalesce(v_to, ''),
    p_movex.collection_date, p_movex.delivery_date, CASE WHEN p_return THEN NULL ELSE p_movex.miles END,
    'Movex job ' || p_movex.movex_job_id || CASE WHEN p_return THEN ' (return car)' ELSE '' END
      || CASE WHEN p_movex.has_release_note THEN '. Release note needed to collect: see the Movex app.' ELSE '' END)
  RETURNING id INTO v_id;
  INSERT INTO public.job_activity_log (job_id, org_id, action, to_status, notes)
  VALUES (v_id, p_movex.org_id, 'job_created', 'draft', 'Draft created from Movex job ' || p_movex.movex_job_id);
  RETURN v_id;
END $$;

/** The last address used at a postcode by this organisation. */
CREATE OR REPLACE FUNCTION axentra_private.movex_known_place(p_org uuid, p_postcode text)
RETURNS TABLE (company text, line1 text, line2 text, city text, phone text)
LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT x.company, x.line1, x.line2, x.city, x.phone FROM (
    SELECT j.pickup_company AS company, j.pickup_address_line1 AS line1, j.pickup_address_line2 AS line2, j.pickup_city AS city,
           j.pickup_contact_phone AS phone, j.created_at
      FROM public.jobs j WHERE j.org_id = p_org AND NOT j.is_test AND NOT j.is_hidden
       AND axentra_private.movex_key(j.pickup_postcode) = axentra_private.movex_key(p_postcode)
    UNION ALL
    SELECT j.delivery_company, j.delivery_address_line1, j.delivery_address_line2, j.delivery_city, j.delivery_contact_phone, j.created_at
      FROM public.jobs j WHERE j.org_id = p_org AND NOT j.is_test AND NOT j.is_hidden
       AND axentra_private.movex_key(j.delivery_postcode) = axentra_private.movex_key(p_postcode)
  ) x WHERE btrim(x.line1) <> '' AND btrim(coalesce(x.company, '')) <> ''  -- a business, never somebody's home
  ORDER BY x.created_at DESC LIMIT 1;
$$;

/**
 * Jobs already in Axentra that could be this Movex job (typed in by hand before the import ran).
 * A note naming the Movex job ID wins; otherwise same client, same route, within three days.
 */
CREATE OR REPLACE FUNCTION axentra_private.movex_candidates(p_movex public.movex_jobs, p_client uuid, p_return boolean)
RETURNS TABLE (id uuid, named boolean) LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT j.id, coalesce(j.job_notes, '') ~ ('Movex Job( ID)? ' || p_movex.movex_job_id || '\M')
    FROM public.jobs j
   WHERE j.org_id = p_movex.org_id AND j.client_id = p_client AND NOT j.is_hidden AND NOT j.is_test
     AND j.status NOT IN ('cancelled', 'archived', 'failed')
     AND axentra_private.movex_key(j.pickup_postcode) = axentra_private.movex_key(CASE WHEN p_return THEN p_movex.to_postcode ELSE p_movex.from_postcode END)
     AND axentra_private.movex_key(j.delivery_postcode) = axentra_private.movex_key(CASE WHEN p_return THEN p_movex.from_postcode ELSE p_movex.to_postcode END)
     AND coalesce(j.job_date, j.created_at::date) BETWEEN p_movex.collection_date - 3 AND coalesce(p_movex.delivery_date, p_movex.collection_date) + 3
     AND NOT EXISTS (SELECT 1 FROM public.movex_jobs m WHERE m.job_id = j.id OR m.return_job_id = j.id)
     AND (coalesce(j.job_notes, '') !~ 'Movex Job( ID)? [0-9]' OR j.job_notes ~ ('Movex Job( ID)? ' || p_movex.movex_job_id || '\M'));
$$;

-- ── imports (service role only) ───────────────────────────────────────────

/** An accepted job. Links the job if it is already in Axentra, otherwise makes a priced draft. Safe to repeat. */
CREATE OR REPLACE FUNCTION public.movex_import_accepted(p_org uuid, p jsonb)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  s public.movex_settings%ROWTYPE; m public.movex_jobs%ROWTYPE; f record;
  v_id uuid; v_named int; v_total int; v_draft boolean := false;
BEGIN
  SELECT * INTO s FROM public.movex_settings WHERE org_id = p_org FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'MOVEX_NOT_SET_UP' USING ERRCODE = '23514'; END IF;
  SELECT * INTO f FROM axentra_private.movex_fees((p->>'agreed_price')::numeric, s.fee_percent, s.fee_vat_percent);
  INSERT INTO public.movex_jobs (org_id, movex_job_id, username, movement_type, from_postcode, to_postcode, collection_date, delivery_date,
    miles, has_release_note, agreed_price, fee_amount, fee_vat_amount, net_price, message_id, accepted_at)
  VALUES (p_org, p->>'movex_job_id', p->>'username', p->>'movement_type', p->>'from_postcode', p->>'to_postcode',
    (p->>'collection_date')::date, (p->>'delivery_date')::date, (p->>'miles')::numeric, coalesce((p->>'has_release_note')::boolean, false),
    (p->>'agreed_price')::numeric, f.fee, f.vat, f.net, p->>'message_id', (p->>'accepted_at')::timestamptz)
  ON CONFLICT (org_id, movex_job_id) DO NOTHING RETURNING * INTO m;
  IF NOT FOUND THEN RETURN 'already_imported'; END IF;

  SELECT count(*) FILTER (WHERE named), count(*) INTO v_named, v_total FROM axentra_private.movex_candidates(m, s.client_id, false);
  IF v_named = 1 OR (v_named = 0 AND v_total = 1) THEN
    SELECT c.id INTO v_id FROM axentra_private.movex_candidates(m, s.client_id, false) c ORDER BY c.named DESC LIMIT 1;
    UPDATE public.movex_jobs SET job_id = v_id WHERE id = m.id RETURNING * INTO m;
    IF (SELECT count(*) FROM axentra_private.movex_candidates(m, s.client_id, true)) = 1 THEN
      SELECT c.id INTO v_id FROM axentra_private.movex_candidates(m, s.client_id, true) c;
      UPDATE public.movex_jobs SET return_job_id = v_id WHERE id = m.id RETURNING * INTO m;
    END IF;
    -- Only a job nobody has priced gets the Movex price.
    IF NOT EXISTS (SELECT 1 FROM public.job_pricing WHERE job_id IN (m.job_id, m.return_job_id) AND total_price IS NOT NULL) THEN
      PERFORM axentra_private.movex_set_price(m, m.net_price);
    END IF;
    RETURN 'linked';
  END IF;
  -- Two jobs it could be: a person chooses. A past job nobody entered is not booked in after the event.
  IF v_total > 1 THEN RETURN 'needs_link'; END IF;
  IF m.collection_date < current_date - 2 THEN RETURN 'past_job'; END IF;

  v_id := axentra_private.movex_new_draft(m, s.client_id, false);
  UPDATE public.movex_jobs SET job_id = v_id WHERE id = m.id RETURNING * INTO m;
  PERFORM axentra_private.movex_set_price(m, m.net_price);
  RETURN 'draft_created';
END $$;

/** Movex says a job is cancelled. Flags it for a person; the Axentra job is left alone. */
CREATE OR REPLACE FUNCTION public.movex_import_cancelled(p_org uuid, p_movex_job_id text, p_at timestamptz)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE m public.movex_jobs%ROWTYPE;
BEGIN
  UPDATE public.movex_jobs SET cancelled_at = p_at, updated_at = now()
   WHERE org_id = p_org AND movex_job_id = p_movex_job_id AND cancelled_at IS NULL AND accepted_at <= p_at RETURNING * INTO m;
  IF NOT FOUND THEN RETURN 'not_ours'; END IF;
  INSERT INTO public.job_activity_log (job_id, org_id, action, notes)
  SELECT x, p_org, 'movex_cancelled', 'Movex emailed that job ' || p_movex_job_id || ' is cancelled'
    FROM unnest(ARRAY[m.job_id, m.return_job_id]) x WHERE x IS NOT NULL;
  RETURN 'flagged';
END $$;

/**
 * Record one waiting invoice if everything adds up. Returns null when recorded, else why not.
 * p_checked: an admin has looked at it, so a price or vehicle difference no longer stops it.
 */
CREATE OR REPLACE FUNCTION axentra_private.movex_record_invoice(p_id uuid, p_checked boolean)
RETURNS text LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  i public.movex_invoices%ROWTYPE; s public.movex_settings%ROWTYPE; m public.movex_jobs%ROWTYPE;
  c public.clients%ROWTYPE; o public.jobs%ROWTYPE; r public.jobs%ROWTYPE;
  v_inv uuid; v_items jsonb; v_found uuid[]; v_seen boolean := false;
BEGIN
  SELECT * INTO i FROM public.movex_invoices WHERE id = p_id FOR UPDATE;
  SELECT * INTO s FROM public.movex_settings WHERE org_id = i.org_id;
  IF s.org_id IS NULL THEN RETURN 'MOVEX_NOT_SET_UP'; END IF;
  SELECT * INTO c FROM public.clients WHERE id = s.client_id;
  IF c.billing_method <> 'self_billed' THEN RETURN 'CLIENT_NOT_SELF_BILLING'; END IF;
  IF (SELECT vat_registered FROM public.organisations WHERE id = i.org_id) THEN RETURN 'VAT_NOT_SUPPORTED'; END IF;
  IF i.gross - i.fee_amount - i.fee_vat_amount <> i.net_paid THEN RETURN 'TOTALS_DIFFER'; END IF;

  -- Already recorded by hand under the same number.
  SELECT id INTO v_inv FROM public.invoices WHERE org_id = i.org_id AND invoice_number = i.invoice_number;
  IF FOUND THEN
    IF EXISTS (SELECT 1 FROM public.invoices WHERE id = v_inv AND self_billed AND client_id = c.id AND total = i.gross AND status = 'paid') THEN
      UPDATE public.movex_invoices SET status = 'recorded', reason = NULL, invoice_id = v_inv, updated_at = now() WHERE id = i.id;
      RETURN NULL;
    END IF;
    RETURN 'NUMBER_IN_USE';
  END IF;

  SELECT * INTO m FROM public.movex_jobs WHERE org_id = i.org_id AND movex_job_id = i.movex_job_id FOR UPDATE;
  v_seen := FOUND;
  IF m.job_id IS NULL THEN
    -- No link yet: each registration must be exactly one job of theirs around those dates. Movex lists the outbound car first.
    SELECT array_agg(x.id ORDER BY x.n) INTO v_found FROM (
      SELECT u.n, (SELECT CASE WHEN count(*) = 1 THEN (array_agg(j.id))[1] END FROM public.jobs j
                WHERE j.org_id = i.org_id AND j.client_id = c.id AND NOT j.is_hidden AND NOT j.is_test
                  AND j.status NOT IN ('cancelled', 'archived', 'failed')
                  AND axentra_private.movex_key(j.vehicle_reg) = u.reg
                  AND coalesce(j.job_date, j.created_at::date) BETWEEN i.collection_date - 3 AND coalesce(i.delivery_date, i.collection_date) + 3
                  AND NOT EXISTS (SELECT 1 FROM public.movex_jobs z WHERE z.job_id = j.id OR z.return_job_id = j.id)) AS id
        FROM unnest(i.regs) WITH ORDINALITY u(reg, n)) x;
    IF cardinality(i.regs) > 2 THEN RETURN 'TOO_MANY_CARS'; END IF;
    IF array_position(v_found, NULL) IS NOT NULL OR v_found[1] = v_found[2] THEN RETURN 'JOB_NOT_FOUND'; END IF;
    IF v_seen THEN
      UPDATE public.movex_jobs SET job_id = v_found[1], return_job_id = v_found[2], updated_at = now() WHERE id = m.id RETURNING * INTO m;
    ELSE
      INSERT INTO public.movex_jobs (org_id, movex_job_id, job_id, return_job_id, collection_date, delivery_date, agreed_price, fee_amount, fee_vat_amount, net_price)
      VALUES (i.org_id, i.movex_job_id, v_found[1], v_found[2], i.collection_date, i.delivery_date, i.gross, i.fee_amount, i.fee_vat_amount, i.net_paid)
      RETURNING * INTO m;
    END IF;
  END IF;

  SELECT * INTO o FROM public.jobs WHERE id = m.job_id AND org_id = i.org_id;
  IF m.return_job_id IS NOT NULL THEN SELECT * INTO r FROM public.jobs WHERE id = m.return_job_id AND org_id = i.org_id; END IF;
  IF o.status = 'aborted' OR r.status = 'aborted' THEN RETURN 'ABORTED_JOB'; END IF;
  IF o.status NOT IN ('completed', 'closed') OR coalesce(r.status, 'completed') NOT IN ('completed', 'closed') THEN RETURN 'JOB_NOT_FINISHED'; END IF;
  IF NOT p_checked THEN
    IF (SELECT array_agg(x ORDER BY x) FROM unnest(i.regs) x) IS DISTINCT FROM
       (SELECT array_agg(axentra_private.movex_key(x) ORDER BY axentra_private.movex_key(x)) FROM unnest(ARRAY[o.vehicle_reg, r.vehicle_reg]) x WHERE x IS NOT NULL)
    THEN RETURN 'VEHICLES_DIFFER'; END IF;
    IF m.agreed_price IS DISTINCT FROM i.gross THEN RETURN 'PRICE_DIFFERS'; END IF;
  END IF;
  IF EXISTS (SELECT 1 FROM public.invoice_items ii JOIN public.invoices v ON v.id = ii.invoice_id
              WHERE ii.job_id IN (o.id, r.id) AND NOT ii.voided AND v.status <> 'cancelled')
     OR EXISTS (SELECT 1 FROM public.invoices v WHERE v.job_id IN (o.id, r.id) AND v.status <> 'cancelled' AND v.document_type = 'invoice')
  THEN RETURN 'ALREADY_INVOICED'; END IF;

  v_items := jsonb_build_array(jsonb_build_object('job_id', o.id, 'job_ref', o.external_job_number, 'quantity', 1, 'amount', i.gross, 'sort_order', 0,
    'description', concat_ws(' ', o.external_job_number, o.vehicle_reg)));
  IF r.id IS NOT NULL THEN
    v_items := v_items || jsonb_build_object('job_id', r.id, 'job_ref', r.external_job_number, 'quantity', 1, 'amount', 0, 'sort_order', 1,
      'description', concat_ws(' ', r.external_job_number, r.vehicle_reg) || ' (return car, included in the price)');
  END IF;
  INSERT INTO public.invoices (org_id, client_id, client_name, client_company, client_email, client_address, invoice_number, issue_date,
    subtotal, expenses_total, vat_registered, vat_rate, vat_amount, total, line_items, status, self_billed, pdf_url, notes)
  VALUES (i.org_id, c.id, c.name, c.company, coalesce(c.billing_email, c.email), coalesce(c.billing_address, c.address), i.invoice_number, i.invoice_date,
    i.gross, 0, false, 0, 0, i.gross, v_items, 'draft', true, i.pdf_path,
    format('Movex job %s. Movex kept £%s, so £%s was paid.', i.movex_job_id, i.fee_amount + i.fee_vat_amount, i.net_paid))
  RETURNING id INTO v_inv;
  INSERT INTO public.invoice_items (invoice_id, job_id, description, quantity, unit_price, amount, sort_order)
  SELECT v_inv, (e->>'job_id')::uuid, e->>'description', 1, (e->>'amount')::numeric, (e->>'amount')::numeric, (e->>'sort_order')::int
    FROM jsonb_array_elements(v_items) e;
  UPDATE public.invoices SET status = 'paid', sent_at = now(), paid_at = i.paid_at, payment_method = 'bank_transfer', payment_reference = i.payment_ref
   WHERE id = v_inv;
  -- A job nobody priced takes what was paid. An existing price is left for a person to change.
  IF NOT EXISTS (SELECT 1 FROM public.job_pricing WHERE job_id IN (o.id, r.id) AND total_price IS NOT NULL) THEN
    PERFORM axentra_private.movex_set_price(m, i.net_paid);
  END IF;
  UPDATE public.movex_invoices SET status = 'recorded', reason = NULL, invoice_id = v_inv, updated_at = now() WHERE id = i.id;
  RETURN NULL;
END $$;

/** Try an invoice; a refusal by any billing guard undoes the attempt and is kept as the reason. */
CREATE OR REPLACE FUNCTION axentra_private.movex_try_invoice(p_id uuid, p_checked boolean)
RETURNS text LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE v_reason text;
BEGIN
  BEGIN
    v_reason := axentra_private.movex_record_invoice(p_id, p_checked);
  EXCEPTION WHEN check_violation OR unique_violation OR raise_exception THEN
    v_reason := 'REFUSED: ' || left(SQLERRM, 180);
  END;
  IF v_reason IS NOT NULL THEN
    UPDATE public.movex_invoices SET reason = v_reason, updated_at = now() WHERE id = p_id AND status = 'needs_check';
  END IF;
  RETURN v_reason;
END $$;

/** A paid invoice. Safe to repeat: the same number is only ever stored once. */
CREATE OR REPLACE FUNCTION public.movex_import_invoice(p_org uuid, p jsonb)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_id uuid; v_reason text;
BEGIN
  PERFORM 1 FROM public.movex_settings WHERE org_id = p_org FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'MOVEX_NOT_SET_UP' USING ERRCODE = '23514'; END IF;
  IF p->>'pdf_path' NOT LIKE p_org::text || '/self-billed/%' OR p->>'pdf_path' LIKE '%..%' THEN
    RAISE EXCEPTION 'SELF_BILL_PDF_REQUIRED' USING ERRCODE = '23514';
  END IF;
  INSERT INTO public.movex_invoices (org_id, invoice_number, movex_job_id, payment_ref, invoice_date, paid_at, collection_date, delivery_date,
    regs, gross, fee_amount, fee_vat_amount, net_paid, pdf_path, message_id)
  VALUES (p_org, p->>'invoice_number', p->>'movex_job_id', p->>'payment_ref', (p->>'invoice_date')::date, (p->>'paid_at')::date,
    (p->>'collection_date')::date, (p->>'delivery_date')::date,
    ARRAY(SELECT axentra_private.movex_key(x) FROM jsonb_array_elements_text(p->'regs') WITH ORDINALITY t(x, n) ORDER BY n),
    (p->>'gross')::numeric, (p->>'fee')::numeric, (p->>'fee_vat')::numeric, (p->>'net')::numeric, p->>'pdf_path', p->>'message_id')
  ON CONFLICT (org_id, invoice_number) DO NOTHING RETURNING id INTO v_id;
  IF v_id IS NULL THEN RETURN 'already_imported'; END IF;
  v_reason := axentra_private.movex_try_invoice(v_id, false);
  RETURN CASE WHEN v_reason IS NULL THEN 'recorded' ELSE 'needs_check' END;
END $$;

/** End of a run: note that the script is alive and retry invoices whose job may have been finished since. */
CREATE OR REPLACE FUNCTION public.movex_intake_seen(p_org uuid)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_id uuid; n integer := 0;
BEGIN
  UPDATE public.movex_settings SET last_received_at = now() WHERE org_id = p_org;
  FOR v_id IN SELECT id FROM public.movex_invoices WHERE org_id = p_org AND status = 'needs_check'
     AND reason IN ('JOB_NOT_FINISHED', 'JOB_NOT_FOUND') ORDER BY created_at LIMIT 50 LOOP
    IF axentra_private.movex_try_invoice(v_id, false) IS NULL THEN n := n + 1; END IF;
  END LOOP;
  RETURN n;
END $$;

-- ── admin actions ─────────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.movex_save_settings(p_client_id uuid, p_fee_percent numeric, p_fee_vat_percent numeric)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_org uuid := axentra_private.movex_admin_org();
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.clients WHERE id = p_client_id AND org_id = v_org AND billing_method = 'self_billed') THEN
    RAISE EXCEPTION 'CLIENT_NOT_SELF_BILLING' USING ERRCODE = '23514';
  END IF;
  INSERT INTO public.movex_settings (org_id, client_id, fee_percent, fee_vat_percent) VALUES (v_org, p_client_id, p_fee_percent, p_fee_vat_percent)
  ON CONFLICT (org_id) DO UPDATE SET client_id = EXCLUDED.client_id, fee_percent = EXCLUDED.fee_percent,
    fee_vat_percent = EXCLUDED.fee_vat_percent, updated_at = now();
END $$;

/** A new key for the Gmail script. Shown once; any earlier key stops working. */
CREATE OR REPLACE FUNCTION public.movex_new_intake_key()
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_org uuid := axentra_private.movex_admin_org();
  v_key text := 'axmv_' || encode(extensions.gen_random_bytes(32), 'hex');
BEGIN
  UPDATE public.movex_settings SET intake_key_hash = encode(sha256(convert_to(v_key, 'UTF8')), 'hex'), intake_key_set_at = now(), updated_at = now()
   WHERE org_id = v_org;
  IF NOT FOUND THEN RAISE EXCEPTION 'MOVEX_NOT_SET_UP' USING ERRCODE = '23514'; END IF;
  RETURN v_key;
END $$;

CREATE OR REPLACE FUNCTION public.movex_stop_intake()
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  UPDATE public.movex_settings SET intake_key_hash = NULL, intake_key_set_at = NULL, updated_at = now() WHERE org_id = axentra_private.movex_admin_org();
END $$;

/** Link a Movex job to jobs already in Axentra, or (p_job_id null) make a draft for it. */
CREATE OR REPLACE FUNCTION public.movex_link_job(p_id uuid, p_job_id uuid, p_return_job_id uuid DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_org uuid := axentra_private.movex_admin_org(); s public.movex_settings%ROWTYPE; m public.movex_jobs%ROWTYPE;
BEGIN
  SELECT * INTO s FROM public.movex_settings WHERE org_id = v_org FOR UPDATE;
  SELECT * INTO m FROM public.movex_jobs WHERE id = p_id AND org_id = v_org FOR UPDATE;
  IF m.id IS NULL OR s.org_id IS NULL THEN RAISE EXCEPTION 'MOVEX_JOB_NOT_FOUND' USING ERRCODE = '42501'; END IF;
  IF m.job_id IS NOT NULL THEN RAISE EXCEPTION 'MOVEX_JOB_ALREADY_LINKED' USING ERRCODE = '23514'; END IF;
  IF p_job_id IS NULL THEN
    UPDATE public.movex_jobs SET job_id = axentra_private.movex_new_draft(m, s.client_id, false), updated_at = now() WHERE id = m.id RETURNING * INTO m;
  ELSE
    IF EXISTS (SELECT 1 FROM unnest(ARRAY[p_job_id, p_return_job_id]) x WHERE x IS NOT NULL AND (
         NOT EXISTS (SELECT 1 FROM public.jobs j WHERE j.id = x AND j.org_id = v_org AND j.client_id = s.client_id AND NOT j.is_hidden)
         OR EXISTS (SELECT 1 FROM public.movex_jobs z WHERE z.job_id = x OR z.return_job_id = x))) THEN
      RAISE EXCEPTION 'MOVEX_JOB_CANNOT_LINK' USING ERRCODE = '23514';
    END IF;
    UPDATE public.movex_jobs SET job_id = p_job_id, return_job_id = p_return_job_id, updated_at = now() WHERE id = m.id RETURNING * INTO m;
  END IF;
  IF m.net_price IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.job_pricing WHERE job_id IN (m.job_id, m.return_job_id) AND total_price IS NOT NULL) THEN
    PERFORM axentra_private.movex_set_price(m, m.net_price);
  END IF;
END $$;

/**
 * Save the details of a Movex draft, and make it a live job when p_ready.
 * p_return is the return car (null when there is none): only its vehicle is given, the route is the outbound one reversed.
 */
CREATE OR REPLACE FUNCTION public.movex_save_draft(p_id uuid, p_job jsonb, p_return jsonb, p_price numeric, p_ready boolean, p_seen timestamptz)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_org uuid := axentra_private.movex_admin_org(); s public.movex_settings%ROWTYPE; m public.movex_jobs%ROWTYPE;
  j public.jobs%ROWTYPE; d jsonb; v_job uuid; v_missing text[]; v_leg int;
BEGIN
  SELECT * INTO s FROM public.movex_settings WHERE org_id = v_org;
  SELECT * INTO m FROM public.movex_jobs WHERE id = p_id AND org_id = v_org FOR UPDATE;
  IF m.id IS NULL THEN RAISE EXCEPTION 'MOVEX_JOB_NOT_FOUND' USING ERRCODE = '42501'; END IF;
  SELECT * INTO j FROM public.jobs WHERE id = m.job_id AND org_id = v_org FOR UPDATE;
  IF j.id IS NULL OR j.is_hidden OR j.status <> 'draft' THEN RAISE EXCEPTION 'MOVEX_JOB_NOT_A_DRAFT' USING ERRCODE = '23514'; END IF;
  IF j.updated_at IS DISTINCT FROM p_seen THEN RAISE EXCEPTION 'MOVEX_JOB_CHANGED' USING ERRCODE = '40001'; END IF;
  IF p_price < 0 OR p_price <> round(p_price, 2) THEN RAISE EXCEPTION 'MOVEX_PRICE_INVALID' USING ERRCODE = '23514'; END IF;

  IF p_return IS NOT NULL AND m.return_job_id IS NULL THEN
    UPDATE public.movex_jobs SET return_job_id = axentra_private.movex_new_draft(m, s.client_id, true), updated_at = now() WHERE id = m.id RETURNING * INTO m;
  ELSIF p_return IS NULL AND m.return_job_id IS NOT NULL THEN
    UPDATE public.jobs SET is_hidden = true, status = 'archived' WHERE id = m.return_job_id AND org_id = v_org AND status = 'draft';
    IF NOT FOUND THEN RAISE EXCEPTION 'MOVEX_JOB_NOT_A_DRAFT' USING ERRCODE = '23514'; END IF;
    UPDATE public.movex_jobs SET return_job_id = NULL, updated_at = now() WHERE id = m.id RETURNING * INTO m;
  END IF;

  FOR v_leg IN 0..(CASE WHEN m.return_job_id IS NULL THEN 0 ELSE 1 END) LOOP
    IF v_leg = 0 THEN v_job := m.job_id; d := p_job;
    ELSE
      v_job := m.return_job_id;
      -- Same route backwards: swap the two ends, keep the vehicle and the dates.
      d := p_return || jsonb_build_object('job_date', coalesce(p_return->>'job_date', p_job->>'earliest_delivery_date', p_job->>'job_date'),
             'earliest_delivery_date', p_job->>'earliest_delivery_date')
        || (SELECT jsonb_object_agg(CASE WHEN k LIKE 'pickup\_%' THEN 'delivery_' || substr(k, 8) ELSE 'pickup_' || substr(k, 10) END, v)
              FROM jsonb_each(p_job) e(k, v) WHERE k LIKE 'pickup\_%' OR k LIKE 'delivery\_%');
    END IF;
    UPDATE public.jobs SET
      vehicle_reg = upper(btrim(coalesce(d->>'vehicle_reg', ''))), vehicle_make = btrim(coalesce(d->>'vehicle_make', '')),
      vehicle_model = btrim(coalesce(d->>'vehicle_model', '')), vehicle_colour = btrim(coalesce(d->>'vehicle_colour', '')),
      vehicle_fuel_type = nullif(btrim(coalesce(d->>'vehicle_fuel_type', '')), ''),
      pickup_contact_name = btrim(coalesce(d->>'pickup_contact_name', '')), pickup_contact_phone = btrim(coalesce(d->>'pickup_contact_phone', '')),
      pickup_company = nullif(btrim(coalesce(d->>'pickup_company', '')), ''), pickup_address_line1 = btrim(coalesce(d->>'pickup_address_line1', '')),
      pickup_address_line2 = nullif(btrim(coalesce(d->>'pickup_address_line2', '')), ''), pickup_city = btrim(coalesce(d->>'pickup_city', '')),
      pickup_postcode = upper(btrim(coalesce(d->>'pickup_postcode', ''))),
      delivery_contact_name = btrim(coalesce(d->>'delivery_contact_name', '')), delivery_contact_phone = btrim(coalesce(d->>'delivery_contact_phone', '')),
      delivery_company = nullif(btrim(coalesce(d->>'delivery_company', '')), ''), delivery_address_line1 = btrim(coalesce(d->>'delivery_address_line1', '')),
      delivery_address_line2 = nullif(btrim(coalesce(d->>'delivery_address_line2', '')), ''), delivery_city = btrim(coalesce(d->>'delivery_city', '')),
      delivery_postcode = upper(btrim(coalesce(d->>'delivery_postcode', ''))),
      job_date = nullif(d->>'job_date', '')::date, earliest_delivery_date = nullif(d->>'earliest_delivery_date', '')::date,
      job_notes = CASE WHEN d ? 'job_notes' THEN nullif(btrim(d->>'job_notes'), '') ELSE job_notes END
     WHERE id = v_job AND org_id = v_org AND status = 'draft' RETURNING * INTO j;
    IF NOT FOUND THEN RAISE EXCEPTION 'MOVEX_JOB_NOT_A_DRAFT' USING ERRCODE = '23514'; END IF;
    IF p_ready THEN
      -- The same details a hand-typed booking needs (jobs_require_complete_booking).
      SELECT array_agg(n) INTO v_missing FROM (VALUES
        ('registration', j.vehicle_reg ~ '\S'), ('make', j.vehicle_make ~ '\S'), ('model', j.vehicle_model ~ '\S'), ('colour', j.vehicle_colour ~ '\S'),
        ('collection contact', j.pickup_contact_name ~ '\S'), ('collection phone', j.pickup_contact_phone ~ '\S'),
        ('collection address', j.pickup_address_line1 ~ '\S'), ('collection town', j.pickup_city ~ '\S'),
        ('collection postcode', j.pickup_postcode ~ '^[A-Z]{1,2}[0-9][A-Z0-9]?\s*[0-9][A-Z]{2}$'),
        ('delivery contact', j.delivery_contact_name ~ '\S'), ('delivery phone', j.delivery_contact_phone ~ '\S'),
        ('delivery address', j.delivery_address_line1 ~ '\S'), ('delivery town', j.delivery_city ~ '\S'),
        ('delivery postcode', j.delivery_postcode ~ '^[A-Z]{1,2}[0-9][A-Z0-9]?\s*[0-9][A-Z]{2}$'),
        ('collection date', j.job_date IS NOT NULL)) t(n, ok) WHERE NOT ok;
      IF v_missing IS NOT NULL THEN
        RAISE EXCEPTION 'MOVEX_JOB_INCOMPLETE: %', (CASE WHEN v_leg = 1 THEN 'return car: ' ELSE '' END) || array_to_string(v_missing, ', ') USING ERRCODE = '23514';
      END IF;
      UPDATE public.jobs SET status = 'ready_for_pickup' WHERE id = v_job;
      INSERT INTO public.job_activity_log (job_id, org_id, action, from_status, to_status, notes)
      VALUES (v_job, v_org, 'job_updated', 'draft', 'ready_for_pickup', 'Movex details checked and confirmed');
    END IF;
  END LOOP;
  PERFORM axentra_private.movex_set_price(m, p_price);
  RETURN m.job_id;
END $$;

/** Record a waiting invoice after a person has checked it, optionally saying which jobs it is for. */
CREATE OR REPLACE FUNCTION public.movex_confirm_invoice(p_id uuid, p_job_id uuid DEFAULT NULL, p_return_job_id uuid DEFAULT NULL)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_org uuid := axentra_private.movex_admin_org(); i public.movex_invoices%ROWTYPE; m public.movex_jobs%ROWTYPE; v_client uuid;
BEGIN
  SELECT * INTO i FROM public.movex_invoices WHERE id = p_id AND org_id = v_org FOR UPDATE;
  IF i.id IS NULL OR i.status = 'recorded' THEN RAISE EXCEPTION 'MOVEX_INVOICE_NOT_WAITING' USING ERRCODE = '23514'; END IF;
  UPDATE public.movex_invoices SET status = 'needs_check' WHERE id = i.id;
  IF p_job_id IS NOT NULL THEN
    SELECT client_id INTO v_client FROM public.movex_settings WHERE org_id = v_org;
    SELECT * INTO m FROM public.movex_jobs WHERE org_id = v_org AND movex_job_id = i.movex_job_id FOR UPDATE;
    IF EXISTS (SELECT 1 FROM unnest(ARRAY[p_job_id, p_return_job_id]) x WHERE x IS NOT NULL AND (
         NOT EXISTS (SELECT 1 FROM public.jobs j WHERE j.id = x AND j.org_id = v_org AND j.client_id = v_client AND NOT j.is_hidden)
         OR EXISTS (SELECT 1 FROM public.movex_jobs z WHERE (z.job_id = x OR z.return_job_id = x) AND z.id IS DISTINCT FROM m.id))) THEN
      RAISE EXCEPTION 'MOVEX_JOB_CANNOT_LINK' USING ERRCODE = '23514';
    END IF;
    INSERT INTO public.movex_jobs (org_id, movex_job_id, job_id, return_job_id, collection_date, delivery_date, agreed_price, fee_amount, fee_vat_amount, net_price)
    VALUES (v_org, i.movex_job_id, p_job_id, p_return_job_id, i.collection_date, i.delivery_date, i.gross, i.fee_amount, i.fee_vat_amount, i.net_paid)
    ON CONFLICT (org_id, movex_job_id) DO UPDATE SET job_id = EXCLUDED.job_id, return_job_id = EXCLUDED.return_job_id, updated_at = now();
  END IF;
  RETURN axentra_private.movex_try_invoice(i.id, true);
END $$;

CREATE OR REPLACE FUNCTION public.movex_dismiss_invoice(p_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  UPDATE public.movex_invoices SET status = 'dismissed', updated_at = now()
   WHERE id = p_id AND org_id = axentra_private.movex_admin_org() AND status = 'needs_check';
  IF NOT FOUND THEN RAISE EXCEPTION 'MOVEX_INVOICE_NOT_WAITING' USING ERRCODE = '23514'; END IF;
END $$;

/** Replace the price on the job(s) with what Movex paid, or agreed if it has not paid yet. */
CREATE OR REPLACE FUNCTION public.movex_use_movex_price(p_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_org uuid := axentra_private.movex_admin_org(); m public.movex_jobs%ROWTYPE; v_net numeric;
BEGIN
  SELECT * INTO m FROM public.movex_jobs WHERE id = p_id AND org_id = v_org FOR UPDATE;
  IF m.job_id IS NULL THEN RAISE EXCEPTION 'MOVEX_JOB_NOT_FOUND' USING ERRCODE = '42501'; END IF;
  SELECT net_paid INTO v_net FROM public.movex_invoices WHERE org_id = v_org AND movex_job_id = m.movex_job_id AND status = 'recorded' ORDER BY created_at DESC LIMIT 1;
  PERFORM axentra_private.movex_set_price(m, coalesce(v_net, m.net_price));
  INSERT INTO public.job_activity_log (job_id, org_id, action, notes)
  SELECT x, v_org, 'job_updated', 'Price set from Movex job ' || m.movex_job_id FROM unnest(ARRAY[m.job_id, m.return_job_id]) x WHERE x IS NOT NULL;
END $$;

-- ── who may call what ─────────────────────────────────────────────────────
REVOKE ALL ON FUNCTION axentra_private.movex_key(text), axentra_private.movex_fees(numeric, numeric, numeric), axentra_private.movex_admin_org(),
  axentra_private.movex_set_price(public.movex_jobs, numeric), axentra_private.movex_new_draft(public.movex_jobs, uuid, boolean),
  axentra_private.movex_known_place(uuid, text), axentra_private.movex_candidates(public.movex_jobs, uuid, boolean),
  axentra_private.movex_record_invoice(uuid, boolean), axentra_private.movex_try_invoice(uuid, boolean) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.movex_import_accepted(uuid, jsonb), public.movex_import_cancelled(uuid, text, timestamptz),
  public.movex_import_invoice(uuid, jsonb), public.movex_intake_seen(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.movex_import_accepted(uuid, jsonb), public.movex_import_cancelled(uuid, text, timestamptz),
  public.movex_import_invoice(uuid, jsonb), public.movex_intake_seen(uuid) TO service_role;
REVOKE ALL ON FUNCTION public.movex_save_settings(uuid, numeric, numeric), public.movex_new_intake_key(), public.movex_stop_intake(),
  public.movex_link_job(uuid, uuid, uuid), public.movex_save_draft(uuid, jsonb, jsonb, numeric, boolean, timestamptz),
  public.movex_confirm_invoice(uuid, uuid, uuid), public.movex_dismiss_invoice(uuid), public.movex_use_movex_price(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.movex_save_settings(uuid, numeric, numeric), public.movex_new_intake_key(), public.movex_stop_intake(),
  public.movex_link_job(uuid, uuid, uuid), public.movex_save_draft(uuid, jsonb, jsonb, numeric, boolean, timestamptz),
  public.movex_confirm_invoice(uuid, uuid, uuid), public.movex_dismiss_invoice(uuid), public.movex_use_movex_price(uuid) TO authenticated;

COMMIT;
