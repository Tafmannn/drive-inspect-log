-- Disposable local database only; fixtures rolled back.
BEGIN;
INSERT INTO public.organisations (id, name) VALUES
 ('a5b00000-0000-0000-0000-000000000001', 'Booking Gate Test'),
 ('a5b00000-0000-0000-0000-000000000002', 'Booking Gate Other');
INSERT INTO auth.users (id, email) VALUES
 ('b5b00000-0000-0000-0000-000000000001', 'admin@booking.test'),
 ('b5b00000-0000-0000-0000-000000000002', 'driver@booking.test');
INSERT INTO public.user_profiles (auth_user_id, email, org_id, role, account_status) VALUES
 ('b5b00000-0000-0000-0000-000000000001', 'admin@booking.test', 'a5b00000-0000-0000-0000-000000000001', 'admin', 'active'),
 ('b5b00000-0000-0000-0000-000000000002', 'driver@booking.test', 'a5b00000-0000-0000-0000-000000000001', 'driver', 'active')
ON CONFLICT (auth_user_id) DO UPDATE SET org_id = EXCLUDED.org_id, role = EXCLUDED.role, account_status = EXCLUDED.account_status;
INSERT INTO public.clients (id, org_id, name, is_active) VALUES
 ('c5b00000-0000-0000-0000-000000000001', 'a5b00000-0000-0000-0000-000000000001', 'Active client', true),
 ('c5b00000-0000-0000-0000-000000000002', 'a5b00000-0000-0000-0000-000000000001', 'Inactive client', false),
 ('c5b00000-0000-0000-0000-000000000003', 'a5b00000-0000-0000-0000-000000000002', 'Foreign client', true);
INSERT INTO public.driver_profiles (id, org_id, user_id, full_name, is_active) VALUES
 ('d5b00000-0000-0000-0000-000000000001', 'a5b00000-0000-0000-0000-000000000001', 'b5b00000-0000-0000-0000-000000000002', 'Active driver', true);

CREATE FUNCTION pg_temp.try_booking(
 p_source text DEFAULT 'direct', p_model text DEFAULT 'Focus', p_postcode text DEFAULT 'LS1 1AA',
 p_status text DEFAULT 'ready_for_pickup', p_client uuid DEFAULT NULL, p_driver uuid DEFAULT NULL,
 p_email text DEFAULT NULL
) RETURNS uuid LANGUAGE sql SECURITY INVOKER AS $$
 INSERT INTO public.jobs (org_id, external_job_number, job_source, vehicle_reg, vehicle_make, vehicle_model, vehicle_colour,
  pickup_contact_name, pickup_contact_phone, pickup_address_line1, pickup_city, pickup_postcode, pickup_contact_email,
  delivery_contact_name, delivery_contact_phone, delivery_address_line1, delivery_city, delivery_postcode, status, client_id, driver_id)
 VALUES ('a5b00000-0000-0000-0000-000000000001', gen_random_uuid()::text, p_source, 'AB12 CDE', 'Ford', p_model, 'Blue',
  'Collection', '01130000000', '1 Road', 'Leeds', p_postcode, p_email,
  'Delivery', '01130000000', '2 Road', 'York', 'YO1 1AA', p_status, p_client, p_driver)
 RETURNING id;
$$;
CREATE FUNCTION pg_temp.expect_rejection(p_sql text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  BEGIN
    EXECUTE p_sql;
  EXCEPTION WHEN insufficient_privilege OR check_violation THEN
    RETURN;
  END;
  RAISE EXCEPTION 'Unfinished or unauthorized booking was accepted: %', p_sql;
END $$;
GRANT EXECUTE ON FUNCTION pg_temp.try_booking(text,text,text,text,uuid,uuid,text), pg_temp.expect_rejection(text) TO authenticated;

-- A trusted owner can still create a legacy/import record; no retroactive validation.
SELECT pg_temp.try_booking(p_source => NULL);
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', 'b5b00000-0000-0000-0000-000000000001', true);
SELECT pg_temp.expect_rejection($$SELECT pg_temp.try_booking(p_source => NULL)$$);
SELECT pg_temp.expect_rejection($$SELECT pg_temp.try_booking(p_source => 'unknown')$$);
SELECT pg_temp.expect_rejection($$SELECT pg_temp.try_booking(p_model => E' \t\n')$$);
SELECT pg_temp.expect_rejection($$SELECT pg_temp.try_booking(p_postcode => 'invalid')$$);
SELECT pg_temp.expect_rejection($$SELECT pg_temp.try_booking(p_status => 'assigned')$$);
SELECT pg_temp.expect_rejection($$SELECT pg_temp.try_booking(p_email => 'not-email')$$);
SELECT pg_temp.expect_rejection($$SELECT pg_temp.try_booking(p_client => 'c5b00000-0000-0000-0000-000000000002')$$);
SELECT pg_temp.expect_rejection($$SELECT pg_temp.try_booking(p_client => 'c5b00000-0000-0000-0000-000000000003')$$);
SELECT pg_temp.expect_rejection($$SELECT pg_temp.try_booking(p_driver => 'd5b00000-0000-0000-0000-000000000099')$$);
-- Complete one-off/unassigned and complete linked/assigned bookings are allowed.
SELECT pg_temp.try_booking();
SELECT pg_temp.try_booking(p_client => 'c5b00000-0000-0000-0000-000000000001', p_driver => 'd5b00000-0000-0000-0000-000000000001');
SELECT set_config('request.jwt.claim.sub', 'b5b00000-0000-0000-0000-000000000002', true);
SELECT pg_temp.expect_rejection($$SELECT pg_temp.try_booking()$$);
RESET ROLE;
DO $$
BEGIN
  IF (SELECT count(*) FROM public.jobs WHERE org_id = 'a5b00000-0000-0000-0000-000000000001') <> 3 THEN
    RAISE EXCEPTION 'Unexpected booking count';
  END IF;
END $$;
ROLLBACK;
\echo MANUAL BOOKING GATES: ALL CHECKS PASSED
