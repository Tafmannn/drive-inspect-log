-- Opted-in pilot assignment capture; no automatic segment plan (a split
-- must remain possible) or payable source. Staff attest evidence separately.
CREATE TABLE IF NOT EXISTS driver_pay.assignment_captures (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),org_id uuid NOT NULL,job_id uuid NOT NULL REFERENCES public.jobs(id) ON DELETE RESTRICT,run_id uuid NOT NULL,
 driver_profile_id uuid NOT NULL,agreement_version_id uuid,captured_at timestamptz NOT NULL,settings_id uuid NOT NULL REFERENCES driver_pay.automation_settings(id),
 capture_no integer NOT NULL CHECK(capture_no>0),invalidated boolean NOT NULL DEFAULT false,
 FOREIGN KEY(org_id,driver_profile_id) REFERENCES driver_pay.settlement_cutoffs(org_id,driver_profile_id) ON DELETE RESTRICT,
 FOREIGN KEY(agreement_version_id,org_id,driver_profile_id) REFERENCES driver_pay.agreement_versions(id,org_id,driver_profile_id) ON DELETE RESTRICT,
 UNIQUE(job_id,run_id,capture_no)
);
ALTER TABLE driver_pay.assignment_captures ADD COLUMN IF NOT EXISTS invalidated boolean NOT NULL DEFAULT false;
ALTER TABLE driver_pay.assignment_captures ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON driver_pay.assignment_captures FROM PUBLIC,anon,authenticated,service_role;
DROP TRIGGER IF EXISTS assignment_captures_immutable ON driver_pay.assignment_captures;
CREATE TRIGGER assignment_captures_immutable BEFORE UPDATE OR DELETE ON driver_pay.assignment_captures FOR EACH ROW EXECUTE FUNCTION driver_pay.reject_agreement_mutation();
DROP TRIGGER IF EXISTS assignment_captures_no_truncate ON driver_pay.assignment_captures;
CREATE TRIGGER assignment_captures_no_truncate BEFORE TRUNCATE ON driver_pay.assignment_captures FOR EACH STATEMENT EXECUTE FUNCTION driver_pay.reject_agreement_mutation();
CREATE OR REPLACE FUNCTION driver_pay.capture_operational_assignment() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE cfg driver_pay.automation_settings%ROWTYPE; v uuid; c driver_pay.assignment_captures%ROWTYPE; prior driver_pay.assignment_captures%ROWTYPE; at_time timestamptz:=clock_timestamp();
BEGIN
 IF TG_OP='UPDATE' THEN
  IF ROW(NEW.org_id,NEW.driver_id,NEW.current_run_id) IS NOT DISTINCT FROM ROW(OLD.org_id,OLD.driver_id,OLD.current_run_id) THEN RETURN NEW; END IF;
 END IF;
 -- Invalidate a prior capture on any intervening assignment change,
 -- even if the next driver is not opted in or the job is unassigned.
 IF TG_OP='UPDATE' THEN
  SELECT * INTO prior FROM driver_pay.assignment_captures WHERE org_id=OLD.org_id AND job_id=OLD.id AND run_id=OLD.current_run_id ORDER BY capture_no DESC LIMIT 1;
  IF FOUND AND NOT prior.invalidated THEN
   INSERT INTO driver_pay.assignment_captures(org_id,job_id,run_id,driver_profile_id,agreement_version_id,captured_at,settings_id,capture_no,invalidated)
   VALUES(prior.org_id,prior.job_id,prior.run_id,prior.driver_profile_id,NULL,at_time,prior.settings_id,(SELECT coalesce(max(x.capture_no),0)+1 FROM driver_pay.assignment_captures x WHERE x.job_id=prior.job_id AND x.run_id=prior.run_id),true) RETURNING * INTO c;
   INSERT INTO driver_pay.audit_events(actor_user_id,actor_role,org_id,entity_type,entity_id,action,reason,new_values)
   VALUES(NULL,'system',c.org_id,'assignment_capture',c.id,'invalidated','Operational assignment changed',to_jsonb(c));
  END IF;
 END IF;
 IF NEW.driver_id IS NULL OR NEW.current_run_id IS NULL OR NEW.job_date IS NULL OR NEW.is_hidden OR NEW.is_test OR NEW.status NOT IN ('new','ready_for_pickup','assigned') THEN RETURN NEW; END IF;
 SELECT * INTO cfg FROM driver_pay.automation_settings WHERE org_id=NEW.org_id AND driver_profile_id=NEW.driver_id ORDER BY revision DESC LIMIT 1;
 IF NOT FOUND OR NOT cfg.enabled OR NOT EXISTS(SELECT 1 FROM driver_pay.settlement_cutoffs x WHERE x.org_id=NEW.org_id AND x.driver_profile_id=NEW.driver_id AND x.starts_on<=NEW.job_date) THEN RETURN NEW; END IF;
 -- The operational job row is already locked. Share-lock the profile as the
 -- agreement activation RPC uses an exclusive row lock on this identity.
 PERFORM 1 FROM public.driver_profiles d JOIN public.user_profiles u ON u.auth_user_id=d.user_id
 WHERE d.id=NEW.driver_id AND d.org_id=NEW.org_id AND d.is_active AND d.archived_at IS NULL AND u.org_id=NEW.org_id AND u.account_status='active' FOR SHARE OF d;
 IF NOT FOUND THEN RETURN NEW; END IF;
 v:=driver_pay.resolve_agreement_at(NEW.org_id,NEW.driver_id,at_time);
 INSERT INTO driver_pay.assignment_captures(org_id,job_id,run_id,driver_profile_id,agreement_version_id,captured_at,settings_id,capture_no)
 VALUES(NEW.org_id,NEW.id,NEW.current_run_id,NEW.driver_id,v,at_time,cfg.id,(SELECT coalesce(max(x.capture_no),0)+1 FROM driver_pay.assignment_captures x WHERE x.job_id=NEW.id AND x.run_id=NEW.current_run_id)) RETURNING * INTO c;
 INSERT INTO driver_pay.audit_events(actor_user_id,actor_role,org_id,entity_type,entity_id,action,reason,new_values)
 VALUES(NULL,'system',c.org_id,'assignment_capture',c.id,'captured','Opted-in operational assignment; no financial approval',to_jsonb(c));
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION driver_pay.capture_operational_assignment() FROM PUBLIC,anon,authenticated,service_role;
DROP TRIGGER IF EXISTS driver_pay_capture_assignment ON public.jobs;
CREATE TRIGGER driver_pay_capture_assignment AFTER INSERT OR UPDATE OF org_id,driver_id,current_run_id ON public.jobs FOR EACH ROW EXECUTE FUNCTION driver_pay.capture_operational_assignment();

CREATE OR REPLACE FUNCTION driver_pay.add_segment_assignment(p_segment_id uuid,p_org_id uuid,p_driver_id uuid,p_actor uuid,p_role text,p_reason text,p_request_id uuid)
RETURNS driver_pay.segment_assignments LANGUAGE plpgsql SET search_path='' AS $$
DECLARE previous driver_pay.segment_assignments%ROWTYPE; next_row driver_pay.segment_assignments%ROWTYPE; locked timestamptz:=transaction_timestamp(); version_id uuid; captured driver_pay.assignment_captures%ROWTYPE;
BEGIN
 PERFORM 1 FROM public.driver_profiles d JOIN public.user_profiles u ON u.auth_user_id=d.user_id WHERE d.id=p_driver_id AND d.org_id=p_org_id AND d.is_active AND d.archived_at IS NULL AND u.org_id=p_org_id AND u.account_status='active' FOR SHARE OF d;
 IF NOT FOUND THEN RAISE EXCEPTION 'DRIVER_PAY_DRIVER_NOT_FOUND_OR_INACTIVE' USING ERRCODE='42501'; END IF;
 SELECT * INTO previous FROM driver_pay.segment_assignments s WHERE s.segment_id=p_segment_id ORDER BY assignment_no DESC LIMIT 1;
 IF previous.driver_profile_id=p_driver_id AND previous.agreement_version_id IS NOT NULL THEN RAISE EXCEPTION 'DRIVER_PAY_EXISTING_RATE_LOCK' USING ERRCODE='22023'; END IF;
 -- Keep the verified rate at the primary operational assignment, even if
 -- another agreement became effective before staff planned the segment.
 -- An explicit prework resolution of a missing captured version is allowed.
 IF previous.id IS NULL OR previous.driver_profile_id IS DISTINCT FROM p_driver_id THEN
  SELECT c.* INTO captured FROM driver_pay.job_segments s JOIN public.jobs j ON j.id=s.job_id AND j.org_id=s.org_id AND j.current_run_id=s.run_id
  JOIN LATERAL(SELECT x.* FROM driver_pay.assignment_captures x WHERE x.org_id=s.org_id AND x.job_id=s.job_id AND x.run_id=s.run_id ORDER BY x.capture_no DESC LIMIT 1) c ON true
  WHERE s.id=p_segment_id AND s.org_id=p_org_id AND s.segment_no=1 AND j.driver_id=p_driver_id AND c.driver_profile_id=p_driver_id AND NOT c.invalidated;
 END IF;
 IF captured.id IS NOT NULL THEN version_id:=captured.agreement_version_id;locked:=captured.captured_at;
 ELSE version_id:=driver_pay.resolve_agreement_at(p_org_id,p_driver_id,locked); END IF;
 IF previous.driver_profile_id=p_driver_id AND version_id IS NULL THEN RAISE EXCEPTION 'DRIVER_PAY_MISSING_AGREEMENT' USING ERRCODE='22023'; END IF;
 INSERT INTO driver_pay.segment_assignments(segment_id,org_id,driver_profile_id,agreement_version_id,assignment_no,locked_at,assigned_by,reason,request_id)
 VALUES(p_segment_id,p_org_id,p_driver_id,version_id,coalesce(previous.assignment_no,0)+1,locked,p_actor,p_reason,p_request_id) RETURNING * INTO next_row;
 INSERT INTO driver_pay.audit_events(actor_user_id,actor_role,org_id,entity_type,entity_id,action,reason,old_values,new_values)
 VALUES(p_actor,p_role,p_org_id,'segment_assignment',next_row.id,CASE WHEN previous.id IS NULL THEN 'rate_locked' ELSE 'rebound_prework' END,p_reason,CASE WHEN previous.id IS NULL THEN NULL ELSE to_jsonb(previous) END,to_jsonb(next_row)||jsonb_build_object('assignment_capture_id',captured.id));
 RETURN next_row;
END $$;

CREATE OR REPLACE FUNCTION driver_pay.draft_candidate(p_org_id uuid,p_driver_id uuid,p_cycle text,p_start date) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path='' SET timezone='UTC' AS $$
DECLARE bounds jsonb; ending date; cutoff date; p driver_pay.settlement_periods%ROWTYPE; item jsonb; source_day date;
 included jsonb:='[]'; exceptions jsonb:='[]'; reconciliation jsonb; totals jsonb; snapshot jsonb; prior_draft boolean; reserved boolean;
BEGIN
 bounds:=driver_pay.period_bounds(p_cycle,p_start); ending:=(bounds->>'ends_before')::date;
 IF (bounds->>'ends_at')::timestamptz>now() THEN RAISE EXCEPTION 'DRIVER_PAY_PERIOD_NOT_CLOSED' USING ERRCODE='22023'; END IF;
 SELECT starts_on INTO cutoff FROM driver_pay.settlement_cutoffs WHERE org_id=p_org_id AND driver_profile_id=p_driver_id;
 IF NOT FOUND OR cutoff>=ending THEN RAISE EXCEPTION 'DRIVER_PAY_CUTOFF_REQUIRED' USING ERRCODE='22023'; END IF;
 SELECT * INTO p FROM driver_pay.settlement_periods x WHERE x.org_id=p_org_id AND x.driver_profile_id=p_driver_id AND x.cycle=p_cycle AND x.starts_on=p_start;
 IF EXISTS(SELECT 1 FROM driver_pay.settlement_periods x WHERE x.org_id=p_org_id AND x.driver_profile_id=p_driver_id AND x.id IS DISTINCT FROM p.id AND x.starts_on<ending AND p_start<x.ends_before) THEN
  RAISE EXCEPTION 'DRIVER_PAY_OVERLAPPING_PERIOD_REVIEW_REQUIRED' USING ERRCODE='22023';
 END IF;
 FOR item IN SELECT x FROM driver_pay.draft_sources(p_org_id,p_driver_id,ending) x ORDER BY x->>'source_date',x->>'kind',x->>'source_id' LOOP
  source_day:=(item->>'source_date')::date;
  IF (item->>'service_start')::date<cutoff THEN CONTINUE; END IF;
  IF item->>'eligibility'='approved_aggregate_source' THEN CONTINUE; END IF;
  SELECT EXISTS(SELECT 1 FROM driver_pay.settlement_periods q JOIN LATERAL
    (SELECT d.snapshot FROM driver_pay.settlement_drafts d WHERE d.period_id=q.id ORDER BY revision DESC LIMIT 1) latest ON true
    CROSS JOIN LATERAL jsonb_array_elements(latest.snapshot->'items') li
    WHERE q.org_id=p_org_id AND q.driver_profile_id=p_driver_id AND q.id IS DISTINCT FROM p.id AND li->>'kind'=item->>'kind' AND li->>'source_id'=item->>'source_id') INTO reserved;
  IF reserved THEN CONTINUE; END IF;
  -- Carry prior-period unallocated items forward only when an earlier draft
  -- exists and the source became approved after its first draft was made.
  -- A current draft can be refreshed; no settlement has been locked.
  IF source_day<p_start THEN
   SELECT EXISTS(SELECT 1 FROM driver_pay.settlement_periods q JOIN driver_pay.settlement_drafts d ON d.period_id=q.id
    WHERE q.org_id=p_org_id AND q.driver_profile_id=p_driver_id AND q.starts_on<=source_day AND q.ends_before>source_day AND q.ends_before<=p_start AND d.revision=1
    AND d.created_at<(item->>'approved_at')::timestamptz) INTO prior_draft;
   IF NOT prior_draft THEN
    exceptions:=exceptions||jsonb_build_array(item||jsonb_build_object('exception','earlier_period_review_required')); CONTINUE;
   END IF;
  END IF;
  IF item->>'cycle'<>p_cycle THEN exceptions:=exceptions||jsonb_build_array(item||jsonb_build_object('exception','agreement_cycle_review_required')); CONTINUE; END IF;
  IF item->>'eligibility'<>'payable' THEN exceptions:=exceptions||jsonb_build_array(item||jsonb_build_object('exception','source_held_or_superseded')); CONTINUE; END IF;
  included:=included||jsonb_build_array(item||jsonb_build_object('carried_forward',source_day<p_start));
 END LOOP;
 -- Current, unapproved work is surfaced but never counted.
 exceptions:=exceptions||coalesce((SELECT jsonb_agg(jsonb_build_object('kind','work','source_id',w.id,'source_date',w.work_date,'exception','evidence_approval_required') ORDER BY w.id)
  FROM driver_pay.work_records w WHERE w.org_id=p_org_id AND w.driver_profile_id=p_driver_id AND w.work_date>=greatest(cutoff,p_start) AND w.work_date<ending
  AND driver_pay.current_work_state(w)='current' AND NOT EXISTS(SELECT 1 FROM driver_pay.evidence_approvals a WHERE a.work_record_id=w.id)),'[]'::jsonb);
 exceptions:=exceptions||coalesce((SELECT jsonb_agg(x ORDER BY x->>'source_id') FROM driver_pay.draft_expense_exceptions(p_org_id,p_driver_id,greatest(cutoff,p_start),ending) x),'[]'::jsonb);
 exceptions:=exceptions||coalesce((SELECT jsonb_agg(jsonb_build_object('kind','job','source_id',j.id,'source_date',j.job_date,'exception','job_evidence_or_agreement_review_required') ORDER BY j.id)
  FROM public.jobs j WHERE j.org_id=p_org_id AND j.driver_id=p_driver_id AND j.current_run_id IS NOT NULL AND j.job_date>=greatest(cutoff,p_start) AND j.job_date<ending
  AND j.status IN ('delivery_complete','pod_ready','completed','aborted')
  AND NOT EXISTS(SELECT 1 FROM driver_pay.job_segments z JOIN driver_pay.work_records w ON w.segment_id=z.id JOIN driver_pay.evidence_approvals a ON a.work_record_id=w.id
   WHERE z.job_id=j.id AND z.run_id=j.current_run_id AND w.driver_profile_id=p_driver_id AND driver_pay.current_work_state(w)='current')),'[]'::jsonb);
 -- Split legs must not disappear just because the operational job has a
 -- different primary driver. A closed cycle must surface every current leg.
 exceptions:=exceptions||coalesce((SELECT jsonb_agg(jsonb_build_object('kind','segment','source_id',s.id,'source_date',j.job_date,'exception','split_leg_evidence_review_required') ORDER BY s.id)
 FROM driver_pay.job_segments s JOIN public.jobs j ON j.id=s.job_id AND j.org_id=s.org_id AND j.current_run_id=s.run_id
 JOIN LATERAL(SELECT x.driver_profile_id FROM driver_pay.segment_assignments x WHERE x.segment_id=s.id ORDER BY assignment_no DESC LIMIT 1) a ON true
 WHERE s.org_id=p_org_id AND a.driver_profile_id=p_driver_id AND j.driver_id IS DISTINCT FROM p_driver_id AND NOT j.is_hidden AND NOT j.is_test
 AND j.status IN ('delivery_complete','pod_ready','completed','aborted') AND j.job_date>=greatest(cutoff,p_start) AND j.job_date<ending
 AND NOT EXISTS(SELECT 1 FROM driver_pay.work_records w JOIN driver_pay.evidence_approvals e ON e.work_record_id=w.id WHERE w.segment_id=s.id AND w.driver_profile_id=p_driver_id AND driver_pay.current_work_state(w)='current')),'[]');
 -- A zero segment earning or a hybrid direct earning does not establish
 -- that its daily guarantee/retainer was reviewed. Never omit a due aggregate.
 exceptions:=exceptions||coalesce((SELECT jsonb_agg(jsonb_build_object('kind','aggregate','source_id',w.id,'source_date',w.work_date,'exception','aggregate_entitlement_review_required') ORDER BY w.id,k.kind)
 FROM driver_pay.work_records w JOIN driver_pay.evidence_approvals a ON a.work_record_id=w.id JOIN driver_pay.agreement_versions v ON v.id=w.agreement_version_id
 CROSS JOIN LATERAL(SELECT DISTINCT CASE WHEN r->>'kind'='retainer' THEN 'retainer' ELSE 'day' END kind FROM jsonb_array_elements(v.rules->'components') r
 WHERE r->>'kind' IN ('per_day','daily_guarantee','retainer') AND (r->>'kind'<>'retainer' OR (CASE r->>'unit' WHEN 'week' THEN date_trunc('week',w.work_date)+interval '7 days' WHEN 'month' THEN date_trunc('month',w.work_date)+interval '1 month' ELSE w.work_date+1 END)::date<=ending)) k
 WHERE w.org_id=p_org_id AND w.driver_profile_id=p_driver_id AND w.event='segment' AND w.work_date>=cutoff AND w.work_date<ending AND driver_pay.current_work_state(w)='current'
 AND NOT EXISTS(SELECT 1 FROM driver_pay.earning_events e WHERE e.org_id=p_org_id AND e.driver_profile_id=p_driver_id AND e.event_kind=k.kind AND e.source_manifest->'work_sources' @> jsonb_build_array(jsonb_build_object('work_record_id',w.id)) AND driver_pay.earning_state(e)='payable')),'[]');
 SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY currency,currency_exponent),'[]') INTO totals FROM (
  SELECT x->>'currency' AS currency,(x->>'currency_exponent')::int AS currency_exponent,
   sum((x->>'net_minor')::numeric)::text AS net_minor,sum((x->>'vat_minor')::numeric)::text AS vat_minor,sum((x->>'gross_minor')::numeric)::text AS gross_minor
  FROM jsonb_array_elements(included) x GROUP BY 1,2) t;
 -- Preserve a proposed reversal for items removed from any prior draft.
 -- This is a draft reconciliation entry only, NEVER an earning or cash
 -- transaction. Locked-settlement balancing entries require Batch 02's
 -- authoritative allocation and lock ledger. Stable across repeated refreshes.
 SELECT coalesce(jsonb_agg(jsonb_build_object('kind',old_item->>'kind','source_id',old_item->>'source_id',
  'currency',old_item->>'currency','currency_exponent',old_item->'currency_exponent',
  'gross_minor',(-(old_item->>'gross_minor')::numeric)::text,'original_draft_id',original_id,
  'state','draft_removal_review') ORDER BY old_item->>'kind',old_item->>'source_id'),'[]') INTO reconciliation
 FROM (SELECT DISTINCT ON (li->>'kind',li->>'source_id') li AS old_item,d.id AS original_id
       FROM driver_pay.settlement_drafts d CROSS JOIN LATERAL jsonb_array_elements(d.snapshot->'items') li
       WHERE d.period_id=p.id AND NOT EXISTS(SELECT 1 FROM jsonb_array_elements(included) fresh WHERE fresh->>'kind'=li->>'kind' AND fresh->>'source_id'=li->>'source_id')
       ORDER BY li->>'kind',li->>'source_id',d.revision DESC) removed;
 snapshot:=jsonb_build_object('period',bounds,'cutoff',cutoff,'driver_profile_id',p_driver_id,'items',included,'exceptions',exceptions,'totals',totals,'reconciliation',reconciliation);
 RETURN snapshot||jsonb_build_object('fingerprint',driver_pay.pay_hash(snapshot));
END $$;

REVOKE ALL ON FUNCTION driver_pay.add_segment_assignment(uuid,uuid,uuid,uuid,text,text,uuid),driver_pay.draft_candidate(uuid,uuid,text,date) FROM PUBLIC,anon,authenticated,service_role;
