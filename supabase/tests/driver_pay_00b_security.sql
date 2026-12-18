-- Batch 00B — behavioural security tests for N-01 (legacy driver pay terms)
-- and F-01 (expense ownership / claimant spoofing), with synthetic driver,
-- admin, super-admin, customer, inactive and cross-organisation identities.
-- Disposable database only. Everything runs in one transaction and is rolled back.
\set ON_ERROR_STOP on
BEGIN;

-- expect_error(sql, pattern): run sql as the CURRENT role; it must fail with a
-- message matching pattern. Any success, or a different error, fails the run.
CREATE FUNCTION pg_temp.expect_error(p_sql text, p_pattern text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  BEGIN
    EXECUTE p_sql;
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM !~* p_pattern THEN
      RAISE EXCEPTION 'expected error /%/ but got: % (sql: %)', p_pattern, SQLERRM, p_sql;
    END IF;
    RETURN;
  END;
  RAISE EXCEPTION 'expected error /%/ but statement succeeded: %', p_pattern, p_sql;
END $$;
CREATE FUNCTION pg_temp.as_user(p_uid text) RETURNS void LANGUAGE sql AS $$
  SELECT set_config('request.jwt.claim.sub', p_uid, true);
  SELECT set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
$$;
GRANT EXECUTE ON FUNCTION pg_temp.expect_error(text, text) TO PUBLIC;
GRANT EXECUTE ON FUNCTION pg_temp.as_user(text) TO PUBLIC;

-- ---------------------------------------------------------------- fixtures
-- Orgs: A (…a01), B (…b01). Users: 1x admin A, 1x admin B, super admin,
-- drivers A1/A2 (active), A3 (suspended), A4 (active, no profile yet),
-- driver B1, suspended admin A, customer (client role) in A.
INSERT INTO public.organisations (id, name) VALUES
  ('d0b00000-0000-0000-0000-000000000a01', 'Synthetic 00B Org A'),
  ('d0b00000-0000-0000-0000-000000000b01', 'Synthetic 00B Org B');
INSERT INTO auth.users (id, email) VALUES
  ('d0b00000-0000-0000-0000-0000000000a1', '00b-admin-a@example.test'),
  ('d0b00000-0000-0000-0000-0000000000b1', '00b-admin-b@example.test'),
  ('d0b00000-0000-0000-0000-0000000000f1', '00b-super@example.test'),
  ('d0b00000-0000-0000-0000-0000000000d1', '00b-driver-a1@example.test'),
  ('d0b00000-0000-0000-0000-0000000000d2', '00b-driver-a2@example.test'),
  ('d0b00000-0000-0000-0000-0000000000d3', '00b-driver-a3-suspended@example.test'),
  ('d0b00000-0000-0000-0000-0000000000d4', '00b-driver-a4-new@example.test'),
  ('d0b00000-0000-0000-0000-0000000000e1', '00b-driver-b1@example.test'),
  ('d0b00000-0000-0000-0000-0000000000a9', '00b-admin-a-suspended@example.test'),
  ('d0b00000-0000-0000-0000-0000000000c1', '00b-customer-a@example.test');
INSERT INTO public.user_profiles (auth_user_id, org_id, role, account_status, email) VALUES
  ('d0b00000-0000-0000-0000-0000000000a1', 'd0b00000-0000-0000-0000-000000000a01', 'admin',       'active',    '00b-admin-a@example.test'),
  ('d0b00000-0000-0000-0000-0000000000b1', 'd0b00000-0000-0000-0000-000000000b01', 'admin',       'active',    '00b-admin-b@example.test'),
  ('d0b00000-0000-0000-0000-0000000000f1', 'd0b00000-0000-0000-0000-000000000a01', 'super_admin', 'active',    '00b-super@example.test'),
  ('d0b00000-0000-0000-0000-0000000000d1', 'd0b00000-0000-0000-0000-000000000a01', 'driver',      'active',    '00b-driver-a1@example.test'),
  ('d0b00000-0000-0000-0000-0000000000d2', 'd0b00000-0000-0000-0000-000000000a01', 'driver',      'active',    '00b-driver-a2@example.test'),
  ('d0b00000-0000-0000-0000-0000000000d3', 'd0b00000-0000-0000-0000-000000000a01', 'driver',      'suspended', '00b-driver-a3-suspended@example.test'),
  ('d0b00000-0000-0000-0000-0000000000d4', 'd0b00000-0000-0000-0000-000000000a01', 'driver',      'active',    '00b-driver-a4-new@example.test'),
  ('d0b00000-0000-0000-0000-0000000000e1', 'd0b00000-0000-0000-0000-000000000b01', 'driver',      'active',    '00b-driver-b1@example.test'),
  ('d0b00000-0000-0000-0000-0000000000a9', 'd0b00000-0000-0000-0000-000000000a01', 'admin',       'suspended', '00b-admin-a-suspended@example.test')
ON CONFLICT (auth_user_id) DO UPDATE SET org_id = EXCLUDED.org_id, role = EXCLUDED.role, account_status = EXCLUDED.account_status;
-- Customer portal user: client role carries client_id and no org_id.
INSERT INTO public.clients (id, org_id, name) VALUES ('d0b00000-0000-0000-0000-00000000c1c1', 'd0b00000-0000-0000-0000-000000000a01', 'Synthetic 00B Customer');
INSERT INTO public.user_profiles (auth_user_id, org_id, client_id, role, account_status, email) VALUES
  ('d0b00000-0000-0000-0000-0000000000c1', NULL, 'd0b00000-0000-0000-0000-00000000c1c1', 'client', 'active', '00b-customer-a@example.test')
ON CONFLICT (auth_user_id) DO UPDATE SET org_id = NULL, client_id = EXCLUDED.client_id, role = 'client', account_status = 'active';
INSERT INTO public.driver_profiles (id, user_id, org_id, full_name) VALUES
  ('d0b00000-0000-0000-0000-00000000dd01', 'd0b00000-0000-0000-0000-0000000000d1', 'd0b00000-0000-0000-0000-000000000a01', 'Driver A1'),
  ('d0b00000-0000-0000-0000-00000000dd02', 'd0b00000-0000-0000-0000-0000000000d2', 'd0b00000-0000-0000-0000-000000000a01', 'Driver A2'),
  ('d0b00000-0000-0000-0000-00000000dd03', 'd0b00000-0000-0000-0000-0000000000d3', 'd0b00000-0000-0000-0000-000000000a01', 'Driver A3'),
  ('d0b00000-0000-0000-0000-00000000ee01', 'd0b00000-0000-0000-0000-0000000000e1', 'd0b00000-0000-0000-0000-000000000b01', 'Driver B1');
INSERT INTO public.jobs (id, org_id, driver_id, vehicle_reg, vehicle_make, vehicle_model, vehicle_colour,
  pickup_contact_name, pickup_contact_phone, pickup_address_line1, pickup_city, pickup_postcode,
  delivery_contact_name, delivery_contact_phone, delivery_address_line1, delivery_city, delivery_postcode)
SELECT v.id::uuid, v.org::uuid, v.drv::uuid, 'S00B', 'Test', 'Car', 'Grey', 'P', '07000000000', '1 Street', 'Leeds', 'LS1 1AA',
       'D', '07000000001', '2 Road', 'York', 'YO1 1AA'
  FROM (VALUES ('d0b00000-0000-0000-0000-000000000ca1', 'd0b00000-0000-0000-0000-000000000a01', 'd0b00000-0000-0000-0000-00000000dd01'),
               ('d0b00000-0000-0000-0000-000000000ca3', 'd0b00000-0000-0000-0000-000000000a01', 'd0b00000-0000-0000-0000-00000000dd03'),
               ('d0b00000-0000-0000-0000-000000000cb1', 'd0b00000-0000-0000-0000-000000000b01', 'd0b00000-0000-0000-0000-00000000ee01')) v(id, org, drv);
-- A legacy (pre-migration style) expense on job A1, never attributed.
INSERT INTO public.expenses (id, job_id, org_id, date, amount, category, upload_status, ownership_source)
VALUES ('d0b00000-0000-0000-0000-0000000e0001', 'd0b00000-0000-0000-0000-000000000ca1', 'd0b00000-0000-0000-0000-000000000a01',
        current_date, 12.50, 'Fuel', 'uploaded', 'legacy_unattributed');
DO $$ BEGIN
  ASSERT public.user_has_permission('d0b00000-0000-0000-0000-0000000000a1', 'driver_pay.legacy_terms.view'), 'admin template grants driver_pay.legacy_terms.view';
  ASSERT NOT public.user_has_permission('d0b00000-0000-0000-0000-0000000000d1', 'driver_pay.legacy_terms.view'), 'driver template denies';
  ASSERT public.user_has_permission('d0b00000-0000-0000-0000-0000000000f1', 'driver_pay.audit.view'), 'super admin inherits audit permission';
  ASSERT NOT public.user_has_permission('d0b00000-0000-0000-0000-0000000000a1', 'driver_pay.audit.view'), 'admin lacks audit permission';
END $$;

-- ============================================================== N-01
SET LOCAL ROLE authenticated;

-- Driver A1: no read exposure, no write path, self-service preserved.
SELECT pg_temp.as_user('d0b00000-0000-0000-0000-0000000000d1');
DO $$ BEGIN
  ASSERT (SELECT count(*) FROM public.driver_profiles WHERE user_id = auth.uid()) = 1, 'driver sees own profile';
  ASSERT (SELECT pay_rate IS NULL AND pay_basis IS NULL AND payout_terms IS NULL FROM public.driver_profiles WHERE user_id = auth.uid()),
         'legacy pay columns disclose nothing';
END $$;
SELECT pg_temp.expect_error($q$SELECT * FROM driver_pay.legacy_pay_terms$q$, 'permission denied');
SELECT pg_temp.expect_error($q$SELECT * FROM driver_pay.audit_events$q$, 'permission denied');
SELECT pg_temp.expect_error($q$SELECT * FROM public.driver_pay_list_legacy_terms(NULL)$q$, 'DRIVER_PAY_ADMIN_ONLY');
SELECT pg_temp.expect_error($q$SELECT * FROM public.driver_pay_set_legacy_terms('d0b00000-0000-0000-0000-00000000dd01', 99, 'per_job', NULL, 'self raise')$q$, 'DRIVER_PAY_ADMIN_ONLY');
SELECT pg_temp.expect_error($q$UPDATE public.driver_profiles SET pay_rate = 99, pay_basis = 'per_job' WHERE user_id = auth.uid()$q$, 'LEGACY_PAY_FIELDS_RELOCATED|legacy_pay_fields_relocated');
SELECT pg_temp.expect_error($q$UPDATE public.driver_profiles SET payout_terms = 'weekly' WHERE user_id = auth.uid()$q$, 'LEGACY_PAY_FIELDS_RELOCATED|legacy_pay_fields_relocated');
SELECT pg_temp.expect_error($q$UPDATE public.driver_profiles SET bank_captured = true WHERE user_id = auth.uid()$q$, 'DRIVER_FINANCIAL_FIELDS_ADMIN_ONLY');
SELECT pg_temp.expect_error($q$UPDATE public.driver_profiles SET employment_type = 'employed' WHERE user_id = auth.uid()$q$, 'DRIVER_FINANCIAL_FIELDS_ADMIN_ONLY');
UPDATE public.driver_profiles SET phone = '07111111111', emergency_contact_name = 'Kin' WHERE user_id = auth.uid();
DO $$ BEGIN ASSERT (SELECT phone FROM public.driver_profiles WHERE user_id = auth.uid()) = '07111111111', 'driver self-service edit still works'; END $$;
DO $$ BEGIN ASSERT (SELECT count(*) FROM public.driver_profiles WHERE org_id = 'd0b00000-0000-0000-0000-000000000b01') = 0, 'driver cannot see other org drivers'; END $$;

-- Driver A4 (no profile yet): self-insert works, but not with admin-controlled values.
SELECT pg_temp.as_user('d0b00000-0000-0000-0000-0000000000d4');
SELECT pg_temp.expect_error($q$INSERT INTO public.driver_profiles (user_id, org_id, full_name, bank_captured) VALUES (auth.uid(), 'd0b00000-0000-0000-0000-000000000a01', 'A4', true)$q$, 'DRIVER_FINANCIAL_FIELDS_ADMIN_ONLY');
SELECT pg_temp.expect_error($q$INSERT INTO public.driver_profiles (user_id, org_id, full_name, pay_rate, pay_basis) VALUES (auth.uid(), 'd0b00000-0000-0000-0000-000000000a01', 'A4', 500, 'per_job')$q$, 'LEGACY_PAY_FIELDS_RELOCATED|legacy_pay_fields_relocated');
INSERT INTO public.driver_profiles (user_id, org_id, full_name) VALUES (auth.uid(), 'd0b00000-0000-0000-0000-000000000a01', 'Driver A4');

-- Customer (client role) and suspended admin: refused.
SELECT pg_temp.as_user('d0b00000-0000-0000-0000-0000000000c1');
SELECT pg_temp.expect_error($q$SELECT * FROM public.driver_pay_list_legacy_terms(NULL)$q$, 'DRIVER_PAY_ADMIN_ONLY');
DO $$ BEGIN ASSERT (SELECT count(*) FROM public.driver_profiles) = 0, 'customer sees no driver profiles'; END $$;
SELECT pg_temp.as_user('d0b00000-0000-0000-0000-0000000000a9');
SELECT pg_temp.expect_error($q$SELECT * FROM public.driver_pay_list_legacy_terms(NULL)$q$, 'ACTOR_NOT_ACTIVE');
SELECT pg_temp.expect_error($q$SELECT * FROM public.driver_pay_set_legacy_terms('d0b00000-0000-0000-0000-00000000dd01', 1, 'per_job', NULL, 'x')$q$, 'ACTOR_NOT_ACTIVE');

-- Admin A: narrow interface works in-org, validates, and refuses cross-org.
SELECT pg_temp.as_user('d0b00000-0000-0000-0000-0000000000a1');
SELECT * FROM public.driver_pay_set_legacy_terms('d0b00000-0000-0000-0000-00000000dd01', 1.25, 'per_mile', ' 14 days ', 'agreed by phone 17 Dec');
DO $$ BEGIN
  ASSERT (SELECT pay_rate = 1.25 AND pay_basis = 'per_mile' AND payout_terms = '14 days' AND verification_status = 'admin_entered_unverified'
            FROM public.driver_pay_list_legacy_terms(ARRAY['d0b00000-0000-0000-0000-00000000dd01'::uuid])), 'admin set + read, still unverified';
END $$;
SELECT pg_temp.expect_error($q$SELECT * FROM public.driver_pay_set_legacy_terms('d0b00000-0000-0000-0000-00000000ee01', 2, 'per_job', NULL, 'cross org')$q$, 'DRIVER_NOT_FOUND');
SELECT pg_temp.expect_error($q$SELECT * FROM public.driver_pay_set_legacy_terms('d0b00000-0000-0000-0000-00000000dd01', 2, 'per_hour', NULL, 'bad basis')$q$, 'INVALID_PAY_BASIS');
SELECT pg_temp.expect_error($q$SELECT * FROM public.driver_pay_set_legacy_terms('d0b00000-0000-0000-0000-00000000dd01', 2, NULL, NULL, 'ambiguous')$q$, 'RATE_AND_BASIS_TOGETHER');
SELECT pg_temp.expect_error($q$SELECT * FROM public.driver_pay_set_legacy_terms('d0b00000-0000-0000-0000-00000000dd01', -1, 'per_job', NULL, 'negative')$q$, 'INVALID_PAY_RATE');
SELECT pg_temp.expect_error($q$SELECT * FROM public.driver_pay_set_legacy_terms('d0b00000-0000-0000-0000-00000000dd01', 2, 'per_job', NULL, '   ')$q$, 'REASON_REQUIRED');
SELECT pg_temp.expect_error($q$SELECT * FROM public.driver_pay_list_audit_events()$q$, 'PERMISSION_DENIED|SUPER_ADMIN_ONLY');
UPDATE public.driver_profiles SET bank_captured = true, employment_type = 'self_employed' WHERE id = 'd0b00000-0000-0000-0000-00000000dd01';
DO $$ BEGIN ASSERT (SELECT bank_captured FROM public.driver_profiles WHERE id = 'd0b00000-0000-0000-0000-00000000dd01'), 'admin can still manage bank_captured'; END $$;

-- Admin B: cannot see org A terms.
SELECT pg_temp.as_user('d0b00000-0000-0000-0000-0000000000b1');
DO $$ BEGIN ASSERT (SELECT count(*) FROM public.driver_pay_list_legacy_terms(NULL) WHERE org_id = 'd0b00000-0000-0000-0000-000000000a01') = 0, 'cross-org terms hidden'; END $$;

-- Super admin: inherits admin rights across orgs, plus exclusive audit read.
SELECT pg_temp.as_user('d0b00000-0000-0000-0000-0000000000f1');
SELECT * FROM public.driver_pay_set_legacy_terms('d0b00000-0000-0000-0000-00000000ee01', 150, 'per_job', NULL, 'super admin entry');
DO $$ BEGIN
  ASSERT (SELECT count(*) FROM public.driver_pay_list_legacy_terms(NULL) WHERE driver_profile_id IN ('d0b00000-0000-0000-0000-00000000dd01', 'd0b00000-0000-0000-0000-00000000ee01')) = 2, 'super admin cross-org read';
  ASSERT (SELECT count(*) FROM public.driver_pay_list_audit_events('legacy_pay_terms', 'd0b00000-0000-0000-0000-00000000dd01')) = 1, 'audit recorded admin change';
END $$;

-- Explicit deny override beats the admin template.
RESET ROLE;
INSERT INTO public.user_permission_overrides (user_id, permission_key, grant_type, reason)
VALUES ('d0b00000-0000-0000-0000-0000000000a1', 'driver_pay.legacy_terms.view', 'deny', '00B test');
SET LOCAL ROLE authenticated;
SELECT pg_temp.as_user('d0b00000-0000-0000-0000-0000000000a1');
SELECT pg_temp.expect_error($q$SELECT * FROM public.driver_pay_list_legacy_terms(NULL)$q$, 'PERMISSION_DENIED');
-- ...and an allow override cannot open the super-admin audit to an admin.
RESET ROLE;
INSERT INTO public.user_permission_overrides (user_id, permission_key, grant_type, reason)
VALUES ('d0b00000-0000-0000-0000-0000000000a1', 'driver_pay.audit.view', 'allow', '00B test');
SET LOCAL ROLE authenticated;
SELECT pg_temp.as_user('d0b00000-0000-0000-0000-0000000000a1');
SELECT pg_temp.expect_error($q$SELECT * FROM public.driver_pay_list_audit_events()$q$, 'SUPER_ADMIN_ONLY');

-- anon: no table or RPC access.
SET LOCAL ROLE anon;
SELECT pg_temp.as_user('');
SELECT pg_temp.expect_error($q$SELECT pay_rate FROM public.driver_profiles$q$, 'permission denied');
SELECT pg_temp.expect_error($q$SELECT * FROM public.driver_pay_list_legacy_terms(NULL)$q$, 'permission denied');
SELECT pg_temp.expect_error($q$SELECT * FROM public.expenses$q$, 'permission denied');

-- Audit is append-only even for the table owner.
RESET ROLE;
SELECT pg_temp.expect_error($q$UPDATE driver_pay.audit_events SET reason = 'tamper'$q$, 'DRIVER_PAY_AUDIT_APPEND_ONLY');
SELECT pg_temp.expect_error($q$DELETE FROM driver_pay.audit_events$q$, 'DRIVER_PAY_AUDIT_APPEND_ONLY');
SELECT pg_temp.expect_error($q$TRUNCATE driver_pay.audit_events$q$, 'DRIVER_PAY_AUDIT_APPEND_ONLY');

-- ============================================================== F-01
SET LOCAL ROLE authenticated;
SELECT pg_temp.as_user('d0b00000-0000-0000-0000-0000000000d1');
-- Claimant / incurred-by spoofing refused.
SELECT pg_temp.expect_error($q$INSERT INTO public.expenses (job_id, org_id, date, amount, category, upload_status, claimant_driver_profile_id)
  VALUES ('d0b00000-0000-0000-0000-000000000ca1', 'd0b00000-0000-0000-0000-000000000a01', current_date, 9, 'Fuel', 'uploaded', 'd0b00000-0000-0000-0000-00000000dd02')$q$, 'EXPENSE_CLAIMANT_SPOOF');
SELECT pg_temp.expect_error($q$INSERT INTO public.expenses (job_id, org_id, date, amount, category, upload_status, incurred_by_driver_profile_id)
  VALUES ('d0b00000-0000-0000-0000-000000000ca1', 'd0b00000-0000-0000-0000-000000000a01', current_date, 9, 'Fuel', 'uploaded', 'd0b00000-0000-0000-0000-00000000dd02')$q$, 'EXPENSE_CLAIMANT_SPOOF');
SELECT pg_temp.expect_error($q$INSERT INTO public.expenses (job_id, org_id, date, amount, category, upload_status, funded_by)
  VALUES ('d0b00000-0000-0000-0000-000000000ca1', 'd0b00000-0000-0000-0000-000000000a01', current_date, 9, 'Fuel', 'uploaded', 'company_card')$q$, 'EXPENSE_FUNDING_ADMIN_ONLY');
-- Submitter / run spoofing is overwritten by the server.
INSERT INTO public.expenses (id, job_id, org_id, date, amount, category, upload_status, submitted_by_user_id, run_id, ownership_source)
VALUES ('d0b00000-0000-0000-0000-0000000e0002', 'd0b00000-0000-0000-0000-000000000ca1', 'd0b00000-0000-0000-0000-000000000a01',
        current_date, 20.00, 'Parking', 'uploaded', 'd0b00000-0000-0000-0000-0000000000a1', gen_random_uuid(), 'admin_on_behalf');
RESET ROLE;
DO $$ BEGIN
  ASSERT (SELECT submitted_by_user_id = 'd0b00000-0000-0000-0000-0000000000d1'
            AND claimant_driver_profile_id = 'd0b00000-0000-0000-0000-00000000dd01'
            AND incurred_by_driver_profile_id = 'd0b00000-0000-0000-0000-00000000dd01'
            AND ownership_source = 'driver_self'
            AND run_id = (SELECT current_run_id FROM public.jobs WHERE id = 'd0b00000-0000-0000-0000-000000000ca1')
            AND funded_by = 'unknown'
            FROM public.expenses WHERE id = 'd0b00000-0000-0000-0000-0000000e0002'), 'server-stamped ownership';
  ASSERT (SELECT count(*) FROM driver_pay.expense_ownership_events WHERE expense_id = 'd0b00000-0000-0000-0000-0000000e0002' AND action = 'created') = 1, 'creation audited';
END $$;
SET LOCAL ROLE authenticated;

-- Unassigned driver A2 cannot submit on job A1; suspended driver A3 cannot submit on own job.
SELECT pg_temp.as_user('d0b00000-0000-0000-0000-0000000000d2');
SELECT pg_temp.expect_error($q$INSERT INTO public.expenses (job_id, org_id, date, amount, category, upload_status)
  VALUES ('d0b00000-0000-0000-0000-000000000ca1', 'd0b00000-0000-0000-0000-000000000a01', current_date, 9, 'Fuel', 'uploaded')$q$, 'row-level security');
SELECT pg_temp.as_user('d0b00000-0000-0000-0000-0000000000d3');
SELECT pg_temp.expect_error($q$INSERT INTO public.expenses (job_id, org_id, date, amount, category, upload_status)
  VALUES ('d0b00000-0000-0000-0000-000000000ca3', 'd0b00000-0000-0000-0000-000000000a01', current_date, 9, 'Fuel', 'uploaded')$q$, 'EXPENSE_SUBMITTER_NOT_ACTIVE_DRIVER|row-level security');

-- Reassign job A1 from A1 to A2 (admin action).
RESET ROLE;
UPDATE public.jobs SET driver_id = 'd0b00000-0000-0000-0000-00000000dd02' WHERE id = 'd0b00000-0000-0000-0000-000000000ca1';
SET LOCAL ROLE authenticated;
-- New driver A2: cannot see or touch A1's expense; CAN still read the legacy row (unchanged rule) but not edit it.
SELECT pg_temp.as_user('d0b00000-0000-0000-0000-0000000000d2');
DO $$ BEGIN
  ASSERT (SELECT count(*) FROM public.expenses WHERE id = 'd0b00000-0000-0000-0000-0000000e0002') = 0, 'reassigned driver cannot read previous driver expense';
  ASSERT (SELECT count(*) FROM public.expenses WHERE id = 'd0b00000-0000-0000-0000-0000000e0001') = 1, 'legacy row keeps existing read rule';
END $$;
UPDATE public.expenses SET amount = 999 WHERE id IN ('d0b00000-0000-0000-0000-0000000e0001', 'd0b00000-0000-0000-0000-0000000e0002');
DELETE FROM public.expenses WHERE id IN ('d0b00000-0000-0000-0000-0000000e0001', 'd0b00000-0000-0000-0000-0000000e0002');
SELECT pg_temp.expect_error($q$INSERT INTO public.expense_receipts (expense_id, url, backend) VALUES ('d0b00000-0000-0000-0000-0000000e0002', 'x', 'supabase')$q$, 'row-level security');
-- Original driver A1 keeps ownership after reassignment.
SELECT pg_temp.as_user('d0b00000-0000-0000-0000-0000000000d1');
DO $$ BEGIN
  ASSERT (SELECT count(*) FROM public.expenses WHERE id = 'd0b00000-0000-0000-0000-0000000e0002') = 1, 'original claimant still sees own expense';
  ASSERT (SELECT count(*) FROM public.expenses WHERE id = 'd0b00000-0000-0000-0000-0000000e0001') = 0, 'legacy row follows current assignment only (not inferred owner)';
END $$;
UPDATE public.expenses SET notes = 'receipt was faded', funded_by = 'driver_personal' WHERE id = 'd0b00000-0000-0000-0000-0000000e0002';
INSERT INTO public.expense_receipts (expense_id, url, backend) VALUES ('d0b00000-0000-0000-0000-0000000e0002', 'synthetic://r1', 'supabase');
SELECT pg_temp.expect_error($q$UPDATE public.expenses SET claimant_driver_profile_id = 'd0b00000-0000-0000-0000-00000000dd02' WHERE id = 'd0b00000-0000-0000-0000-0000000e0002'$q$, 'EXPENSE_OWNERSHIP_ADMIN_ONLY');
SELECT pg_temp.expect_error($q$UPDATE public.expenses SET submitted_by_user_id = 'd0b00000-0000-0000-0000-0000000000a1' WHERE id = 'd0b00000-0000-0000-0000-0000000e0002'$q$, 'EXPENSE_PROVENANCE_IMMUTABLE');
SELECT pg_temp.expect_error($q$UPDATE public.expenses SET funded_by = 'company_card' WHERE id = 'd0b00000-0000-0000-0000-0000000e0002'$q$, 'EXPENSE_FUNDING_ADMIN_ONLY');
RESET ROLE;
DO $$ BEGIN
  ASSERT (SELECT amount = 20.00 FROM public.expenses WHERE id = 'd0b00000-0000-0000-0000-0000000e0002'), 'reassigned driver edit had no effect';
  ASSERT (SELECT amount = 12.50 FROM public.expenses WHERE id = 'd0b00000-0000-0000-0000-0000000e0001'), 'legacy row not editable by driver';
  ASSERT (SELECT ownership_source = 'legacy_unattributed' AND claimant_driver_profile_id IS NULL FROM public.expenses WHERE id = 'd0b00000-0000-0000-0000-0000000e0001'),
         'legacy row not backfilled from assignment';
END $$;
SET LOCAL ROLE authenticated;

-- Admin A: on-behalf submission, company cost, attribution, cross-org refusals.
SELECT pg_temp.as_user('d0b00000-0000-0000-0000-0000000000a1');
INSERT INTO public.expenses (id, job_id, org_id, date, amount, category, upload_status, claimant_driver_profile_id, funded_by)
VALUES ('d0b00000-0000-0000-0000-0000000e0003', 'd0b00000-0000-0000-0000-000000000ca1', 'd0b00000-0000-0000-0000-000000000a01',
        current_date, 7.00, 'Tolls', 'uploaded', 'd0b00000-0000-0000-0000-00000000dd02', 'driver_personal');
INSERT INTO public.expenses (id, job_id, org_id, date, amount, category, upload_status, funded_by)
VALUES ('d0b00000-0000-0000-0000-0000000e0004', 'd0b00000-0000-0000-0000-000000000ca1', 'd0b00000-0000-0000-0000-000000000a01',
        current_date, 60.00, 'Fuel', 'uploaded', 'company_card');
SELECT pg_temp.expect_error($q$INSERT INTO public.expenses (job_id, org_id, date, amount, category, upload_status, funded_by)
  VALUES ('d0b00000-0000-0000-0000-000000000ca1', 'd0b00000-0000-0000-0000-000000000a01', current_date, 5, 'Fuel', 'uploaded', 'driver_personal')$q$, 'EXPENSE_CLAIMANT_REQUIRED');
SELECT pg_temp.expect_error($q$INSERT INTO public.expenses (job_id, org_id, date, amount, category, upload_status)
  VALUES ('d0b00000-0000-0000-0000-000000000cb1', 'd0b00000-0000-0000-0000-000000000a01', current_date, 5, 'Fuel', 'uploaded')$q$, 'EXPENSE_ORG_MISMATCH');
SELECT pg_temp.expect_error($q$INSERT INTO public.expenses (job_id, org_id, date, amount, category, upload_status, claimant_driver_profile_id)
  VALUES ('d0b00000-0000-0000-0000-000000000ca1', 'd0b00000-0000-0000-0000-000000000a01', current_date, 5, 'Fuel', 'uploaded', 'd0b00000-0000-0000-0000-00000000ee01')$q$, 'EXPENSE_CLAIMANT_INVALID');
UPDATE public.expenses SET claimant_driver_profile_id = 'd0b00000-0000-0000-0000-00000000dd01' WHERE id = 'd0b00000-0000-0000-0000-0000000e0001';
SELECT pg_temp.expect_error($q$UPDATE public.expenses SET ownership_source = 'driver_self' WHERE id = 'd0b00000-0000-0000-0000-0000000e0004'$q$, 'EXPENSE_OWNERSHIP_SOURCE_SERVER_SET');
RESET ROLE;
DO $$ BEGIN
  ASSERT (SELECT ownership_source = 'admin_on_behalf' AND submitted_by_user_id = 'd0b00000-0000-0000-0000-0000000000a1'
            AND claimant_driver_profile_id = 'd0b00000-0000-0000-0000-00000000dd02'
            FROM public.expenses WHERE id = 'd0b00000-0000-0000-0000-0000000e0003'), 'on-behalf attribution recorded';
  ASSERT (SELECT ownership_source = 'admin_company_cost' AND claimant_driver_profile_id IS NULL
            FROM public.expenses WHERE id = 'd0b00000-0000-0000-0000-0000000e0004'), 'company-funded cost has no claimant';
  ASSERT (SELECT ownership_source = 'admin_attributed' FROM public.expenses WHERE id = 'd0b00000-0000-0000-0000-0000000e0001'), 'explicit admin attribution';
  ASSERT (SELECT count(*) FROM driver_pay.expense_ownership_events WHERE expense_id = 'd0b00000-0000-0000-0000-0000000e0001' AND action = 'ownership_changed'
            AND actor_user_id = 'd0b00000-0000-0000-0000-0000000000a1' AND previous->>'ownership_source' = 'legacy_unattributed') = 1, 'attribution audited with previous value';
END $$;
SELECT pg_temp.expect_error($q$DELETE FROM driver_pay.expense_ownership_events$q$, 'DRIVER_PAY_AUDIT_APPEND_ONLY');
SET LOCAL ROLE authenticated;

-- Cross-organisation and customer isolation.
SELECT pg_temp.as_user('d0b00000-0000-0000-0000-0000000000b1');
DO $$ BEGIN ASSERT (SELECT count(*) FROM public.expenses WHERE org_id = 'd0b00000-0000-0000-0000-000000000a01') = 0, 'admin B sees no org A expenses'; END $$;
UPDATE public.expenses SET amount = 1 WHERE org_id = 'd0b00000-0000-0000-0000-000000000a01';
SELECT pg_temp.as_user('d0b00000-0000-0000-0000-0000000000e1');
DO $$ BEGIN ASSERT (SELECT count(*) FROM public.expenses WHERE org_id = 'd0b00000-0000-0000-0000-000000000a01') = 0, 'driver B sees no org A expenses'; END $$;
SELECT pg_temp.as_user('d0b00000-0000-0000-0000-0000000000c1');
DO $$ BEGIN ASSERT (SELECT count(*) FROM public.expenses) = 0, 'customer sees no expenses'; END $$;
SELECT pg_temp.as_user('d0b00000-0000-0000-0000-0000000000f1');
DO $$ BEGIN ASSERT (SELECT count(*) FROM public.expenses WHERE org_id = 'd0b00000-0000-0000-0000-000000000a01') = 4, 'super admin sees all'; END $$;
RESET ROLE;
DO $$ BEGIN ASSERT (SELECT bool_and(amount <> 1) FROM public.expenses WHERE org_id = 'd0b00000-0000-0000-0000-000000000a01'), 'cross-org update had no effect'; END $$;

-- ============================================================== N-01 import path
-- Re-run the N-01 migration over synthetic legacy values to prove the
-- copy -> clear -> unverified -> audited import (and idempotency).
ALTER TABLE public.driver_profiles DROP CONSTRAINT driver_profiles_legacy_pay_fields_relocated;
UPDATE public.driver_profiles SET pay_rate = 0.85, pay_basis = 'per_mile', payout_terms = 'monthly'
 WHERE id = 'd0b00000-0000-0000-0000-00000000dd02';
\ir ../migrations/20261218100000_driver_pay_n01_restrict_legacy_pay_terms.sql
DO $$ BEGIN
  ASSERT (SELECT pay_rate IS NULL AND pay_basis IS NULL AND payout_terms IS NULL FROM public.driver_profiles WHERE id = 'd0b00000-0000-0000-0000-00000000dd02'), 'import cleared exposed copy';
  ASSERT (SELECT pay_rate = 0.85 AND pay_basis = 'per_mile' AND payout_terms = 'monthly' AND verification_status = 'unverified_legacy' AND source = 'legacy_driver_profiles_import'
            FROM driver_pay.legacy_pay_terms WHERE driver_profile_id = 'd0b00000-0000-0000-0000-00000000dd02'), 'import preserved exact value as UNVERIFIED';
  ASSERT (SELECT verification_status = 'admin_entered_unverified' FROM driver_pay.legacy_pay_terms WHERE driver_profile_id = 'd0b00000-0000-0000-0000-00000000dd01'), 're-run did not overwrite admin-entered terms';
  ASSERT (SELECT count(*) FROM driver_pay.audit_events WHERE entity_id = 'd0b00000-0000-0000-0000-00000000dd02' AND action = 'legacy_import') = 1, 'import audited once';
  ASSERT (SELECT count(*) FROM pg_constraint WHERE conname = 'driver_profiles_legacy_pay_fields_relocated') = 1, 'constraint restored';
END $$;

\echo PASS: DRIVER PAY 00B N-01 / F-01 SECURITY TESTS
ROLLBACK;
