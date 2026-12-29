-- MOT Compliance V2: gate, decision, resolution, audit, visibility and alert scenarios.
-- Disposable local database only; every fixture is rolled back.
BEGIN;
SET LOCAL client_min_messages = warning;

INSERT INTO public.organisations (id, name) VALUES
 ('a7c00000-0000-0000-0000-000000000001', 'MOT Test Org'),
 ('a7c00000-0000-0000-0000-000000000002', 'MOT Other Org');
INSERT INTO auth.users (id, email) VALUES
 ('b7c00000-0000-0000-0000-000000000001', 'admin@mot.test'),
 ('b7c00000-0000-0000-0000-000000000002', 'driver@mot.test'),
 ('b7c00000-0000-0000-0000-000000000003', 'super@mot.test'),
 ('b7c00000-0000-0000-0000-000000000004', 'otheradmin@mot.test'),
 ('b7c00000-0000-0000-0000-000000000005', 'driver2@mot.test');
INSERT INTO public.user_profiles (auth_user_id, email, org_id, role, account_status) VALUES
 ('b7c00000-0000-0000-0000-000000000001', 'admin@mot.test', 'a7c00000-0000-0000-0000-000000000001', 'admin', 'active'),
 ('b7c00000-0000-0000-0000-000000000002', 'driver@mot.test', 'a7c00000-0000-0000-0000-000000000001', 'driver', 'active'),
 ('b7c00000-0000-0000-0000-000000000003', 'super@mot.test', NULL, 'super_admin', 'active'),
 ('b7c00000-0000-0000-0000-000000000004', 'otheradmin@mot.test', 'a7c00000-0000-0000-0000-000000000002', 'admin', 'active'),
 ('b7c00000-0000-0000-0000-000000000005', 'driver2@mot.test', 'a7c00000-0000-0000-0000-000000000001', 'driver', 'active')
ON CONFLICT (auth_user_id) DO UPDATE SET org_id = EXCLUDED.org_id, role = EXCLUDED.role, account_status = EXCLUDED.account_status;
INSERT INTO public.driver_profiles (id, org_id, user_id, full_name, is_active) VALUES
 ('d7c00000-0000-0000-0000-000000000001', 'a7c00000-0000-0000-0000-000000000001', 'b7c00000-0000-0000-0000-000000000002', 'MOT driver', true),
 ('d7c00000-0000-0000-0000-000000000002', 'a7c00000-0000-0000-0000-000000000001', 'b7c00000-0000-0000-0000-000000000005', 'Other driver', true);

INSERT INTO public.app_settings (key, value) VALUES ('MOT_COMPLIANCE_V2_MODE', '"enforce"'::jsonb)
ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value;

CREATE FUNCTION pg_temp.job(p_reg text, p_status text DEFAULT 'ready_for_pickup', p_delivery date DEFAULT NULL) RETURNS uuid
LANGUAGE sql AS $$
 INSERT INTO public.jobs (org_id, external_job_number, job_source, vehicle_reg, vehicle_make, vehicle_model, vehicle_colour,
  pickup_contact_name, pickup_contact_phone, pickup_address_line1, pickup_city, pickup_postcode,
  delivery_contact_name, delivery_contact_phone, delivery_address_line1, delivery_city, delivery_postcode, status, earliest_delivery_date)
 VALUES ('a7c00000-0000-0000-0000-000000000001', 'MOT-' || p_reg || '-' || substr(gen_random_uuid()::text,1,6), 'direct', p_reg, 'Ford', 'Puma', 'Blue',
  'Collection', '01130000000', '1 Road', 'Leeds', 'LS1 1AA', 'Delivery', '01130000000', '2 Road', 'York', 'YO1 1AA', p_status, p_delivery)
 RETURNING id;
$$;
-- Simulates the vehicle-lookup Edge Function (service role) appending evidence.
CREATE FUNCTION pg_temp.evidence(p_reg text, p_status text, p_decision text, p_cover date, p_age interval DEFAULT interval '1 hour',
  p_reasons text[] DEFAULT '{}', p_org uuid DEFAULT 'a7c00000-0000-0000-0000-000000000001') RETURNS uuid LANGUAGE sql AS $$
 INSERT INTO public.vehicle_mot_evidence (org_id, registration, verified_at, source, dvsa_status, mot_status, movement_decision,
   exemption_type, cover_until, first_mot_due_date, first_registration_date, reliance_until, reason_codes, rule_version)
 VALUES (p_org, p_reg, now() - p_age, 'DVSA', 'available', p_status, p_decision,
   CASE WHEN p_status = 'exempt' THEN 'new_vehicle_first_test' END, p_cover,
   CASE WHEN p_status = 'exempt' THEN p_cover + 1 END, CASE WHEN p_status = 'exempt' THEN date '2026-12-01' END,
   now() - p_age + interval '24 hours', p_reasons, 'mot-v2.test')
 RETURNING id;
$$;
CREATE FUNCTION pg_temp.expect_error(p_sql text, p_message text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  BEGIN
    EXECUTE p_sql;
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM LIKE '%' || p_message || '%' THEN RETURN; END IF;
    RAISE EXCEPTION 'Expected % but got: % (for %)', p_message, SQLERRM, p_sql;
  END;
  RAISE EXCEPTION 'Expected % but statement succeeded: %', p_message, p_sql;
END $$;
CREATE FUNCTION pg_temp.check(p_ok boolean, p_label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF p_ok IS NOT TRUE THEN RAISE EXCEPTION 'FAILED: %', p_label; END IF; END $$;
CREATE FUNCTION pg_temp.as_user(p_uid text) RETURNS void LANGUAGE sql AS $$
 SELECT set_config('request.jwt.claim.sub', p_uid, true), set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
$$;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA pg_temp TO authenticated;

CREATE TEMP TABLE ids (k text PRIMARY KEY, v uuid);
GRANT ALL ON ids TO authenticated;
INSERT INTO ids VALUES
 ('none',    pg_temp.job('NOEV1')),
 ('exempt',  pg_temp.job('NEW76A')),
 ('expired', pg_temp.job('OLD10X')),
 ('stale',   pg_temp.job('STALE1')),
 ('almost',  pg_temp.job('ALMOST1')),
 ('review',  pg_temp.job('REV1')),
 ('review2', pg_temp.job('REV2')),
 ('late',    pg_temp.job('LATE1', 'ready_for_pickup', current_date + 40)),
 ('ending',  pg_temp.job('END5')),
 ('draft',   pg_temp.job('NOEV2', 'draft'));
SELECT pg_temp.evidence('NEW76A', 'exempt', 'allowed', current_date + 1000);
SELECT pg_temp.evidence('OLD10X', 'expired', 'blocked', NULL, interval '1 hour', ARRAY['MOT_EXPIRED']);
SELECT pg_temp.evidence('STALE1', 'valid', 'allowed', current_date + 200, interval '25 hours');
SELECT pg_temp.evidence('ALMOST1', 'valid', 'allowed', current_date + 200, interval '23 hours 59 minutes');
SELECT pg_temp.evidence('REV1', 'unverified', 'review_required', NULL, interval '1 hour', ARRAY['FIRST_REGISTRATION_UNVERIFIED']);
SELECT pg_temp.evidence('REV2', 'unverified', 'review_required', NULL, interval '1 hour', ARRAY['IMPORT_UNVERIFIED']);
SELECT pg_temp.evidence('LATE1', 'valid', 'allowed', current_date + 20);
SELECT pg_temp.evidence('END5', 'valid', 'allowed', (now() AT TIME ZONE 'Europe/London')::date + 5);

-- ── Decisions ────────────────────────────────────────────────────────
SELECT pg_temp.check(public.job_mot_decision_internal((SELECT v FROM ids WHERE k='none'))->>'movement_decision' = 'review_required', 'no evidence → review');
SELECT pg_temp.check(public.job_mot_decision_internal((SELECT v FROM ids WHERE k='exempt'))->>'movement_decision' = 'allowed', 'verified exemption → allowed');
SELECT pg_temp.check(public.job_mot_decision_internal((SELECT v FROM ids WHERE k='expired'))->>'movement_decision' = 'blocked', 'expired → blocked');
SELECT pg_temp.check(public.job_mot_decision_internal((SELECT v FROM ids WHERE k='stale'))->'reasons' ? 'EVIDENCE_STALE', 'evidence > 24h → stale');
SELECT pg_temp.check(public.job_mot_decision_internal((SELECT v FROM ids WHERE k='almost'))->>'movement_decision' = 'allowed', 'evidence 23h59 → allowed');
SELECT pg_temp.check(public.job_mot_decision_internal((SELECT v FROM ids WHERE k='late'))->'reasons' ? 'PLANNED_MOVEMENT_BEYOND_COVER', 'delivery after cover → flagged');
SELECT pg_temp.check(public.job_mot_decision_internal((SELECT v FROM ids WHERE k='ending'))->>'movement_decision' = 'allowed_with_warning', 'cover ends in 5 days → warning');
-- Cover that already ended blocks even with recent verification (never extends beyond legal validity).
SELECT pg_temp.evidence('ENDED1', 'valid', 'allowed', (now() AT TIME ZONE 'Europe/London')::date - 1, interval '2 hours');
SELECT pg_temp.check(public.mot_decision_for('a7c00000-0000-0000-0000-000000000001', 'ENDED1', NULL, 'standard', NULL)->'reasons' ? 'MOT_EXPIRED', 'ended cover → MOT_EXPIRED');
-- Evidence is per organisation and per registration (spaces/case normalised).
SELECT pg_temp.check(public.mot_decision_for('a7c00000-0000-0000-0000-000000000001', 'new 76a', NULL, 'standard', NULL)->>'movement_decision' = 'allowed', 'registration normalised');
SELECT pg_temp.check(public.mot_decision_for('a7c00000-0000-0000-0000-000000000002', 'NEW76A', NULL, 'standard', NULL)->>'movement_decision' = 'review_required', 'no cross-org evidence');
-- Non-standard MOT use category cannot ride on an automatic exemption.
SELECT pg_temp.check(public.mot_decision_for('a7c00000-0000-0000-0000-000000000001', 'NEW76A', NULL, 'one_year', NULL)->'reasons' ? 'CATEGORY_REQUIRES_REVIEW', 'taxi category → review');
-- New adverse evidence supersedes earlier positive evidence immediately.
SELECT pg_temp.evidence('NEW76A', 'valid', 'blocked', current_date + 300, interval '5 minutes', ARRAY['DANGEROUS_DEFECT']);
SELECT pg_temp.check(public.job_mot_decision_internal((SELECT v FROM ids WHERE k='exempt'))->>'movement_decision' = 'blocked', 'adverse evidence supersedes');
SELECT pg_temp.evidence('NEW76A', 'exempt', 'allowed', current_date + 1000, interval '1 minute');
-- DVLA-only positive evidence never supersedes recent adverse DVSA evidence (DVSA is primary).
SELECT pg_temp.evidence('DVLA1', 'not_valid', 'blocked', NULL, interval '2 hours', ARRAY['MOT_NOT_VALID']);
INSERT INTO public.vehicle_mot_evidence (org_id, registration, verified_at, source, mot_status, movement_decision, cover_until, reliance_until, warning_codes, rule_version)
VALUES ('a7c00000-0000-0000-0000-000000000001', 'DVLA1', now() - interval '1 minute', 'DVLA', 'valid', 'allowed', current_date + 100, now() + interval '23 hours', ARRAY['DVLA_FALLBACK'], 'mot-v2.test');
SELECT pg_temp.check(public.mot_decision_for('a7c00000-0000-0000-0000-000000000001', 'DVLA1', NULL, 'standard', NULL)->>'movement_decision' = 'blocked', 'DVLA cannot supersede adverse DVSA');
-- Without adverse DVSA evidence, the DVLA fallback is allowed with a warning, never a plain allow.
INSERT INTO public.vehicle_mot_evidence (org_id, registration, verified_at, source, mot_status, movement_decision, cover_until, reliance_until, warning_codes, rule_version)
VALUES ('a7c00000-0000-0000-0000-000000000001', 'DVLA2', now() - interval '1 minute', 'DVLA', 'valid', 'allowed_with_warning', current_date + 100, now() + interval '23 hours', ARRAY['DVLA_FALLBACK'], 'mot-v2.test');
SELECT pg_temp.check(public.mot_decision_for('a7c00000-0000-0000-0000-000000000001', 'DVLA2', NULL, 'standard', NULL)->>'movement_decision' = 'allowed_with_warning', 'DVLA fallback warns');

-- ── Evidence integrity ───────────────────────────────────────────────
SELECT pg_temp.expect_error($$UPDATE public.vehicle_mot_evidence SET movement_decision = 'allowed' WHERE registration = 'OLD10X'$$, 'MOT_EVIDENCE_APPEND_ONLY');
SELECT pg_temp.expect_error($$DELETE FROM public.vehicle_mot_evidence WHERE registration = 'OLD10X'$$, 'MOT_EVIDENCE_APPEND_ONLY');
SELECT pg_temp.expect_error($$SELECT pg_temp.evidence('FUT1', 'valid', 'allowed', current_date + 10, interval '-10 minutes')$$, 'vehicle_mot_evidence_time_check');
SELECT pg_temp.expect_error($$INSERT INTO public.vehicle_mot_evidence (org_id, registration, verified_at, source, mot_status, movement_decision, reliance_until, rule_version)
  VALUES ('a7c00000-0000-0000-0000-000000000001', 'LONG1', now(), 'DVSA', 'valid', 'allowed', now() + interval '25 hours', 'x')$$, 'vehicle_mot_evidence_reliance_check');

-- ── Admin: gates ─────────────────────────────────────────────────────
SET LOCAL ROLE authenticated;
SELECT pg_temp.as_user('b7c00000-0000-0000-0000-000000000001');
-- Drafts and unassigned bookings save with unresolved compliance.
UPDATE public.jobs SET job_notes = 'draft edit' WHERE id = (SELECT v FROM ids WHERE k='draft');
UPDATE public.jobs SET driver_id = 'd7c00000-0000-0000-0000-000000000001' WHERE id = (SELECT v FROM ids WHERE k='draft');
-- Dispatch/assignment is gated for every unresolved state.
SELECT pg_temp.expect_error($$UPDATE public.jobs SET driver_id = 'd7c00000-0000-0000-0000-000000000001' WHERE id = (SELECT v FROM ids WHERE k='none')$$, 'MOT_COMPLIANCE_BLOCKED');
SELECT pg_temp.expect_error($$UPDATE public.jobs SET status = 'assigned' WHERE id = (SELECT v FROM ids WHERE k='expired')$$, 'MOT_COMPLIANCE_BLOCKED');
SELECT pg_temp.expect_error($$UPDATE public.jobs SET driver_id = 'd7c00000-0000-0000-0000-000000000001' WHERE id = (SELECT v FROM ids WHERE k='stale')$$, 'MOT_COMPLIANCE_BLOCKED');
SELECT pg_temp.expect_error($$UPDATE public.jobs SET driver_id = 'd7c00000-0000-0000-0000-000000000001' WHERE id = (SELECT v FROM ids WHERE k='late')$$, 'MOT_COMPLIANCE_BLOCKED');
-- Bulk assignment cannot slip an unresolved job through with compliant ones.
SELECT pg_temp.expect_error($$UPDATE public.jobs SET driver_id = 'd7c00000-0000-0000-0000-000000000001' WHERE id IN (SELECT v FROM ids WHERE k IN ('exempt','none'))$$, 'MOT_COMPLIANCE_BLOCKED');
SELECT pg_temp.check((SELECT driver_id FROM public.jobs WHERE id = (SELECT v FROM ids WHERE k='exempt')) IS NULL, 'bulk rolled back');
-- Compliant dispatch succeeds (verified exemption, fresh valid MOT, warning only).
UPDATE public.jobs SET driver_id = 'd7c00000-0000-0000-0000-000000000001', status = 'assigned' WHERE id IN (SELECT v FROM ids WHERE k IN ('exempt','almost','ending'));
SELECT pg_temp.check((SELECT count(*) FROM public.jobs WHERE id IN (SELECT v FROM ids WHERE k IN ('exempt','almost','ending')) AND status = 'assigned') = 3, 'compliant dispatch');
-- Changing circumstances on a dispatched job is re-evaluated.
SELECT pg_temp.expect_error($$UPDATE public.jobs SET vehicle_reg = 'NOEV9' WHERE id = (SELECT v FROM ids WHERE k='exempt')$$, 'MOT_COMPLIANCE_BLOCKED');
SELECT pg_temp.expect_error($$UPDATE public.jobs SET earliest_delivery_date = current_date + 2000 WHERE id = (SELECT v FROM ids WHERE k='exempt')$$, 'MOT_COMPLIANCE_BLOCKED');
-- Declaring a riskier MOT category is always recorded: it raises an alert and gates the next movement.
UPDATE public.jobs SET mot_use_category = 'one_year' WHERE id = (SELECT v FROM ids WHERE k='exempt');
SELECT pg_temp.check((SELECT mot_use_category FROM public.jobs WHERE id = (SELECT v FROM ids WHERE k='exempt')) = 'one_year', 'category change recorded');
SELECT pg_temp.check(public.get_job_mot_compliance((SELECT v FROM ids WHERE k='exempt'))->'reasons' ? 'CATEGORY_REQUIRES_REVIEW', 'category change re-evaluated');
SELECT pg_temp.expect_error($$UPDATE public.jobs SET status = 'in_transit' WHERE id = (SELECT v FROM ids WHERE k='exempt')$$, 'MOT_COMPLIANCE_BLOCKED');
UPDATE public.jobs SET mot_use_category = 'standard' WHERE id = (SELECT v FROM ids WHERE k='exempt');
UPDATE public.jobs SET vehicle_reg = 'new 76a' WHERE id = (SELECT v FROM ids WHERE k='exempt'); -- same vehicle, reformatted
-- Admin can see the full evidence.
SELECT pg_temp.check(public.get_job_mot_compliance((SELECT v FROM ids WHERE k='exempt')) ? 'first_mot_due_date', 'admin sees first MOT due date');
SELECT pg_temp.check((SELECT count(*) FROM public.vehicle_mot_evidence WHERE registration = 'NEW76A') >= 1, 'admin reads org evidence');
-- Clients cannot write evidence, resolutions or alerts directly.
SELECT pg_temp.expect_error($$INSERT INTO public.vehicle_mot_evidence (org_id, registration, verified_at, source, mot_status, movement_decision, rule_version)
  VALUES ('a7c00000-0000-0000-0000-000000000001', 'FAKE1', now(), 'DVSA', 'exempt', 'allowed', 'x')$$, 'permission denied');
SELECT pg_temp.expect_error($$INSERT INTO public.mot_compliance_resolutions (org_id, job_id, registration, resolved_reason_codes, previous_decision, evidence_type, evidence_reference, reason, cover_until, acted_by, acted_role, rule_version)
  VALUES ('a7c00000-0000-0000-0000-000000000001', (SELECT v FROM ids WHERE k='expired'), 'OLD10X', ARRAY['MOT_EXPIRED'], 'blocked', 'other_official_document', 'ref', 'forged override text', current_date + 30, auth.uid(), 'admin', 'x')$$, 'permission denied');
SELECT pg_temp.expect_error($$INSERT INTO public.mot_compliance_alerts (org_id, job_id, registration, kind, severity, dedupe_key) VALUES ('a7c00000-0000-0000-0000-000000000001', (SELECT v FROM ids WHERE k='none'), 'X', 'decision', 'low', 'k')$$, 'permission denied');

-- ── Admin: resolution rules ──────────────────────────────────────────
-- Expired MOT and stale evidence cannot be overridden.
SELECT pg_temp.expect_error($$SELECT public.resolve_job_mot_review((SELECT v FROM ids WHERE k='expired'), 'dvsa_mot_certificate', 'cert 123', 'driver says it is fine really', current_date + 30)$$, 'MOT_NOT_RESOLVABLE');
SELECT pg_temp.expect_error($$SELECT public.resolve_job_mot_review((SELECT v FROM ids WHERE k='stale'), 'dvsa_mot_certificate', 'cert 123', 'old check is good enough', current_date + 30)$$, 'MOT_NOT_RESOLVABLE');
SELECT pg_temp.expect_error($$SELECT public.resolve_job_mot_review((SELECT v FROM ids WHERE k='review'), 'v5c_registration_document', 'V5C 1234', 'too short', current_date + 30)$$, 'mot_compliance_resolutions_reason_check');
SELECT pg_temp.expect_error($$SELECT public.resolve_job_mot_review((SELECT v FROM ids WHERE k='review'), 'v5c_registration_document', 'V5C 1234', 'V5C shows first registration 01/12/2026', current_date - 1)$$, 'MOT_RESOLUTION_COVER_INVALID');
-- Valid resolution with supporting evidence.
SELECT pg_temp.check(public.resolve_job_mot_review((SELECT v FROM ids WHERE k='review'), 'v5c_registration_document', 'V5C doc 1234', 'V5C shows first registration 01/12/2026', current_date + 900)->>'movement_decision' = 'allowed', 'admin resolution allows');
SELECT pg_temp.check((SELECT acted_role = 'admin' AND acted_by = 'b7c00000-0000-0000-0000-000000000001' AND created_at = now() AND resolved_reason_codes = ARRAY['FIRST_REGISTRATION_UNVERIFIED']
  FROM public.mot_compliance_resolutions WHERE job_id = (SELECT v FROM ids WHERE k='review')), 'resolution audited with server time');
UPDATE public.jobs SET driver_id = 'd7c00000-0000-0000-0000-000000000001' WHERE id = (SELECT v FROM ids WHERE k='review');
-- Resolution records are tamper-resistant.
SELECT pg_temp.expect_error($$UPDATE public.mot_compliance_resolutions SET cover_until = current_date + 5000 WHERE job_id = (SELECT v FROM ids WHERE k='review')$$, 'permission denied');
RESET ROLE;
SELECT pg_temp.expect_error($$UPDATE public.mot_compliance_resolutions SET cover_until = current_date + 5000 WHERE job_id = (SELECT v FROM ids WHERE k='review')$$, 'MOT_EVIDENCE_APPEND_ONLY');
-- New adverse evidence defeats an earlier manual resolution.
SELECT pg_temp.evidence('REV1', 'expired', 'blocked', NULL, interval '1 minute', ARRAY['MOT_EXPIRED']);
SELECT pg_temp.check(public.job_mot_decision_internal((SELECT v FROM ids WHERE k='review'))->>'movement_decision' = 'blocked', 'adverse evidence beats resolution');

-- ── Super admin inherits; other-org admin and drivers cannot resolve ──
SET LOCAL ROLE authenticated;
SELECT pg_temp.as_user('b7c00000-0000-0000-0000-000000000004');
SELECT pg_temp.expect_error($$SELECT public.resolve_job_mot_review((SELECT v FROM ids WHERE k='review2'), 'import_documentation', 'NOVA 99', 'Import docs show first use 2026', current_date + 300)$$, 'MOT_RESOLUTION_ADMIN_ONLY');
SELECT pg_temp.check((SELECT count(*) FROM public.vehicle_mot_evidence) = 0, 'other org sees no evidence');
SELECT pg_temp.expect_error($$SELECT public.get_job_mot_compliance((SELECT v FROM ids WHERE k='exempt'))$$, 'JOB_ACCESS_DENIED');
SELECT pg_temp.as_user('b7c00000-0000-0000-0000-000000000002');
SELECT pg_temp.expect_error($$SELECT public.resolve_job_mot_review((SELECT v FROM ids WHERE k='review2'), 'import_documentation', 'NOVA 99', 'Import docs show first use 2026', current_date + 300)$$, 'MOT_RESOLUTION_ADMIN_ONLY');
SELECT pg_temp.check((SELECT count(*) FROM public.vehicle_mot_evidence) = 0, 'driver cannot read evidence');
SELECT pg_temp.check((SELECT count(*) FROM public.mot_compliance_resolutions) = 0, 'driver cannot read audit');
-- Driver sees only the operational status for an assigned job, not evidence dates.
SELECT pg_temp.check(public.get_job_mot_compliance((SELECT v FROM ids WHERE k='exempt'))->>'movement_decision' = 'allowed', 'driver operational status');
SELECT pg_temp.check(NOT (public.get_job_mot_compliance((SELECT v FROM ids WHERE k='exempt')) ?| ARRAY['first_mot_due_date','first_registration_date','evidence_id','reasons','cover_until']), 'driver view redacted');
-- Driver cannot change the admin-owned category.
SELECT pg_temp.expect_error($$UPDATE public.jobs SET mot_use_category = 'one_year' WHERE id = (SELECT v FROM ids WHERE k='exempt')$$, 'DRIVER_JOB_WRITE_DENIED');
SELECT pg_temp.as_user('b7c00000-0000-0000-0000-000000000005');
SELECT pg_temp.expect_error($$SELECT public.get_job_mot_compliance((SELECT v FROM ids WHERE k='exempt'))$$, 'JOB_ACCESS_DENIED');
SELECT pg_temp.as_user('b7c00000-0000-0000-0000-000000000003');
SELECT pg_temp.check(public.resolve_job_mot_review((SELECT v FROM ids WHERE k='review2'), 'import_documentation', 'NOVA 99', 'Import docs show first use 2026', current_date + 300)->>'movement_decision' = 'allowed', 'super admin inherits admin resolution');
SELECT pg_temp.check((SELECT acted_role FROM public.mot_compliance_resolutions WHERE job_id = (SELECT v FROM ids WHERE k='review2')) = 'super_admin', 'super admin role recorded');
-- Revocation: reasoned, once, and the review returns.
SELECT pg_temp.expect_error($$SELECT public.revoke_job_mot_resolution((SELECT id FROM public.mot_compliance_resolutions WHERE job_id = (SELECT v FROM ids WHERE k='review2')), 'oops')$$, 'MOT_REVOKE_REASON_REQUIRED');
SELECT public.revoke_job_mot_resolution((SELECT id FROM public.mot_compliance_resolutions WHERE job_id = (SELECT v FROM ids WHERE k='review2')), 'Import documents were for another vehicle');
SELECT pg_temp.check(public.get_job_mot_compliance((SELECT v FROM ids WHERE k='review2'))->>'movement_decision' = 'review_required', 'revoked resolution no longer counts');
SELECT pg_temp.expect_error($$SELECT public.revoke_job_mot_resolution((SELECT id FROM public.mot_compliance_resolutions WHERE job_id = (SELECT v FROM ids WHERE k='review2')), 'Second revocation attempt here')$$, 'MOT_RESOLUTION_ALREADY_REVOKED');
RESET ROLE;

-- ── Movement and collection ──────────────────────────────────────────
-- Evidence goes stale while the job sits assigned: movement is blocked, collection evidence is not.
UPDATE public.jobs SET status = 'pickup_complete' WHERE id = (SELECT v FROM ids WHERE k='almost'); -- trusted path (submit_inspection)
SELECT pg_temp.check(NOT EXISTS (SELECT 1 FROM public.mot_compliance_alerts WHERE job_id = (SELECT v FROM ids WHERE k='almost') AND kind = 'collection_hold'), 'compliant collection raises nothing');
INSERT INTO ids VALUES ('held', pg_temp.job('HOLD1'));
SELECT pg_temp.evidence('HOLD1', 'valid', 'allowed', current_date + 200, interval '1 hour');
UPDATE public.jobs SET driver_id = 'd7c00000-0000-0000-0000-000000000001', status = 'assigned' WHERE id = (SELECT v FROM ids WHERE k='held');
SELECT pg_temp.evidence('HOLD1', 'valid', 'blocked', current_date + 200, interval '1 minute', ARRAY['DANGEROUS_DEFECT']);
UPDATE public.jobs SET status = 'pickup_in_progress' WHERE id = (SELECT v FROM ids WHERE k='held');
UPDATE public.jobs SET status = 'pickup_complete' WHERE id = (SELECT v FROM ids WHERE k='held');
SELECT pg_temp.check(EXISTS (SELECT 1 FROM public.mot_compliance_alerts WHERE job_id = (SELECT v FROM ids WHERE k='held') AND kind = 'collection_hold' AND severity = 'critical'), 'collection hold alert');
SET LOCAL ROLE authenticated;
SELECT pg_temp.as_user('b7c00000-0000-0000-0000-000000000002');
SELECT pg_temp.expect_error($$UPDATE public.jobs SET status = 'in_transit' WHERE id = (SELECT v FROM ids WHERE k='held')$$, 'MOT_COMPLIANCE_BLOCKED');
SELECT pg_temp.as_user('b7c00000-0000-0000-0000-000000000001');
SELECT pg_temp.expect_error($$UPDATE public.jobs SET status = 'in_transit' WHERE id = (SELECT v FROM ids WHERE k='held')$$, 'MOT_COMPLIANCE_BLOCKED');
RESET ROLE;
-- The job is neither completed nor aborted by the hold.
SELECT pg_temp.check((SELECT status FROM public.jobs WHERE id = (SELECT v FROM ids WHERE k='held')) = 'pickup_complete', 'hold does not change status');
-- Arrival at delivery (driver opens the delivery inspection) is recorded and escalated at once, not refused.
UPDATE public.jobs SET status = 'delivery_in_progress' WHERE id = (SELECT v FROM ids WHERE k='held');
SELECT pg_temp.check((SELECT status FROM public.jobs WHERE id = (SELECT v FROM ids WHERE k='held')) = 'delivery_in_progress', 'delivery arrival recorded during hold');
SELECT pg_temp.check(EXISTS (SELECT 1 FROM public.mot_compliance_alerts WHERE job_id = (SELECT v FROM ids WHERE k='held') AND kind = 'delivery_during_hold' AND severity = 'critical' AND resolved_at IS NULL), 'delivery arrival during hold escalated');
UPDATE public.jobs SET status = 'pod_ready' WHERE id = (SELECT v FROM ids WHERE k='held');
SELECT pg_temp.check((SELECT count(*) FROM public.mot_compliance_alerts WHERE job_id = (SELECT v FROM ids WHERE k='held') AND kind = 'delivery_during_hold' AND resolved_at IS NULL) = 1, 'delivery escalation deduplicated');
-- Reaching delivery without a recorded collection is still a movement gate.
INSERT INTO ids VALUES ('skip', pg_temp.job('SKIP1'));
SELECT pg_temp.evidence('SKIP1', 'valid', 'allowed', current_date + 200, interval '1 hour');
UPDATE public.jobs SET driver_id = 'd7c00000-0000-0000-0000-000000000001', status = 'assigned' WHERE id = (SELECT v FROM ids WHERE k='skip');
SELECT pg_temp.evidence('SKIP1', 'expired', 'blocked', current_date - 1, interval '1 minute', ARRAY['MOT_EXPIRED']);
SELECT pg_temp.expect_error($$UPDATE public.jobs SET status = 'delivery_in_progress' WHERE id = (SELECT v FROM ids WHERE k='skip')$$, 'MOT_COMPLIANCE_BLOCKED');

-- ── Alerts: thresholds, dedupe, supersession ─────────────────────────
SELECT public.refresh_mot_compliance_alerts();
SELECT public.refresh_mot_compliance_alerts(); -- duplicate scheduled run
SELECT pg_temp.check((SELECT count(*) FROM public.mot_compliance_alerts WHERE job_id = (SELECT v FROM ids WHERE k='ending') AND kind = 'cover_ending' AND resolved_at IS NULL) = 1, 'one cover alert');
SELECT pg_temp.check((SELECT threshold_days FROM public.mot_compliance_alerts WHERE job_id = (SELECT v FROM ids WHERE k='ending') AND kind = 'cover_ending') = 7, '7-day threshold');
SELECT pg_temp.check((SELECT count(*) FROM public.mot_compliance_alerts WHERE job_id = (SELECT v FROM ids WHERE k='none') AND kind = 'decision') = 1, 'unresolved job alert, deduplicated');
-- Renewed MOT supersedes the expiry alert.
SELECT pg_temp.evidence('END5', 'valid', 'allowed', current_date + 365, interval '1 minute');
SELECT public.refresh_mot_compliance_alerts();
SELECT pg_temp.check((SELECT count(*) FROM public.mot_compliance_alerts WHERE job_id = (SELECT v FROM ids WHERE k='ending') AND kind = 'cover_ending' AND resolved_at IS NULL) = 0, 'renewal supersedes alert');
-- A recurrence after resolution alerts again (dedupe applies to open alerts only).
SELECT pg_temp.evidence('END5', 'valid', 'allowed', (now() AT TIME ZONE 'Europe/London')::date + 5, interval '30 seconds');
SELECT public.refresh_mot_compliance_alerts();
SELECT pg_temp.check((SELECT count(*) FROM public.mot_compliance_alerts WHERE job_id = (SELECT v FROM ids WHERE k='ending') AND kind = 'cover_ending' AND resolved_at IS NULL) = 1, 'recurrence re-alerts');
SELECT pg_temp.check((SELECT count(*) FROM public.mot_compliance_alerts WHERE job_id = (SELECT v FROM ids WHERE k='ending') AND kind = 'cover_ending') = 2, 'resolved alert kept as history');
-- Cancelled bookings leave active alerts.
UPDATE public.jobs SET status = 'cancelled', cancellation_reason = 'Cancelled by Axentra' WHERE id = (SELECT v FROM ids WHERE k='none');
SELECT public.refresh_mot_compliance_alerts();
SELECT pg_temp.check((SELECT resolution FROM public.mot_compliance_alerts WHERE job_id = (SELECT v FROM ids WHERE k='none') AND kind = 'decision') = 'job_closed', 'closed job alerts resolved');

-- ── Shadow mode records but does not block ───────────────────────────
UPDATE public.app_settings SET value = '"shadow"'::jsonb WHERE key = 'MOT_COMPLIANCE_V2_MODE';
INSERT INTO ids VALUES ('shadow', pg_temp.job('SHAD1'));
UPDATE public.jobs SET driver_id = 'd7c00000-0000-0000-0000-000000000001' WHERE id = (SELECT v FROM ids WHERE k='shadow');
UPDATE public.jobs SET driver_id = 'd7c00000-0000-0000-0000-000000000002' WHERE id = (SELECT v FROM ids WHERE k='shadow');
UPDATE public.jobs SET driver_id = 'd7c00000-0000-0000-0000-000000000001' WHERE id = (SELECT v FROM ids WHERE k='shadow');
SELECT pg_temp.check((SELECT count(*) FROM public.mot_compliance_alerts WHERE job_id = (SELECT v FROM ids WHERE k='shadow') AND kind = 'gate_would_block') = 1, 'shadow alert deduplicated');
DELETE FROM public.app_settings WHERE key = 'MOT_COMPLIANCE_V2_MODE';
SELECT pg_temp.check(public.mot_compliance_mode() = 'shadow', 'missing setting defaults to shadow');

-- ── Reconciliation dry run is read-only ──────────────────────────────
SELECT pg_temp.check((SELECT count(*) FROM public.mot_compliance_reconciliation_report() WHERE registration = 'NOEV2') = 0, 'draft excluded');
SELECT pg_temp.check((SELECT count(*) FROM public.mot_compliance_reconciliation_report() WHERE movement_decision IN ('review_required','blocked','allowed','allowed_with_warning')) > 0, 'report rows');

-- Only admins may run it, and only for their own organisation (SECURITY DEFINER must not trust current_user).
SET LOCAL ROLE authenticated;
SELECT pg_temp.as_user('b7c00000-0000-0000-0000-000000000002');
SELECT pg_temp.expect_error($$SELECT * FROM public.mot_compliance_reconciliation_report()$$, 'MOT_REPORT_ADMIN_ONLY');
SELECT pg_temp.as_user('b7c00000-0000-0000-0000-000000000004');
SELECT pg_temp.check((SELECT count(*) FROM public.mot_compliance_reconciliation_report() r JOIN ids ON ids.v = r.job_id) = 0, 'other-org admin sees no rows');
SELECT pg_temp.as_user('b7c00000-0000-0000-0000-000000000001');
SELECT pg_temp.check((SELECT count(*) FROM public.mot_compliance_reconciliation_report() r JOIN ids ON ids.v = r.job_id) > 0, 'own-org admin sees rows');
RESET ROLE;

ROLLBACK;
\echo MOT COMPLIANCE V2: ALL CHECKS PASSED
