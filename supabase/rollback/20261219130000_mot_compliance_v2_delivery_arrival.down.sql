-- Rollback for 20261219130000_mot_compliance_v2_delivery_arrival.sql: restores the
-- 20261219120200 gate (pickup_complete -> delivery_in_progress gated as movement) and the
-- 20261219120000 incident trigger function. No data is touched.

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
          OR NEW.job_date IS DISTINCT FROM OLD.job_date) THEN
    v_gate := 'changed_circumstances';
  END IF;
  -- Declaring the MOT use category is always recorded, never refused: refusing it would leave a
  -- riskier fact (taxi, ambulance, 9+ seats) unrecorded. An unresolved result raises an admin alert,
  -- and the next dispatch or movement is gated on it.
  IF v_gate IS NULL AND TG_OP = 'UPDATE' AND NEW.mot_use_category IS DISTINCT FROM OLD.mot_use_category
     AND NEW.status <> 'draft' THEN
    d := public.mot_decision_for(NEW.org_id, NEW.vehicle_reg, GREATEST(NEW.job_date, NEW.earliest_delivery_date), NEW.mot_use_category, NEW.id);
    IF d->>'movement_decision' NOT IN ('allowed','allowed_with_warning') THEN
      PERFORM public.mot_raise_alert(NEW.id, 'decision', CASE WHEN d->>'movement_decision' = 'blocked' THEN 'critical' ELSE 'high' END, d);
    END IF;
    RETURN NEW;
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

REVOKE ALL ON FUNCTION public.enforce_job_mot_gate(), public.record_job_mot_incidents() FROM PUBLIC, anon, authenticated;
