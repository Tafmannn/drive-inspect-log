-- Rollback of 20261219120200_mot_compliance_v2_review_fixes.sql.
-- Restores the 20261219120000 definitions of the four functions and the global alert dedupe
-- constraint. Refuses if resolved and open alerts now share a dedupe key (the constraint would fail);
-- alerts are never deleted to make it fit.
DO $$ BEGIN
  IF EXISTS (SELECT dedupe_key FROM public.mot_compliance_alerts GROUP BY dedupe_key HAVING count(*) > 1) THEN
    RAISE EXCEPTION 'MOT_ROLLBACK_REFUSED: repeated alert keys exist; keep 20261219120200 or archive manually with approval';
  END IF;
END $$;
DROP INDEX IF EXISTS public.mot_compliance_alerts_open_dedupe_idx;
DROP INDEX IF EXISTS public.mot_compliance_alerts_dedupe_idx;
DO $$ BEGIN
  ALTER TABLE public.mot_compliance_alerts ADD CONSTRAINT mot_compliance_alerts_dedupe_key_key UNIQUE (dedupe_key);
EXCEPTION WHEN duplicate_object OR duplicate_table THEN NULL; END $$;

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

REVOKE ALL ON FUNCTION public.mot_decision_for(uuid,text,date,text,uuid), public.mot_raise_alert(uuid,text,text,jsonb,integer),
  public.enforce_job_mot_gate(), public.mot_compliance_reconciliation_report() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mot_compliance_reconciliation_report() TO authenticated, service_role;
