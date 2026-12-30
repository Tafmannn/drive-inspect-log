-- Behaviour tests for 20261230230000_movex_intake.sql. Disposable database only; rolled back at the end.
\set ON_ERROR_STOP 1
BEGIN;
INSERT INTO organisations (id, name) VALUES ('00000000-0000-0000-0000-00000000a001', 'MX Org A'), ('00000000-0000-0000-0000-00000000b001', 'MX Org B');
INSERT INTO auth.users (id) VALUES ('00000000-0000-0000-0000-00000000aaa1'), ('00000000-0000-0000-0000-00000000ddd1'), ('00000000-0000-0000-0000-00000000bbb1');
INSERT INTO user_profiles (auth_user_id, email, org_id, role, account_status) VALUES
  ('00000000-0000-0000-0000-00000000aaa1', 'a@mx.invalid', '00000000-0000-0000-0000-00000000a001', 'admin', 'active'),
  ('00000000-0000-0000-0000-00000000ddd1', 'd@mx.invalid', '00000000-0000-0000-0000-00000000a001', 'driver', 'active'),
  ('00000000-0000-0000-0000-00000000bbb1', 'b@mx.invalid', '00000000-0000-0000-0000-00000000b001', 'admin', 'active')
  ON CONFLICT (auth_user_id) DO UPDATE SET email = EXCLUDED.email, org_id = EXCLUDED.org_id, role = EXCLUDED.role, account_status = EXCLUDED.account_status;
INSERT INTO clients (id, org_id, name, company, billing_method) VALUES
  ('00000000-0000-0000-0000-00000000c001', '00000000-0000-0000-0000-00000000a001', 'Movex', 'Movex', 'self_billed'),
  ('00000000-0000-0000-0000-00000000c002', '00000000-0000-0000-0000-00000000a001', 'Direct', 'Direct', 'we_invoice'),
  ('00000000-0000-0000-0000-00000000c003', '00000000-0000-0000-0000-00000000b001', 'Movex', 'Movex', 'self_billed');

CREATE FUNCTION pg_temp.act_as(p_uid text) RETURNS void LANGUAGE plpgsql AS $$ BEGIN
  PERFORM set_config('request.jwt.claim.sub', p_uid, true); PERFORM set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
  EXECUTE 'SET LOCAL ROLE authenticated'; END $$;
CREATE FUNCTION pg_temp.expect_error(p_sql text, p_like text) RETURNS void LANGUAGE plpgsql AS $$ BEGIN
  BEGIN EXECUTE p_sql; EXCEPTION WHEN OTHERS THEN
    IF SQLERRM ILIKE p_like THEN RETURN; END IF; RAISE EXCEPTION 'TEST FAILED: % gave %', p_sql, SQLERRM; END;
  RAISE EXCEPTION 'TEST FAILED: % should have been refused', p_sql; END $$;
CREATE FUNCTION pg_temp.accepted(p_id text, p_from text, p_to text, p_day date, p_price numeric) RETURNS jsonb LANGUAGE sql AS $$
  SELECT jsonb_build_object('movex_job_id', p_id, 'username', 'lit-test', 'movement_type', 'Internal Transfer', 'from_postcode', p_from, 'to_postcode', p_to,
    'collection_date', p_day, 'delivery_date', p_day + 1, 'miles', 100, 'agreed_price', p_price, 'message_id', 'm' || p_id, 'accepted_at', now()) $$;
CREATE FUNCTION pg_temp.paid(p_no text, p_id text, p_regs text[], p_day date, p_gross numeric, p_fee numeric, p_vat numeric, p_net numeric) RETURNS jsonb LANGUAGE sql AS $$
  SELECT jsonb_build_object('invoice_number', p_no, 'movex_job_id', p_id, 'payment_ref', 'S1/2/' || p_no, 'invoice_date', current_date, 'paid_at', current_date,
    'collection_date', p_day, 'delivery_date', p_day + 1, 'regs', to_jsonb(p_regs), 'gross', p_gross, 'fee', p_fee, 'fee_vat', p_vat, 'net', p_net,
    'pdf_path', '00000000-0000-0000-0000-00000000a001/self-billed/movex/' || p_no || '.pdf') $$;
CREATE FUNCTION pg_temp.old_job(p_id text, p_reg text, p_from text, p_to text, p_day date, p_status text, p_price numeric) RETURNS void LANGUAGE plpgsql AS $$ BEGIN
  INSERT INTO jobs (id, org_id, client_id, status, external_job_number, vehicle_reg, vehicle_make, vehicle_model, vehicle_colour, pickup_contact_name, pickup_contact_phone,
    pickup_company, pickup_address_line1, pickup_city, pickup_postcode, delivery_contact_name, delivery_contact_phone, delivery_address_line1, delivery_city, delivery_postcode, job_date)
  VALUES (p_id::uuid, '00000000-0000-0000-0000-00000000a001', '00000000-0000-0000-0000-00000000c001', p_status, 'MX' || right(p_id, 4), p_reg, 'Test', 'Car', 'Grey', 'P', '01130000000',
    'Known Garage', '1 Pickup St', 'Leeds', p_from, 'D', '01610000000', '2 Delivery Rd', 'York', p_to, p_day);
  IF p_price IS NOT NULL THEN INSERT INTO job_pricing (job_id, org_id, total_price) VALUES (p_id::uuid, '00000000-0000-0000-0000-00000000a001', p_price); END IF; END $$;

-- fees: the real invoices' rounding
DO $$ DECLARE t record; f record; BEGIN
  FOR t IN SELECT * FROM (VALUES (121.98, 7.32, 1.46, 113.20), (180, 10.80, 2.16, 167.04), (120, 7.20, 1.44, 111.36), (368.94, 22.14, 4.43, 342.37), (280, 16.80, 3.36, 259.84), (119.51, 7.17, 1.43, 110.91)) v(g, a, b, n) LOOP
    SELECT * INTO f FROM axentra_private.movex_fees(t.g, 6, 20);
    ASSERT (f.fee, f.vat, f.net) = (t.a, t.b, t.n), 'fees for ' || t.g;
  END LOOP; END $$;

-- nothing happens before set-up; only a self-billing client of your own organisation; drivers can't
SELECT pg_temp.expect_error($$SELECT public.movex_import_accepted('00000000-0000-0000-0000-00000000a001', '{}')$$, '%MOVEX_NOT_SET_UP%');
SELECT pg_temp.act_as('00000000-0000-0000-0000-00000000ddd1');
SELECT pg_temp.expect_error($$SELECT public.movex_save_settings('00000000-0000-0000-0000-00000000c001', 6, 20)$$, '%ADMIN_REQUIRED%');
SELECT pg_temp.expect_error($$SELECT public.movex_new_intake_key()$$, '%ADMIN_REQUIRED%');
SELECT pg_temp.act_as('00000000-0000-0000-0000-00000000aaa1');
SELECT pg_temp.expect_error($$SELECT public.movex_save_settings('00000000-0000-0000-0000-00000000c002', 6, 20)$$, '%CLIENT_NOT_SELF_BILLING%');
SELECT pg_temp.expect_error($$SELECT public.movex_save_settings('00000000-0000-0000-0000-00000000c003', 6, 20)$$, '%CLIENT_NOT_SELF_BILLING%');
SELECT public.movex_save_settings('00000000-0000-0000-0000-00000000c001', 6, 20);
SELECT pg_temp.expect_error($$SELECT intake_key_hash FROM public.movex_settings$$, '%permission denied%');
SELECT pg_temp.expect_error($$SELECT public.movex_import_accepted('00000000-0000-0000-0000-00000000a001', '{}')$$, '%permission denied%');
SELECT pg_temp.expect_error($$SELECT public.movex_import_invoice('00000000-0000-0000-0000-00000000a001', '{}')$$, '%permission denied%');
SELECT pg_temp.expect_error($$UPDATE public.movex_jobs SET net_price = 1$$, '%permission denied%');
CREATE TEMP TABLE k AS SELECT public.movex_new_intake_key() AS key;
RESET ROLE;
DO $$ BEGIN ASSERT (SELECT intake_key_hash FROM movex_settings) = (SELECT encode(sha256(convert_to(key, 'UTF8')), 'hex') FROM k), 'only the hash is stored'; END $$;

-- a new job becomes one priced draft, with a known business address filled in, and importing again changes nothing
SELECT pg_temp.old_job('00000000-0000-0000-0000-000000001001', 'OLD1', 'LS1 1AA', 'YO1 1AA', current_date - 60, 'completed', 50);
DO $$ DECLARE m movex_jobs; j jobs; o uuid := '00000000-0000-0000-0000-00000000a001'; n int; BEGIN
  ASSERT movex_import_accepted(o, pg_temp.accepted('2600001', 'LS1 1AA', 'M1 1AA', current_date + 1, 121.98)) = 'draft_created';
  SELECT * INTO m FROM movex_jobs WHERE movex_job_id = '2600001'; SELECT * INTO j FROM jobs WHERE id = m.job_id;
  ASSERT j.status = 'draft' AND j.job_source = 'movex' AND j.job_date = current_date + 1 AND j.pickup_address_line1 = '1 Pickup St' AND j.pickup_contact_name = '' AND j.delivery_address_line1 = '';
  ASSERT (SELECT total_price FROM job_pricing WHERE job_id = j.id) = 113.20;
  SELECT count(*) INTO n FROM jobs;
  ASSERT movex_import_accepted(o, pg_temp.accepted('2600001', 'LS1 1AA', 'M1 1AA', current_date + 1, 999)) = 'already_imported';
  ASSERT (SELECT count(*) FROM jobs) = n AND (SELECT total_price FROM job_pricing WHERE job_id = j.id) = 113.20;
END $$;

-- a job typed in by hand is linked with its return car, and its price is kept
SELECT pg_temp.old_job('00000000-0000-0000-0000-000000001002', 'AA11 AAA', 'S1 1AA', 'CW1 1AA', current_date - 4, 'completed', 140);
SELECT pg_temp.old_job('00000000-0000-0000-0000-000000001003', 'BB11BBB', 'CW11AA', 'S1 1AA', current_date - 4, 'completed', 140);
DO $$ DECLARE m movex_jobs; o uuid := '00000000-0000-0000-0000-00000000a001'; BEGIN
  ASSERT movex_import_accepted(o, pg_temp.accepted('2600002', 'S1 1AA', 'CW1 1AA', current_date - 4, 320)) = 'linked';
  SELECT * INTO m FROM movex_jobs WHERE movex_job_id = '2600002';
  ASSERT right(m.job_id::text, 4) = '1002' AND right(m.return_job_id::text, 4) = '1003' AND m.net_price = 296.96;
  ASSERT (SELECT sum(total_price) FROM job_pricing WHERE job_id IN (m.job_id, m.return_job_id)) = 280, 'a price already set is kept';
  ASSERT movex_import_accepted(o, pg_temp.accepted('2600003', 'EH1 1AA', 'G1 1AA', current_date - 20, 90)) = 'past_job';
END $$;
-- two jobs it could be: a person chooses; a job whose notes name the Movex ID is certain
SELECT pg_temp.old_job('00000000-0000-0000-0000-000000001004', 'CC11CCC', 'B1 1AA', 'B2 2AA', current_date, 'ready_for_pickup', NULL);
SELECT pg_temp.old_job('00000000-0000-0000-0000-000000001005', 'DD11DDD', 'B1 1AA', 'B2 2AA', current_date, 'ready_for_pickup', NULL);
DO $$ DECLARE o uuid := '00000000-0000-0000-0000-00000000a001'; BEGIN
  ASSERT movex_import_accepted(o, pg_temp.accepted('2600004', 'B1 1AA', 'B2 2AA', current_date, 100)) = 'needs_link';
  UPDATE jobs SET job_notes = 'DRAFT from Movex email. Movex Job ID 2600005 (x)' WHERE id = '00000000-0000-0000-0000-000000001005';
  ASSERT movex_import_accepted(o, pg_temp.accepted('2600005', 'B1 1AA', 'B2 2AA', current_date, 100)) = 'linked';
  ASSERT (SELECT total_price FROM job_pricing WHERE job_id = '00000000-0000-0000-0000-000000001005') = 92.80, 'an unpriced job takes the Movex price';
END $$;

-- finishing a draft with a return car: one price, the route reversed, nothing goes live half-filled
SELECT pg_temp.act_as('00000000-0000-0000-0000-00000000aaa1');
CREATE TEMP TABLE d AS SELECT jsonb_build_object('vehicle_reg', 'ee11eee', 'vehicle_make', 'Vauxhall', 'vehicle_model', 'Corsa', 'vehicle_colour', 'Red',
  'pickup_contact_name', 'Ann', 'pickup_contact_phone', '01130000001', 'pickup_address_line1', '1 A St', 'pickup_city', 'Leeds', 'pickup_postcode', 'LS1 1AA',
  'delivery_contact_name', 'Bob', 'delivery_contact_phone', '01610000002', 'delivery_address_line1', '2 B St', 'delivery_city', 'Manchester', 'delivery_postcode', 'M1 1AA',
  'job_date', current_date + 1, 'earliest_delivery_date', current_date + 1) AS j;
CREATE TEMP TABLE r AS SELECT '{"vehicle_reg":"FF11FFF","vehicle_make":"Ford","vehicle_model":"EcoSport","vehicle_colour":"Blue"}'::jsonb AS j;
CREATE FUNCTION pg_temp.save(p_job jsonb, p_ret jsonb, p_ready boolean) RETURNS uuid LANGUAGE sql AS $$
  SELECT public.movex_save_draft(m.id, p_job, p_ret, 113.20, p_ready, x.updated_at) FROM movex_jobs m JOIN jobs x ON x.id = m.job_id WHERE m.movex_job_id = '2600001' $$;
SELECT pg_temp.expect_error($$SELECT pg_temp.save((SELECT j - 'pickup_contact_name' FROM d), NULL, true)$$, '%MOVEX_JOB_INCOMPLETE: collection contact%');
SELECT pg_temp.expect_error($$SELECT pg_temp.save((SELECT j FROM d), (SELECT j - 'vehicle_make' FROM r), true)$$, '%return car: make%');
SELECT pg_temp.expect_error($$SELECT public.movex_save_draft((SELECT id FROM movex_jobs WHERE movex_job_id = '2600001'), (SELECT j FROM d), NULL, 1, false, '2020-01-01')$$, '%MOVEX_JOB_CHANGED%');
SELECT pg_temp.expect_error($$SELECT public.movex_save_draft((SELECT id FROM movex_jobs WHERE movex_job_id = '2600002'), (SELECT j FROM d), NULL, 1, false, now())$$, '%MOVEX_JOB_NOT_A_DRAFT%');
SELECT pg_temp.save((SELECT j FROM d), (SELECT j FROM r), false);
SELECT pg_temp.save((SELECT j FROM d), NULL, false);
DO $$ BEGIN ASSERT (SELECT return_job_id IS NULL FROM movex_jobs WHERE movex_job_id = '2600001'), 'the return car can be taken off again'; END $$;
SELECT pg_temp.save((SELECT j FROM d), (SELECT j FROM r), true);
DO $$ DECLARE m movex_jobs; a jobs; b jobs; BEGIN
  SELECT * INTO m FROM movex_jobs WHERE movex_job_id = '2600001';
  SELECT * INTO a FROM jobs WHERE id = m.job_id; SELECT * INTO b FROM jobs WHERE id = m.return_job_id;
  ASSERT a.status = 'ready_for_pickup' AND b.status = 'ready_for_pickup' AND a.vehicle_reg = 'EE11EEE' AND b.vehicle_reg = 'FF11FFF';
  ASSERT b.pickup_postcode = 'M1 1AA' AND b.pickup_contact_name = 'Bob' AND b.delivery_postcode = 'LS1 1AA' AND b.delivery_contact_phone = '01130000001' AND b.delivery_city = 'Leeds';
  ASSERT (SELECT total_price FROM job_pricing WHERE job_id = a.id) = 113.20 AND (SELECT total_price FROM job_pricing WHERE job_id = b.id) = 0;
  ASSERT (SELECT pricing_metadata->>'included_with_job_id' FROM job_pricing WHERE job_id = b.id) = a.id::text;
END $$;

-- another organisation sees and changes nothing
SELECT pg_temp.act_as('00000000-0000-0000-0000-00000000bbb1');
DO $$ BEGIN ASSERT (SELECT count(*) FROM movex_jobs) = 0 AND (SELECT count(*) FROM movex_settings) = 0; END $$;
SELECT pg_temp.expect_error($$SELECT public.movex_link_job((SELECT id FROM public.movex_jobs LIMIT 1), NULL)$$, '%MOVEX_JOB_NOT_FOUND%');
SELECT pg_temp.act_as('00000000-0000-0000-0000-00000000ddd1');
DO $$ BEGIN ASSERT (SELECT count(*) FROM movex_jobs) = 0, 'a driver sees no Movex prices'; END $$;
RESET ROLE;

-- invoices: recorded once at the full amount, both cars billed, fee kept apart
DO $$ DECLARE o uuid := '00000000-0000-0000-0000-00000000a001'; v invoices; i movex_invoices; BEGIN
  ASSERT movex_import_invoice(o, pg_temp.paid('1300002', '2600002', ARRAY['AA11AAA', 'BB11BBB'], current_date - 4, 320, 19.20, 3.84, 296.96)) = 'recorded',
    'got ' || coalesce((SELECT reason FROM movex_invoices WHERE invoice_number = '1300002'), 'nothing');
  SELECT * INTO i FROM movex_invoices WHERE invoice_number = '1300002'; SELECT * INTO v FROM invoices WHERE id = i.invoice_id;
  ASSERT v.status = 'paid' AND v.self_billed AND v.total = 320 AND v.paid_at = current_date AND (SELECT count(*) FROM invoice_items WHERE invoice_id = v.id) = 2;
  ASSERT (SELECT sum(total_price) FROM job_pricing WHERE right(job_id::text, 4) IN ('1002', '1003')) = 280, 'recording never changes a price';
  ASSERT movex_import_invoice(o, pg_temp.paid('1300002', '2600002', ARRAY['AA11AAA'], current_date, 1, 0, 0, 1)) = 'already_imported';
  -- paid before the job is closed: waits, then records itself
  ASSERT movex_import_invoice(o, pg_temp.paid('1300001', '2600001', ARRAY['EE11EEE', 'FF11FFF'], current_date + 1, 121.98, 7.32, 1.46, 113.20)) = 'needs_check';
  ASSERT (SELECT reason FROM movex_invoices WHERE invoice_number = '1300001') = 'JOB_NOT_FINISHED';
  UPDATE jobs SET status = 'completed' WHERE id IN (SELECT unnest(ARRAY[job_id, return_job_id]) FROM movex_jobs WHERE movex_job_id = '2600001');
  ASSERT movex_intake_seen(o) = 1;
  ASSERT (SELECT status FROM movex_invoices WHERE invoice_number = '1300001') = 'recorded';
  -- things that must stop for a person
  ASSERT movex_import_invoice(o, pg_temp.paid('1300003', '2699999', ARRAY['ZZ11ZZZ'], current_date, 100, 6, 1.20, 92.80)) = 'needs_check';
  ASSERT (SELECT reason FROM movex_invoices WHERE invoice_number = '1300003') = 'JOB_NOT_FOUND';
  ASSERT movex_import_invoice(o, pg_temp.paid('1300004', '2699998', ARRAY['OLD1'], current_date, 100, 6, 1.20, 95)) = 'needs_check';
  ASSERT (SELECT reason FROM movex_invoices WHERE invoice_number = '1300004') = 'TOTALS_DIFFER';
END $$;
SELECT pg_temp.old_job('00000000-0000-0000-0000-000000001006', 'GG11 GGG', 'N1 1AA', 'N2 2AA', current_date - 5, 'completed', NULL);
SELECT pg_temp.old_job('00000000-0000-0000-0000-000000001007', 'HH11 HHH', 'N3 1AA', 'N4 2AA', current_date - 5, 'completed', 99);
DO $$ DECLARE o uuid := '00000000-0000-0000-0000-00000000a001'; BEGIN
  -- no accepted email, but the registration is one finished job of theirs that week
  ASSERT movex_import_invoice(o, pg_temp.paid('1300006', '2600006', ARRAY['GG11GGG'], current_date - 5, 100, 6, 1.20, 92.80)) = 'recorded';
  ASSERT (SELECT total_price FROM job_pricing WHERE right(job_id::text, 4) = '1006') = 92.80;
  PERFORM movex_import_accepted(o, pg_temp.accepted('2600007', 'N3 1AA', 'N4 2AA', current_date - 5, 110));
  ASSERT movex_import_invoice(o, pg_temp.paid('1300007', '2600007', ARRAY['HH11HHH'], current_date - 5, 100, 6, 1.20, 92.80)) = 'needs_check';
  ASSERT (SELECT reason FROM movex_invoices WHERE invoice_number = '1300007') = 'PRICE_DIFFERS';
  ASSERT movex_import_cancelled(o, '2600004', now()) = 'flagged' AND movex_import_cancelled(o, '2600004', now()) = 'not_ours';
END $$;
SELECT pg_temp.act_as('00000000-0000-0000-0000-00000000aaa1');
DO $$ BEGIN
  ASSERT public.movex_confirm_invoice((SELECT id FROM movex_invoices WHERE invoice_number = '1300007')) IS NULL, 'checked by a person: recorded';
  ASSERT public.movex_confirm_invoice((SELECT id FROM movex_invoices WHERE invoice_number = '1300004')) = 'TOTALS_DIFFER', 'a check never overrides sums that are wrong';
  PERFORM public.movex_dismiss_invoice((SELECT id FROM movex_invoices WHERE invoice_number = '1300003'));
  PERFORM public.movex_use_movex_price((SELECT id FROM movex_jobs WHERE movex_job_id = '2600002'));
  ASSERT (SELECT total_price FROM job_pricing WHERE right(job_id::text, 4) = '1002') = 296.96 AND (SELECT total_price FROM job_pricing WHERE right(job_id::text, 4) = '1003') = 0;
  PERFORM public.movex_link_job((SELECT id FROM movex_jobs WHERE movex_job_id = '2600004'), '00000000-0000-0000-0000-000000001004');
END $$;
RESET ROLE;
DO $$ BEGIN RAISE NOTICE 'ALL MOVEX INTAKE TESTS PASSED'; END $$;
ROLLBACK;
