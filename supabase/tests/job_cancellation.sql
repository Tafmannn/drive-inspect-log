-- Synthetic staging fixtures. Always roll back.
BEGIN;

CREATE FUNCTION pg_temp.expect_error(p_sql text, p_pattern text) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE v_ok boolean := false;
BEGIN
  BEGIN
    EXECUTE p_sql;
    v_ok := true;
  EXCEPTION WHEN others THEN
    IF SQLERRM !~ p_pattern THEN
      RAISE EXCEPTION 'expected error matching "%", got "%" for: %', p_pattern, SQLERRM, p_sql;
    END IF;
  END;
  IF v_ok THEN
    RAISE EXCEPTION 'expected error matching "%" but it succeeded: %', p_pattern, p_sql;
  END IF;
END $$;

CREATE FUNCTION pg_temp.check(p_ok boolean, p_what text) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  IF p_ok IS DISTINCT FROM true THEN RAISE EXCEPTION 'CHECK FAILED: %', p_what; END IF;
END $$;

GRANT EXECUTE ON FUNCTION pg_temp.expect_error(text, text), pg_temp.check(boolean, text) TO authenticated;

-- ── fixtures (as the table owner) ────────────────────────────────────────────
INSERT INTO public.organisations (id, name) VALUES
  ('a1b00000-0000-0000-0000-000000000001', 'Abort Test Org 1'),
  ('a1b00000-0000-0000-0000-000000000002', 'Abort Test Org 2');

INSERT INTO auth.users (id, email) VALUES
  ('b1b00000-0000-0000-0000-000000000001', 'admin1@abort.test'),
  ('b1b00000-0000-0000-0000-000000000002', 'super@abort.test'),
  ('b1b00000-0000-0000-0000-000000000003', 'driver1@abort.test'),
  ('b1b00000-0000-0000-0000-000000000004', 'driver2@abort.test'),
  ('b1b00000-0000-0000-0000-000000000005', 'admin2@abort.test')
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.user_profiles (auth_user_id, email, org_id, role, account_status) VALUES
  ('b1b00000-0000-0000-0000-000000000001', 'admin1@abort.test',  'a1b00000-0000-0000-0000-000000000001', 'admin', 'active'),
  ('b1b00000-0000-0000-0000-000000000002', 'super@abort.test',   'a1b00000-0000-0000-0000-000000000001', 'super_admin', 'active'),
  ('b1b00000-0000-0000-0000-000000000003', 'driver1@abort.test', 'a1b00000-0000-0000-0000-000000000001', 'driver', 'active'),
  ('b1b00000-0000-0000-0000-000000000004', 'driver2@abort.test', 'a1b00000-0000-0000-0000-000000000001', 'driver', 'active'),
  ('b1b00000-0000-0000-0000-000000000005', 'admin2@abort.test',  'a1b00000-0000-0000-0000-000000000002', 'admin', 'active')
-- a sign-up trigger may already have created the profile from auth.users
ON CONFLICT (auth_user_id) DO UPDATE
  SET org_id = EXCLUDED.org_id, role = EXCLUDED.role, account_status = EXCLUDED.account_status;

INSERT INTO public.driver_profiles (id, org_id, user_id, full_name) VALUES
  ('d1b00000-0000-0000-0000-000000000001', 'a1b00000-0000-0000-0000-000000000001', 'b1b00000-0000-0000-0000-000000000003', 'Driver One'),
  ('d1b00000-0000-0000-0000-000000000002', 'a1b00000-0000-0000-0000-000000000001', 'b1b00000-0000-0000-0000-000000000004', 'Driver Two');

INSERT INTO public.clients (id, org_id, name) VALUES
  ('c1b00000-0000-0000-0000-000000000001', 'a1b00000-0000-0000-0000-000000000001', 'Abort Test Client');

INSERT INTO public.vehicle_mot_evidence(org_id,registration,verified_at,source,dvsa_status,mot_status,movement_decision,cover_until,reliance_until,reason_codes,rule_version)
VALUES ('a1b00000-0000-0000-0000-000000000001','AB12CDE',now(),'DVSA','available','valid','allowed',current_date+90,now()+interval '24 hours','{}','mot-v2.test');

INSERT INTO public.jobs (id, org_id, external_job_number, status, driver_id, client_id, has_pickup_inspection,
  current_run_id, vehicle_reg, vehicle_make, vehicle_model, vehicle_colour,
  pickup_contact_name, pickup_contact_phone, pickup_address_line1, pickup_city, pickup_postcode,
  delivery_contact_name, delivery_contact_phone, delivery_address_line1, delivery_city, delivery_postcode)
SELECT v.id::uuid, v.org::uuid, v.ref, v.status, v.driver::uuid, v.client::uuid, v.has_pickup,
  gen_random_uuid(), 'AB12 CDE', 'Ford', 'Focus', 'Blue',
  'P', '0', '1 A St', 'Leeds', 'LS1 1AA', 'D', '0', '2 B St', 'York', 'YO1 1AA'
FROM (VALUES
  ('e1b00000-0000-0000-0000-000000000001', 'a1b00000-0000-0000-0000-000000000001', 'ABT-1', 'assigned',        'd1b00000-0000-0000-0000-000000000001', 'c1b00000-0000-0000-0000-000000000001', false),
  ('e1b00000-0000-0000-0000-000000000002', 'a1b00000-0000-0000-0000-000000000001', 'ABT-2', 'ready_for_pickup', NULL,                                  'c1b00000-0000-0000-0000-000000000001', false),
  ('e1b00000-0000-0000-0000-000000000004', 'a1b00000-0000-0000-0000-000000000001', 'ABT-4', 'pickup_complete',  'd1b00000-0000-0000-0000-000000000001', NULL, true)
) AS v(id, org, ref, status, driver, client, has_pickup);

INSERT INTO public.job_pricing (job_id, org_id, total_price) VALUES
  ('e1b00000-0000-0000-0000-000000000001', 'a1b00000-0000-0000-0000-000000000001', 250.00);
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','b1b00000-0000-0000-0000-000000000003',true);
SELECT public.request_job_abort('e1b00000-0000-0000-0000-000000000001');
SELECT set_config('request.jwt.claim.sub','b1b00000-0000-0000-0000-000000000001',true);
UPDATE public.jobs SET status='cancelled', cancellation_reason='Cancelled by Client — withdrawn'
 WHERE id='e1b00000-0000-0000-0000-000000000001';
SELECT pg_temp.check((SELECT status='cancelled' AND cancellation_reason LIKE 'Cancelled by Client%' FROM public.jobs WHERE id='e1b00000-0000-0000-0000-000000000001'),'status');
SELECT pg_temp.check((SELECT total_price=250 FROM public.job_pricing WHERE job_id='e1b00000-0000-0000-0000-000000000001'),'quote');
SELECT pg_temp.check((SELECT status='superseded' FROM public.job_abort_requests WHERE job_id='e1b00000-0000-0000-0000-000000000001'),'request');
SELECT pg_temp.check((SELECT count(*)=1 FROM public.job_activity_log WHERE job_id='e1b00000-0000-0000-0000-000000000001' AND notes='Cancelled by Client — withdrawn'),'audit');
SELECT pg_temp.expect_error($q$UPDATE public.jobs SET status='pickup_in_progress' WHERE id='e1b00000-0000-0000-0000-000000000001'$q$, 'REOPEN_CANCELLED_JOB_FIRST');
SELECT pg_temp.expect_error($q$UPDATE public.jobs SET status='cancelled',cancellation_reason='Cancelled by Axentra' WHERE id='e1b00000-0000-0000-0000-000000000004'$q$, 'CANCELLATION_AFTER_COLLECTION');
SELECT pg_temp.expect_error($q$INSERT INTO public.invoices (org_id,client_name,invoice_number,status,job_id,subtotal,total) VALUES ('a1b00000-0000-0000-0000-000000000001','Test','CAN-1','draft','e1b00000-0000-0000-0000-000000000001',100,100)$q$, 'JOB_CANCELLED_NO_CHARGE');
INSERT INTO public.invoices (id,org_id,client_name,invoice_number,status,subtotal,total)
 VALUES ('f1b00000-0000-0000-0000-000000000001','a1b00000-0000-0000-0000-000000000001','Test','CAN-2','draft',100,100);
SELECT pg_temp.expect_error($q$INSERT INTO public.invoice_items(invoice_id,job_id,description,quantity,unit_price,amount) VALUES ('f1b00000-0000-0000-0000-000000000001','e1b00000-0000-0000-0000-000000000001','Move',1,100,100)$q$, 'JOB_CANCELLED_NO_CHARGE');
SELECT pg_temp.expect_error($q$INSERT INTO public.invoice_expenses(invoice_id,job_id,ref,expense_date,category,amount_gross,amount_charged) VALUES ('f1b00000-0000-0000-0000-000000000001','e1b00000-0000-0000-0000-000000000001','R01',current_date,'Fuel',10,10)$q$, 'JOB_CANCELLED_NO_CHARGE');
INSERT INTO public.invoice_items(invoice_id,job_id,description,quantity,unit_price,amount) VALUES ('f1b00000-0000-0000-0000-000000000001','e1b00000-0000-0000-0000-000000000002','Move',1,100,100);
SELECT pg_temp.expect_error($q$UPDATE public.jobs SET status='cancelled',cancellation_reason='Cancelled by Axentra' WHERE id='e1b00000-0000-0000-0000-000000000002'$q$, 'JOB_ON_LIVE_INVOICE');
SELECT public.reopen_job('e1b00000-0000-0000-0000-000000000001','Rebooked');
SELECT pg_temp.check((SELECT status='ready_for_pickup' AND cancellation_reason IS NULL FROM public.jobs WHERE id='e1b00000-0000-0000-0000-000000000001'),'reopen');
SELECT pg_temp.expect_error($q$UPDATE public.jobs SET status='cancelled' WHERE id='e1b00000-0000-0000-0000-000000000001'$q$, 'CANCELLATION_SOURCE_REQUIRED');
UPDATE public.jobs SET status='cancelled', cancellation_reason='Cancelled by Axentra'
 WHERE id='e1b00000-0000-0000-0000-000000000001';
SELECT pg_temp.check((SELECT count(*)=2 FROM public.job_activity_log WHERE job_id='e1b00000-0000-0000-0000-000000000001' AND to_status='cancelled'),'separate cancellations');
SELECT pg_temp.check(NOT EXISTS(SELECT FROM public.job_aborts WHERE job_id='e1b00000-0000-0000-0000-000000000001'),'no abort claim');
SELECT set_config('request.jwt.claim.sub','b1b00000-0000-0000-0000-000000000002',true);
SELECT public.super_admin_override_job_status('e1b00000-0000-0000-0000-000000000004','cancelled','Corrected erroneous collection');
SELECT pg_temp.check((SELECT status='cancelled' FROM public.jobs WHERE id='e1b00000-0000-0000-0000-000000000004'),'audited override');
SELECT pg_temp.check((SELECT count(*)=1 FROM public.job_status_overrides WHERE job_id='e1b00000-0000-0000-0000-000000000004' AND reason='Corrected erroneous collection'),'override reason');
SELECT 'PASS' AS cancellation_checks;
ROLLBACK;
