-- MOT Compliance V2 (docs/mot-compliance-v2). Additive and backward compatible.
--
-- Authority split:
--   * vehicle-lookup (Edge Function, service role) runs the shared pure engine
--     (supabase/functions/_shared/motComplianceEngine.ts) at server time and appends an
--     evidence row. Clients cannot write evidence, resolutions or alerts.
--   * public.mot_decision_for() combines the latest evidence with server time, the job's planned
--     dates, its MOT use category and any admin resolution. It is the single decision every screen
--     and every gate reads.
--   * trg_jobs_mot_gate enforces that decision on dispatch (assignment) and road movement for
--     every role and path (UI, direct API, Sheets sync, bulk), using server time only.
--
-- Activation: the gate starts in 'shadow' mode, which records would-block alerts and blocks
-- nothing. A super admin switches it on with app_settings
-- MOT_COMPLIANCE_V2_MODE = "enforce" (separately approved production activation).
-- Rollback: docs/mot-compliance-v2/ROLLBACK.md.

-- ── Job MOT use category (operator-declared; the APIs cannot see taxi/ambulance licensing) ──
ALTER TABLE public.jobs ADD COLUMN IF NOT EXISTS mot_use_category text NOT NULL DEFAULT 'standard';
DO $$ BEGIN
  ALTER TABLE public.jobs ADD CONSTRAINT jobs_mot_use_category_check
    CHECK (mot_use_category IN ('standard','one_year','heavy_annual_test','unknown'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
COMMENT ON COLUMN public.jobs.mot_use_category IS
  'MOT Compliance V2: standard (3-year first test), one_year (taxi/ambulance/9+ seats), heavy_annual_test, unknown. Non-standard blocks automatic new-vehicle exemption.';

-- ── Evidence (append-only) ───────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.vehicle_mot_evidence (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organisations(id),
  registration text NOT NULL CHECK (registration ~ '^[A-Z0-9]{2,8}$'),
  verified_at timestamptz NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT now(),
  source text NOT NULL CHECK (source IN ('DVSA','DVLA')),
  dvsa_status text,
  dvla_status text,
  mot_status text NOT NULL CHECK (mot_status IN ('valid','exempt','expired','required_not_found','unverified','not_valid')),
  movement_decision text NOT NULL CHECK (movement_decision IN ('allowed','allowed_with_warning','review_required','blocked')),
  exemption_type text CHECK (exemption_type IS NULL OR exemption_type = 'new_vehicle_first_test'),
  cover_until date,
  certificate_expiry date,
  first_mot_due_date date,
  first_registration_date date,
  jurisdiction text NOT NULL DEFAULT 'unknown' CHECK (jurisdiction IN ('GB','NI','unknown')),
  reliance_until timestamptz,
  reason_codes text[] NOT NULL DEFAULT '{}',
  warning_codes text[] NOT NULL DEFAULT '{}',
  rule_version text NOT NULL,
  requested_by uuid,
  facts jsonb NOT NULL DEFAULT '{}'::jsonb,
  -- A provider timestamp may not be ahead of the database clock, and reliance never exceeds 24h.
  CONSTRAINT vehicle_mot_evidence_time_check CHECK (verified_at <= recorded_at + interval '1 minute'),
  CONSTRAINT vehicle_mot_evidence_reliance_check CHECK (reliance_until IS NULL OR reliance_until <= verified_at + interval '24 hours'),
  CONSTRAINT vehicle_mot_evidence_dedupe UNIQUE (org_id, registration, source, verified_at)
);
CREATE INDEX IF NOT EXISTS vehicle_mot_evidence_latest_idx ON public.vehicle_mot_evidence (org_id, registration, verified_at DESC);
COMMENT ON TABLE public.vehicle_mot_evidence IS
  'MOT Compliance V2: append-only verified MOT evidence written by the vehicle-lookup Edge Function. verified_at is the provider retrieval time and is never reset by reads or failed refreshes.';

-- Failed or cached lookups are recorded here and never overwrite evidence.
CREATE TABLE IF NOT EXISTS public.vehicle_mot_lookup_attempts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organisations(id),
  registration text NOT NULL CHECK (registration ~ '^[A-Z0-9]{2,8}$'),
  attempted_at timestamptz NOT NULL DEFAULT now(),
  dvsa_status text,
  dvla_status text,
  outcome text NOT NULL CHECK (outcome IN ('evidence_recorded','failed','cached_evidence_used')),
  requested_by uuid
);
CREATE INDEX IF NOT EXISTS vehicle_mot_lookup_attempts_idx ON public.vehicle_mot_lookup_attempts (org_id, registration, attempted_at DESC);

-- ── Manual resolutions (append-only audit; only revocation fields may be set later) ──
CREATE TABLE IF NOT EXISTS public.mot_compliance_resolutions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organisations(id),
  job_id uuid NOT NULL REFERENCES public.jobs(id),
  registration text NOT NULL,
  evidence_id uuid REFERENCES public.vehicle_mot_evidence(id),
  resolved_reason_codes text[] NOT NULL,
  previous_decision text NOT NULL,
  new_decision text NOT NULL DEFAULT 'allowed' CHECK (new_decision = 'allowed'),
  evidence_type text NOT NULL CHECK (evidence_type IN (
    'v5c_registration_document','certificate_of_conformity','dvsa_mot_certificate','repair_or_retest_record',
    'temporary_exemption_certificate','historic_vehicle_declaration','v112_exemption','import_documentation',
    'category_confirmation','other_official_document')),
  evidence_reference text NOT NULL CHECK (length(btrim(evidence_reference)) >= 3),
  reason text NOT NULL CHECK (length(btrim(reason)) >= 10),
  cover_until date NOT NULL,
  acted_by uuid NOT NULL,
  acted_role text NOT NULL CHECK (acted_role IN ('admin','super_admin')),
  created_at timestamptz NOT NULL DEFAULT now(),
  rule_version text NOT NULL,
  revoked_at timestamptz,
  revoked_by uuid,
  revoke_reason text
);
CREATE INDEX IF NOT EXISTS mot_compliance_resolutions_job_idx ON public.mot_compliance_resolutions (job_id, created_at DESC);

-- ── Admin alerts (deduplicated) ──────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.mot_compliance_alerts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organisations(id),
  job_id uuid NOT NULL REFERENCES public.jobs(id),
  registration text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('cover_ending','decision','gate_would_block','collection_hold','delivery_during_hold')),
  severity text NOT NULL CHECK (severity IN ('critical','high','medium','low')),
  threshold_days integer CHECK (threshold_days IS NULL OR threshold_days IN (1,7,30)),
  deadline date,
  reason_codes text[] NOT NULL DEFAULT '{}',
  dedupe_key text NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now(),
  acknowledged_at timestamptz,
  acknowledged_by uuid,
  resolved_at timestamptz,
  resolution text CHECK (resolution IS NULL OR resolution IN ('resolved','superseded','job_closed'))
);
CREATE INDEX IF NOT EXISTS mot_compliance_alerts_open_idx ON public.mot_compliance_alerts (org_id, created_at DESC) WHERE resolved_at IS NULL;

-- ── RLS: admins of the org (super admin: all) may read; nobody writes directly ──
ALTER TABLE public.vehicle_mot_evidence ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.vehicle_mot_lookup_attempts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mot_compliance_resolutions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mot_compliance_alerts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.vehicle_mot_evidence, public.vehicle_mot_lookup_attempts,
  public.mot_compliance_resolutions, public.mot_compliance_alerts FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.vehicle_mot_evidence, public.vehicle_mot_lookup_attempts,
  public.mot_compliance_resolutions, public.mot_compliance_alerts TO authenticated;
GRANT SELECT, INSERT ON public.vehicle_mot_evidence, public.vehicle_mot_lookup_attempts TO service_role;
GRANT SELECT ON public.mot_compliance_resolutions, public.mot_compliance_alerts TO service_role;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['vehicle_mot_evidence','vehicle_mot_lookup_attempts','mot_compliance_resolutions','mot_compliance_alerts'] LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t || '_admin_read', t);
    EXECUTE format($p$CREATE POLICY %I ON public.%I FOR SELECT TO authenticated
      USING (public.is_admin_or_super_admin() AND (public.is_super_admin() OR org_id = public.user_org_id()))$p$, t || '_admin_read', t);
  END LOOP;
END $$;

-- Append-only enforcement that also binds the service role (RLS does not).
CREATE OR REPLACE FUNCTION public.mot_append_only_guard()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'MOT_EVIDENCE_APPEND_ONLY' USING ERRCODE = '42501', HINT = TG_TABLE_NAME || ' rows are never deleted';
  END IF;
  IF TG_TABLE_NAME = 'mot_compliance_resolutions' THEN
    -- Only a single revocation may be added; everything else is immutable.
    IF OLD.revoked_at IS NULL AND NEW.revoked_at IS NOT NULL
       AND (to_jsonb(NEW) - ARRAY['revoked_at','revoked_by','revoke_reason']) = (to_jsonb(OLD) - ARRAY['revoked_at','revoked_by','revoke_reason'])
       AND NEW.revoked_by IS NOT NULL AND length(btrim(coalesce(NEW.revoke_reason,''))) >= 10 THEN
      RETURN NEW;
    END IF;
  ELSIF TG_TABLE_NAME = 'mot_compliance_alerts' THEN
    -- Alerts may be acknowledged and resolved; their identity never changes.
    IF (to_jsonb(NEW) - ARRAY['acknowledged_at','acknowledged_by','resolved_at','resolution'])
       = (to_jsonb(OLD) - ARRAY['acknowledged_at','acknowledged_by','resolved_at','resolution']) THEN
      RETURN NEW;
    END IF;
  END IF;
  RAISE EXCEPTION 'MOT_EVIDENCE_APPEND_ONLY' USING ERRCODE = '42501', HINT = TG_TABLE_NAME || ' rows cannot be modified';
END $$;
DROP TRIGGER IF EXISTS trg_vehicle_mot_evidence_append_only ON public.vehicle_mot_evidence;
CREATE TRIGGER trg_vehicle_mot_evidence_append_only BEFORE UPDATE OR DELETE ON public.vehicle_mot_evidence
  FOR EACH ROW EXECUTE FUNCTION public.mot_append_only_guard();
DROP TRIGGER IF EXISTS trg_vehicle_mot_attempts_append_only ON public.vehicle_mot_lookup_attempts;
CREATE TRIGGER trg_vehicle_mot_attempts_append_only BEFORE UPDATE OR DELETE ON public.vehicle_mot_lookup_attempts
  FOR EACH ROW EXECUTE FUNCTION public.mot_append_only_guard();
DROP TRIGGER IF EXISTS trg_mot_resolutions_append_only ON public.mot_compliance_resolutions;
CREATE TRIGGER trg_mot_resolutions_append_only BEFORE UPDATE OR DELETE ON public.mot_compliance_resolutions
  FOR EACH ROW EXECUTE FUNCTION public.mot_append_only_guard();
DROP TRIGGER IF EXISTS trg_mot_alerts_guard ON public.mot_compliance_alerts;
CREATE TRIGGER trg_mot_alerts_guard BEFORE UPDATE OR DELETE ON public.mot_compliance_alerts
  FOR EACH ROW EXECUTE FUNCTION public.mot_append_only_guard();

-- ── Mode switch ──────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.mot_compliance_mode()
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT CASE WHEN (SELECT s.value FROM public.app_settings s WHERE s.key = 'MOT_COMPLIANCE_V2_MODE') = '"enforce"'::jsonb
              THEN 'enforce' ELSE 'shadow' END
$$;

-- Engine constants mirrored for the time- and job-dependent parts (see motComplianceEngine.ts).
CREATE OR REPLACE FUNCTION public.mot_blocking_reasons() RETURNS text[] LANGUAGE sql IMMUTABLE AS $$
  SELECT ARRAY['MOT_EXPIRED','MOT_NOT_VALID','FIRST_MOT_DEADLINE_REACHED','DANGEROUS_DEFECT','SCRAPPED_MARKER']
$$;
CREATE OR REPLACE FUNCTION public.mot_resolvable_reasons() RETURNS text[] LANGUAGE sql IMMUTABLE AS $$
  SELECT ARRAY['VEHICLE_NOT_FOUND','MOT_REQUIRED_NOT_FOUND','FIRST_REGISTRATION_UNVERIFIED','DATES_INCONSISTENT',
    'IMPORT_UNVERIFIED','CATEGORY_REQUIRES_REVIEW','FAILED_LATEST_TEST','DEFECTS_UNKNOWN','EXPORT_MARKER','PROVIDERS_CONTRADICT']
$$;

-- ── The authoritative decision ───────────────────────────────────────
CREATE OR REPLACE FUNCTION public.mot_decision_for(
  p_org_id uuid, p_registration text, p_planned_date date, p_use_category text, p_job_id uuid
) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  v_reg text := upper(regexp_replace(coalesce(p_registration,''), '\s+', '', 'g'));
  v_today date := (now() AT TIME ZONE 'Europe/London')::date;
  e public.vehicle_mot_evidence%ROWTYPE;
  r public.mot_compliance_resolutions%ROWTYPE;
  v_reasons text[];
  v_warnings text[];
  v_cover date;
  v_decision text;
  v_status text;
  v_left integer;
  v_unresolved text[];
BEGIN
  SELECT * INTO e FROM public.vehicle_mot_evidence
   WHERE org_id = p_org_id AND registration = v_reg
   ORDER BY verified_at DESC, recorded_at DESC LIMIT 1;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('movement_decision','review_required','mot_status','unverified','reasons',ARRAY['NO_LOOKUP'],
      'warnings','{}'::text[],'registration',v_reg,'mode',public.mot_compliance_mode());
  END IF;
  v_status := e.mot_status;
  v_cover := e.cover_until;
  -- Job-dependent reasons are recomputed here, never taken from the evidence row.
  v_reasons := array_remove(e.reason_codes, 'PLANNED_MOVEMENT_BEYOND_COVER');
  v_warnings := ARRAY(SELECT w FROM unnest(e.warning_codes) w WHERE w NOT LIKE 'COVER_ENDS_WITHIN_%');
  -- Legal cover ends at the end of cover_until (UK). This becomes a blocking reason, not a stale one.
  IF v_cover IS NOT NULL AND v_today > v_cover AND v_status IN ('valid','exempt') THEN
    v_reasons := v_reasons || CASE WHEN v_status = 'exempt' THEN 'FIRST_MOT_DEADLINE_REACHED' ELSE 'MOT_EXPIRED' END;
    v_status := CASE WHEN v_status = 'exempt' THEN 'required_not_found' ELSE 'expired' END;
  ELSIF now() >= e.verified_at + interval '24 hours' AND NOT ('EVIDENCE_STALE' = ANY(v_reasons)) THEN
    v_reasons := v_reasons || 'EVIDENCE_STALE'::text;
  END IF;
  IF coalesce(p_use_category,'standard') <> 'standard' AND e.mot_status = 'exempt'
     AND NOT ('CATEGORY_REQUIRES_REVIEW' = ANY(v_reasons)) THEN
    v_reasons := v_reasons || 'CATEGORY_REQUIRES_REVIEW'::text;
  END IF;

  -- Admin resolution: only for resolvable review reasons, never for blocking or freshness reasons.
  IF p_job_id IS NOT NULL THEN
    SELECT * INTO r FROM public.mot_compliance_resolutions
     WHERE job_id = p_job_id AND registration = v_reg AND revoked_at IS NULL AND cover_until >= v_today
     ORDER BY created_at DESC LIMIT 1;
    IF FOUND THEN
      v_unresolved := ARRAY(SELECT x FROM unnest(v_reasons) x
        WHERE NOT (x = ANY(public.mot_resolvable_reasons()) AND x = ANY(r.resolved_reason_codes)));
      IF cardinality(v_unresolved) = 0 OR v_unresolved IS NULL THEN
        v_reasons := '{}';
        v_cover := LEAST(coalesce(v_cover, r.cover_until), r.cover_until);
      ELSE
        r := NULL;
      END IF;
    END IF;
  END IF;

  IF v_cover IS NOT NULL AND p_planned_date IS NOT NULL AND p_planned_date > v_cover
     AND (v_status IN ('valid','exempt') OR r.id IS NOT NULL) THEN
    v_reasons := v_reasons || 'PLANNED_MOVEMENT_BEYOND_COVER'::text;
  END IF;
  IF v_cover IS NOT NULL AND v_today <= v_cover AND (v_status IN ('valid','exempt') OR r.id IS NOT NULL) THEN
    v_left := v_cover - v_today;
    v_warnings := v_warnings || CASE WHEN v_left <= 1 THEN 'COVER_ENDS_WITHIN_1_DAY' WHEN v_left <= 7 THEN 'COVER_ENDS_WITHIN_7_DAYS'
      WHEN v_left <= 30 THEN 'COVER_ENDS_WITHIN_30_DAYS' END;
    v_warnings := array_remove(v_warnings, NULL);
  END IF;

  v_decision := CASE
    WHEN v_reasons && public.mot_blocking_reasons() THEN 'blocked'
    WHEN cardinality(v_reasons) > 0 THEN 'review_required'
    WHEN v_status IN ('valid','exempt') OR r.id IS NOT NULL THEN
      CASE WHEN EXISTS (SELECT 1 FROM unnest(v_warnings) w WHERE w NOT IN ('CONSERVATIVE_GB_RULE','DVLA_FALLBACK'))
        THEN 'allowed_with_warning' ELSE 'allowed' END
    ELSE 'review_required' END;

  RETURN jsonb_build_object(
    'movement_decision', v_decision, 'mot_status', v_status, 'reasons', v_reasons, 'warnings', v_warnings,
    'registration', v_reg, 'cover_until', v_cover, 'certificate_expiry', e.certificate_expiry,
    'first_mot_due_date', e.first_mot_due_date, 'first_registration_date', e.first_registration_date,
    'exemption_type', e.exemption_type, 'jurisdiction', e.jurisdiction, 'source', e.source,
    'verified_at', e.verified_at, 'reliance_until', LEAST(e.reliance_until, e.verified_at + interval '24 hours'),
    'evidence_id', e.id, 'resolution_id', r.id, 'rule_version', e.rule_version,
    'use_category', coalesce(p_use_category,'standard'), 'mode', public.mot_compliance_mode());
END $$;

CREATE OR REPLACE FUNCTION public.job_mot_decision_internal(p_job_id uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT public.mot_decision_for(j.org_id, j.vehicle_reg, GREATEST(j.job_date, j.earliest_delivery_date), j.mot_use_category, j.id)
    FROM public.jobs j WHERE j.id = p_job_id
$$;

-- Caller-facing read. Admins see everything; the assigned driver sees only the operational status.
CREATE OR REPLACE FUNCTION public.get_job_mot_compliance(p_job_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  j record;
  d jsonb;
BEGIN
  SELECT id, org_id, driver_id INTO j FROM public.jobs WHERE id = p_job_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'JOB_NOT_FOUND' USING ERRCODE = '02000'; END IF;
  d := public.job_mot_decision_internal(p_job_id);
  IF public.is_admin_or_super_admin() AND (public.is_super_admin() OR j.org_id = public.user_org_id()) THEN
    RETURN d || jsonb_build_object('audience','admin');
  END IF;
  IF j.driver_id IS NOT NULL AND j.driver_id = public.current_driver_profile_id() AND j.org_id = public.user_org_id() THEN
    RETURN jsonb_build_object('audience','driver', 'movement_decision', d->'movement_decision', 'mot_status', d->'mot_status',
      'registration', d->'registration',
      'needs_refresh', (d->'reasons') ?| ARRAY['EVIDENCE_STALE','NO_LOOKUP','EVIDENCE_TIMESTAMP_INVALID'],
      'cover_ends_soon', (d->'warnings') ?| ARRAY['COVER_ENDS_WITHIN_1_DAY','COVER_ENDS_WITHIN_7_DAYS']);
  END IF;
  RAISE EXCEPTION 'JOB_ACCESS_DENIED' USING ERRCODE = '42501';
END $$;

-- ── Alerts helper ────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.mot_raise_alert(p_job_id uuid, p_kind text, p_severity text, p_decision jsonb, p_threshold integer DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  j record;
  v_reasons text[] := ARRAY(SELECT jsonb_array_elements_text(coalesce(p_decision->'reasons','[]'::jsonb)) ORDER BY 1);
  v_key text;
BEGIN
  SELECT id, org_id, vehicle_reg INTO j FROM public.jobs WHERE id = p_job_id;
  IF NOT FOUND THEN RETURN; END IF;
  v_key := concat_ws(':', p_kind, p_job_id::text, p_decision->>'registration',
    CASE WHEN p_kind = 'cover_ending' THEN (p_decision->>'cover_until') || ':' || p_threshold
         ELSE (p_decision->>'movement_decision') || ':' || array_to_string(v_reasons, ',') END);
  INSERT INTO public.mot_compliance_alerts (org_id, job_id, registration, kind, severity, threshold_days, deadline, reason_codes, dedupe_key)
  VALUES (j.org_id, j.id, coalesce(p_decision->>'registration', ''), p_kind, p_severity, p_threshold,
          (p_decision->>'cover_until')::date, v_reasons, v_key)
  ON CONFLICT (dedupe_key) DO NOTHING;
END $$;

-- ── Gate trigger ─────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.enforce_job_mot_gate()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  v_pre text[] := ARRAY['draft','new','pending','incomplete','ready_for_pickup','assigned'];
  v_dispatched text[] := ARRAY['assigned'];
  v_gate text := NULL;
  d jsonb;
BEGIN
  IF NEW.status IN ('in_transit','delivery_in_progress')
     AND (TG_OP = 'INSERT' OR OLD.status IS DISTINCT FROM NEW.status)
     AND (TG_OP = 'INSERT' OR OLD.status NOT IN ('in_transit','delivery_in_progress')) THEN
    v_gate := 'movement';
  ELSIF NEW.status = ANY(v_dispatched) AND (TG_OP = 'INSERT' OR OLD.status IS DISTINCT FROM NEW.status) THEN
    v_gate := 'dispatch';
  ELSIF NEW.driver_id IS NOT NULL AND NEW.status = ANY(v_pre) AND NEW.status <> 'draft'
     AND (TG_OP = 'INSERT' OR OLD.driver_id IS DISTINCT FROM NEW.driver_id) THEN
    v_gate := 'driver_assignment';
  ELSIF TG_OP = 'UPDATE' AND (NEW.status = ANY(v_dispatched) OR (NEW.driver_id IS NOT NULL AND NEW.status = ANY(v_pre) AND NEW.status <> 'draft'))
     AND (upper(regexp_replace(NEW.vehicle_reg,'\s+','','g')) IS DISTINCT FROM upper(regexp_replace(OLD.vehicle_reg,'\s+','','g'))
          OR NEW.earliest_delivery_date IS DISTINCT FROM OLD.earliest_delivery_date
          OR NEW.job_date IS DISTINCT FROM OLD.job_date
          OR NEW.mot_use_category IS DISTINCT FROM OLD.mot_use_category) THEN
    v_gate := 'changed_circumstances';
  END IF;
  IF v_gate IS NULL THEN RETURN NEW; END IF;

  d := public.mot_decision_for(NEW.org_id, NEW.vehicle_reg, GREATEST(NEW.job_date, NEW.earliest_delivery_date), NEW.mot_use_category,
    CASE WHEN TG_OP = 'UPDATE' THEN NEW.id END);
  IF d->>'movement_decision' IN ('allowed','allowed_with_warning') THEN RETURN NEW; END IF;

  IF public.mot_compliance_mode() = 'enforce' THEN
    RAISE EXCEPTION 'MOT_COMPLIANCE_BLOCKED'
      USING ERRCODE = 'P0001',
            DETAIL = jsonb_build_object('gate', v_gate, 'decision', d->'movement_decision', 'reasons', d->'reasons')::text,
            HINT = 'Resolve MOT compliance (fresh vehicle check or admin review) before dispatch or movement.';
  END IF;
  IF TG_OP = 'UPDATE' THEN
    PERFORM public.mot_raise_alert(NEW.id, 'gate_would_block', 'high', d);
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_jobs_mot_gate ON public.jobs;
CREATE TRIGGER trg_jobs_mot_gate
  BEFORE INSERT OR UPDATE OF status, driver_id, vehicle_reg, earliest_delivery_date, job_date, mot_use_category ON public.jobs
  FOR EACH ROW EXECUTE FUNCTION public.enforce_job_mot_gate();

-- Collection and delivery are never blocked (evidence is preserved); unresolved compliance at
-- those points raises critical admin alerts instead.
CREATE OR REPLACE FUNCTION public.record_job_mot_incidents()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE d jsonb;
BEGIN
  IF NEW.status IS NOT DISTINCT FROM OLD.status THEN RETURN NEW; END IF;
  IF NEW.status = 'pickup_complete' THEN
    d := public.job_mot_decision_internal(NEW.id);
    IF d->>'movement_decision' NOT IN ('allowed','allowed_with_warning') THEN
      PERFORM public.mot_raise_alert(NEW.id, 'collection_hold', 'critical', d);
    END IF;
  ELSIF NEW.status IN ('delivery_complete','pod_ready') AND EXISTS (
      SELECT 1 FROM public.mot_compliance_alerts a WHERE a.job_id = NEW.id AND a.kind = 'collection_hold' AND a.resolved_at IS NULL) THEN
    d := public.job_mot_decision_internal(NEW.id);
    PERFORM public.mot_raise_alert(NEW.id, 'delivery_during_hold', 'critical', d);
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_jobs_mot_incidents ON public.jobs;
CREATE TRIGGER trg_jobs_mot_incidents AFTER UPDATE OF status ON public.jobs
  FOR EACH ROW EXECUTE FUNCTION public.record_job_mot_incidents();

-- ── Admin resolution ─────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.resolve_job_mot_review(
  p_job_id uuid, p_evidence_type text, p_evidence_reference text, p_reason text, p_cover_until date
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  j record;
  v_role text;
  d jsonb;
  v_reasons text[];
  v_today date := (now() AT TIME ZONE 'Europe/London')::date;
BEGIN
  SELECT role INTO v_role FROM public.user_profiles WHERE auth_user_id = auth.uid() AND account_status = 'active';
  IF v_role NOT IN ('admin','super_admin') OR v_role IS NULL THEN
    RAISE EXCEPTION 'MOT_RESOLUTION_ADMIN_ONLY' USING ERRCODE = '42501';
  END IF;
  SELECT id, org_id, vehicle_reg INTO j FROM public.jobs WHERE id = p_job_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'JOB_NOT_FOUND' USING ERRCODE = '02000'; END IF;
  IF v_role <> 'super_admin' AND j.org_id IS DISTINCT FROM public.user_org_id() THEN
    RAISE EXCEPTION 'MOT_RESOLUTION_ADMIN_ONLY' USING ERRCODE = '42501';
  END IF;
  d := public.job_mot_decision_internal(p_job_id);
  v_reasons := ARRAY(SELECT jsonb_array_elements_text(d->'reasons'));
  IF d->>'movement_decision' <> 'review_required' OR cardinality(v_reasons) = 0
     OR EXISTS (SELECT 1 FROM unnest(v_reasons) x WHERE NOT (x = ANY(public.mot_resolvable_reasons()))) THEN
    RAISE EXCEPTION 'MOT_NOT_RESOLVABLE'
      USING ERRCODE = 'P0001', DETAIL = jsonb_build_object('decision', d->'movement_decision', 'reasons', d->'reasons')::text,
            HINT = 'Blocked results (expired, not valid, deadline reached, dangerous defects, scrapped) cannot be overridden. Stale or missing checks need a fresh vehicle check.';
  END IF;
  IF p_cover_until IS NULL OR p_cover_until < v_today OR p_cover_until > v_today + interval '4 years' THEN
    RAISE EXCEPTION 'MOT_RESOLUTION_COVER_INVALID' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.mot_compliance_resolutions (org_id, job_id, registration, evidence_id, resolved_reason_codes,
    previous_decision, evidence_type, evidence_reference, reason, cover_until, acted_by, acted_role, rule_version)
  VALUES (j.org_id, j.id, d->>'registration', (d->>'evidence_id')::uuid, v_reasons, d->>'movement_decision',
    p_evidence_type, btrim(p_evidence_reference), btrim(p_reason), p_cover_until, auth.uid(), v_role, coalesce(d->>'rule_version','unknown'));
  RETURN public.job_mot_decision_internal(p_job_id);
END $$;

CREATE OR REPLACE FUNCTION public.revoke_job_mot_resolution(p_resolution_id uuid, p_reason text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE r record;
BEGIN
  SELECT * INTO r FROM public.mot_compliance_resolutions WHERE id = p_resolution_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'NOT_FOUND' USING ERRCODE = '02000'; END IF;
  IF NOT (public.is_admin_or_super_admin() AND (public.is_super_admin() OR r.org_id = public.user_org_id())) THEN
    RAISE EXCEPTION 'MOT_RESOLUTION_ADMIN_ONLY' USING ERRCODE = '42501';
  END IF;
  IF length(btrim(coalesce(p_reason,''))) < 10 THEN
    RAISE EXCEPTION 'MOT_REVOKE_REASON_REQUIRED' USING ERRCODE = '22023';
  END IF;
  IF r.revoked_at IS NOT NULL THEN RAISE EXCEPTION 'MOT_RESOLUTION_ALREADY_REVOKED' USING ERRCODE = '22023'; END IF;
  UPDATE public.mot_compliance_resolutions SET revoked_at = now(), revoked_by = auth.uid(), revoke_reason = btrim(p_reason)
   WHERE id = p_resolution_id AND revoked_at IS NULL;
END $$;

CREATE OR REPLACE FUNCTION public.acknowledge_mot_alert(p_alert_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  UPDATE public.mot_compliance_alerts a SET acknowledged_at = now(), acknowledged_by = auth.uid()
   WHERE a.id = p_alert_id AND a.acknowledged_at IS NULL
     AND public.is_admin_or_super_admin() AND (public.is_super_admin() OR a.org_id = public.user_org_id());
END $$;

-- ── Scheduled alert refresh (no external API calls) ──────────────────
CREATE OR REPLACE FUNCTION public.refresh_mot_compliance_alerts()
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  j record;
  d jsonb;
  v_today date := (now() AT TIME ZONE 'Europe/London')::date;
  v_left integer;
  v_threshold integer;
  v_open integer := 0;
  v_active text[] := ARRAY['new','pending','incomplete','ready_for_pickup','assigned','pickup_in_progress','pickup_complete','in_transit','delivery_in_progress'];
BEGIN
  -- Closed jobs: resolve their open alerts.
  UPDATE public.mot_compliance_alerts a SET resolved_at = now(), resolution = 'job_closed'
    FROM public.jobs jj WHERE a.job_id = jj.id AND a.resolved_at IS NULL AND NOT (jj.status = ANY(v_active));
  FOR j IN SELECT id FROM public.jobs WHERE status = ANY(v_active) AND NOT is_hidden LOOP
    d := public.job_mot_decision_internal(j.id);
    IF d->>'movement_decision' IN ('review_required','blocked') THEN
      PERFORM public.mot_raise_alert(j.id, 'decision', CASE WHEN d->>'movement_decision' = 'blocked' THEN 'critical' ELSE 'high' END, d);
    END IF;
    v_threshold := NULL;
    IF (d->>'cover_until') IS NOT NULL AND d->>'mot_status' IN ('valid','exempt') THEN
      v_left := (d->>'cover_until')::date - v_today;
      v_threshold := CASE WHEN v_left <= 1 THEN 1 WHEN v_left <= 7 THEN 7 WHEN v_left <= 30 THEN 30 END;
      IF v_threshold IS NOT NULL AND v_left >= 0 THEN
        PERFORM public.mot_raise_alert(j.id, 'cover_ending', CASE v_threshold WHEN 1 THEN 'high' WHEN 7 THEN 'medium' ELSE 'low' END, d, v_threshold);
      END IF;
    END IF;
    -- Supersede alerts that no longer describe the job's current state.
    UPDATE public.mot_compliance_alerts a
       SET resolved_at = now(),
           resolution = CASE WHEN d->>'movement_decision' IN ('allowed','allowed_with_warning') THEN 'resolved' ELSE 'superseded' END
     WHERE a.job_id = j.id AND a.resolved_at IS NULL AND (
       (a.kind = 'decision' AND a.dedupe_key <> concat_ws(':', 'decision', j.id::text, d->>'registration',
          (d->>'movement_decision') || ':' || array_to_string(ARRAY(SELECT jsonb_array_elements_text(d->'reasons') ORDER BY 1), ',')))
       OR (a.kind = 'cover_ending' AND (v_threshold IS NULL OR a.deadline IS DISTINCT FROM (d->>'cover_until')::date OR a.threshold_days > v_threshold))
       OR (a.kind IN ('gate_would_block','collection_hold') AND d->>'movement_decision' IN ('allowed','allowed_with_warning')));
  END LOOP;
  SELECT count(*) INTO v_open FROM public.mot_compliance_alerts WHERE resolved_at IS NULL;
  RETURN v_open;
END $$;

-- Read-only dry run for active-job reconciliation (Batch 06). Changes nothing.
CREATE OR REPLACE FUNCTION public.mot_compliance_reconciliation_report()
RETURNS TABLE (job_id uuid, external_job_number text, status text, registration text, movement_decision text, mot_status text, reasons jsonb, verified_at timestamptz)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF NOT (public.is_admin_or_super_admin() OR current_user IN ('postgres','service_role')) THEN
    RAISE EXCEPTION 'MOT_REPORT_ADMIN_ONLY' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
    SELECT j.id, j.external_job_number, j.status, d->>'registration', d->>'movement_decision', d->>'mot_status', d->'reasons', (d->>'verified_at')::timestamptz
      FROM public.jobs j CROSS JOIN LATERAL public.job_mot_decision_internal(j.id) AS d
     WHERE j.status IN ('new','pending','incomplete','ready_for_pickup','assigned','pickup_in_progress','pickup_complete','in_transit','delivery_in_progress')
       AND NOT j.is_hidden
       AND (public.is_super_admin() OR current_user IN ('postgres','service_role') OR j.org_id = public.user_org_id())
     ORDER BY j.status, j.external_job_number;
END $$;

-- ── Grants ───────────────────────────────────────────────────────────
REVOKE ALL ON FUNCTION public.mot_append_only_guard(), public.mot_compliance_mode(), public.mot_decision_for(uuid,text,date,text,uuid),
  public.job_mot_decision_internal(uuid), public.get_job_mot_compliance(uuid), public.mot_raise_alert(uuid,text,text,jsonb,integer),
  public.enforce_job_mot_gate(), public.record_job_mot_incidents(), public.resolve_job_mot_review(uuid,text,text,text,date),
  public.revoke_job_mot_resolution(uuid,text), public.acknowledge_mot_alert(uuid), public.refresh_mot_compliance_alerts(),
  public.mot_compliance_reconciliation_report() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_job_mot_compliance(uuid), public.resolve_job_mot_review(uuid,text,text,text,date),
  public.revoke_job_mot_resolution(uuid,text), public.acknowledge_mot_alert(uuid), public.mot_compliance_reconciliation_report(),
  public.mot_compliance_mode() TO authenticated;
GRANT EXECUTE ON FUNCTION public.job_mot_decision_internal(uuid), public.mot_compliance_mode(), public.refresh_mot_compliance_alerts(),
  public.mot_compliance_reconciliation_report() TO service_role;

-- ── Daily alert refresh (pg_cron; database-only work) ────────────────
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    IF NOT EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'mot-compliance-alerts') THEN
      PERFORM cron.schedule('mot-compliance-alerts', '17 5 * * *', 'SELECT public.refresh_mot_compliance_alerts()');
    END IF;
  END IF;
END $$;
