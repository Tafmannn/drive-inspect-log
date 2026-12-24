-- Driver Pay 07b: refuse agreement versions that later cannot be calculated or
-- settled. Triggers, so every path into agreement_versions is covered and the
-- activation and cancellation RPCs keep their Batch 07 definitions.
--
--  * A minimum job payment or percentage uplift needs per-mile, per-job or
--    hourly pay to work from (the engine raises MINIMUM_WITHOUT_SEGMENT_BASE or
--    UPLIFT_WITHOUT_SEGMENT_BASE otherwise).
--  * One day, retainer period or settlement may not mix two versions
--    (AGGREGATE_MIXED_AGREEMENTS, agreement_cycle_review_required, single
--    currency), so such a change must start on a UK period boundary.
-- Existing rows are not re-checked.

CREATE OR REPLACE FUNCTION driver_pay.start_fits_periods(p_before driver_pay.agreement_versions,p_after driver_pay.agreement_versions) RETURNS boolean
LANGUAGE plpgsql STABLE SET search_path = '' AS $$
DECLARE starts timestamp := p_after.effective_from AT TIME ZONE 'Europe/London'; pays jsonb := (p_before.rules->'components')||(p_after.rules->'components');
 new_period boolean := p_before.settlement_cycle<>p_after.settlement_cycle OR p_before.currency<>p_after.currency OR p_before.currency_exponent<>p_after.currency_exponent;
 day boolean; week boolean; month boolean;
BEGIN
 SELECT coalesce(bool_or(c->>'kind' IN ('per_day','daily_guarantee')),false),coalesce(bool_or(c->>'kind'='retainer' AND c->>'unit'='week'),false),coalesce(bool_or(c->>'kind'='retainer' AND c->>'unit'='month'),false)
 INTO day,week,month FROM jsonb_array_elements(pays) c;
 week := week OR (new_period AND 'weekly' IN (p_before.settlement_cycle,p_after.settlement_cycle));
 month := month OR (new_period AND 'monthly' IN (p_before.settlement_cycle,p_after.settlement_cycle));
 RETURN (NOT (day OR week OR month) OR starts::time='00:00') AND (NOT week OR extract(isodow FROM starts)=1) AND (NOT month OR extract(day FROM starts)=1);
END $$;

CREATE OR REPLACE FUNCTION driver_pay.check_agreement_version() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE earlier driver_pay.agreement_versions%ROWTYPE; later driver_pay.agreement_versions%ROWTYPE;
BEGIN
 IF TG_OP='INSERT' THEN
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(NEW.rules->'components') c WHERE c->>'kind'='minimum_job' OR c->>'unit'='percent')
   AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(NEW.rules->'components') c WHERE c->>'kind' IN ('per_mile','per_job','hourly')) THEN
   RAISE EXCEPTION 'DRIVER_PAY_JOB_PAY_REQUIRED' USING ERRCODE='22023';
  END IF;
  SELECT * INTO earlier FROM driver_pay.agreement_versions x WHERE x.agreement_id=NEW.agreement_id AND x.effective_from<NEW.effective_from ORDER BY x.effective_from DESC LIMIT 1;
  IF FOUND AND NOT driver_pay.start_fits_periods(earlier,NEW) THEN RAISE EXCEPTION 'DRIVER_PAY_START_BOUNDARY_REQUIRED' USING ERRCODE='22023'; END IF;
  RETURN NEW;
 END IF;
 -- Removing a scheduled version makes its neighbours adjacent.
 SELECT * INTO earlier FROM driver_pay.agreement_versions x WHERE x.agreement_id=OLD.agreement_id AND x.effective_from<OLD.effective_from ORDER BY x.effective_from DESC LIMIT 1;
 IF FOUND THEN
  SELECT * INTO later FROM driver_pay.agreement_versions x WHERE x.agreement_id=OLD.agreement_id AND x.effective_from>OLD.effective_from ORDER BY x.effective_from LIMIT 1;
  IF FOUND AND NOT driver_pay.start_fits_periods(earlier,later) THEN RAISE EXCEPTION 'DRIVER_PAY_CANCEL_LATER_VERSION_FIRST' USING ERRCODE='22023'; END IF;
 END IF;
 RETURN OLD;
END $$;
-- Named to fire after agreement_versions_immutable, which decides whether a delete is allowed at all.
DROP TRIGGER IF EXISTS agreement_versions_rule_locks ON driver_pay.agreement_versions;
CREATE TRIGGER agreement_versions_rule_locks BEFORE INSERT OR DELETE ON driver_pay.agreement_versions FOR EACH ROW EXECUTE FUNCTION driver_pay.check_agreement_version();
REVOKE ALL ON FUNCTION driver_pay.start_fits_periods(driver_pay.agreement_versions,driver_pay.agreement_versions),driver_pay.check_agreement_version() FROM PUBLIC,anon,authenticated,service_role;
