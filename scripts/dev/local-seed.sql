-- Synthetic data for the LOCAL stack only. Run by scripts/dev/local-stack.sh; safe to run again.
-- Nothing here is, or resembles, a real customer, driver or vehicle.
DO $$ BEGIN
  IF (SELECT coalesce(shobj_description(oid, 'pg_database'), '') FROM pg_database WHERE datname = current_database())
     <> 'axentra-local-disposable' THEN
    RAISE EXCEPTION 'REFUSED: this database is not marked as Axentra local disposable';
  END IF;
END $$;

BEGIN;
INSERT INTO public.organisations (id, name) VALUES ('10ca1000-0000-4000-8000-000000000001', 'Axentra Local Test')
ON CONFLICT DO NOTHING;

UPDATE public.user_profiles p
   SET role = v.role, account_status = 'active', org_id = '10ca1000-0000-4000-8000-000000000001',
       first_name = v.first_name, last_name = 'Example', display_name = v.first_name || ' Example'
  FROM (VALUES ('driver@axentra.test', 'driver', 'Dana'),
               ('admin@axentra.test', 'admin', 'Ari'),
               ('owner@axentra.test', 'super_admin', 'Olu')) AS v(email, role, first_name)
 WHERE lower(p.email) = v.email;

INSERT INTO public.driver_profiles (id, user_id, org_id, full_name)
SELECT '10ca1000-0000-4000-8000-0000000000d1', auth_user_id, org_id, 'Dana Example'
  FROM public.user_profiles WHERE lower(email) = 'driver@axentra.test'
   AND NOT EXISTS (SELECT 1 FROM public.driver_profiles d WHERE d.user_id = auth_user_id);

INSERT INTO public.clients (id, org_id, name)
VALUES ('10ca1000-0000-4000-8000-0000000000c1', '10ca1000-0000-4000-8000-000000000001', 'Example Motors (test)')
ON CONFLICT DO NOTHING;

INSERT INTO public.jobs (id, org_id, client_id, driver_id, external_job_number, status, job_date,
  vehicle_reg, vehicle_make, vehicle_model, vehicle_colour,
  pickup_contact_name, pickup_contact_phone, pickup_address_line1, pickup_city, pickup_postcode,
  delivery_contact_name, delivery_contact_phone, delivery_address_line1, delivery_city, delivery_postcode)
SELECT ('10ca1000-0000-4000-8000-00000000000' || n)::uuid, '10ca1000-0000-4000-8000-000000000001',
       '10ca1000-0000-4000-8000-0000000000c1',
       CASE WHEN n = 1 THEN (SELECT id FROM public.driver_profiles WHERE full_name = 'Dana Example' LIMIT 1) END,
       'LOCAL-000' || n, 'ready_for_pickup', current_date + (n - 1),
       'TE57 AX' || chr(64 + n), 'Test', 'Model ' || n, 'White',
       'Pickup Contact', '07700 900001', n || ' Example Street', 'Leeds', 'LS1 1AA',
       'Delivery Contact', '07700 900002', n || ' Sample Road', 'Bristol', 'BS1 1AA'
  FROM generate_series(1, 4) AS n
ON CONFLICT (id) DO NOTHING;
COMMIT;
