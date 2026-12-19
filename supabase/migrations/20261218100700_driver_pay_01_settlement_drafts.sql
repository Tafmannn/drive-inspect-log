-- Batch 01 part 4: immutable, reviewable draft snapshots only.
-- No approval, lock, payment allocation, scheduler, or historical backfill.
INSERT INTO public.permissions_catalog(key,label,category,description,is_sensitive,created_at) VALUES
 ('driver_pay.settlements.view','View settlement drafts','driver_pay','View private draft snapshots and exceptions',true,now()),
 ('driver_pay.settlements.prepare','Prepare settlement drafts','driver_pay','Generate and refresh closed period draft snapshots',true,now()),
 ('driver_pay.settlements.cutoff','Configure pilot cutoff','driver_pay','Super-admin only; explicit driver-specific future cutoff',true,now())
 ON CONFLICT(key) DO NOTHING;
INSERT INTO public.role_permission_templates(role,permission_key,is_allowed,created_at)
SELECT r.role,k.permission_key,r.role='super_admin' OR (r.role='admin' AND k.permission_key<>'driver_pay.settlements.cutoff'),now()
FROM (VALUES('admin'),('super_admin'),('driver')) r(role)
CROSS JOIN (VALUES('driver_pay.settlements.view'),('driver_pay.settlements.prepare'),('driver_pay.settlements.cutoff')) k(permission_key)
ON CONFLICT DO NOTHING;

CREATE TABLE IF NOT EXISTS driver_pay.settlement_cutoffs (
 org_id uuid NOT NULL, driver_profile_id uuid NOT NULL REFERENCES public.driver_profiles(id) ON DELETE RESTRICT,
 starts_on date NOT NULL CHECK(isfinite(starts_on)), verified_reference text NOT NULL CHECK(length(btrim(verified_reference)) BETWEEN 1 AND 500),
 reason text NOT NULL CHECK(length(btrim(reason)) BETWEEN 1 AND 1000), created_by uuid NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), request_id uuid NOT NULL,
 PRIMARY KEY(org_id,driver_profile_id), UNIQUE(org_id,request_id)
);
CREATE TABLE IF NOT EXISTS driver_pay.settlement_periods (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), org_id uuid NOT NULL, driver_profile_id uuid NOT NULL,
 cycle text NOT NULL CHECK(cycle IN ('weekly','monthly')), starts_on date NOT NULL, ends_before date NOT NULL,
 starts_at timestamptz NOT NULL, ends_at timestamptz NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(), created_by uuid NOT NULL,
 FOREIGN KEY(org_id,driver_profile_id) REFERENCES driver_pay.settlement_cutoffs(org_id,driver_profile_id) ON DELETE RESTRICT,
 CHECK(isfinite(starts_on) AND isfinite(ends_before) AND ends_before>starts_on AND ends_at>starts_at),
 UNIQUE(org_id,driver_profile_id,cycle,starts_on), UNIQUE(id,org_id)
);
CREATE TABLE IF NOT EXISTS driver_pay.settlement_drafts (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), org_id uuid NOT NULL, period_id uuid NOT NULL,
 revision integer NOT NULL CHECK(revision>0), fingerprint text NOT NULL CHECK(fingerprint ~ '^[a-f0-9]{64}$'),
 snapshot jsonb NOT NULL CHECK(jsonb_typeof(snapshot)='object'), reason text NOT NULL CHECK(length(btrim(reason)) BETWEEN 1 AND 1000),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(), created_by uuid NOT NULL, request_id uuid NOT NULL,
 FOREIGN KEY(period_id,org_id) REFERENCES driver_pay.settlement_periods(id,org_id) ON DELETE RESTRICT,
 UNIQUE(period_id,revision), UNIQUE(org_id,request_id), UNIQUE(id,org_id)
);
CREATE INDEX IF NOT EXISTS settlement_period_driver_idx ON driver_pay.settlement_periods(org_id,driver_profile_id,starts_on,ends_before);
ALTER TABLE driver_pay.settlement_cutoffs ENABLE ROW LEVEL SECURITY;
ALTER TABLE driver_pay.settlement_periods ENABLE ROW LEVEL SECURITY;
ALTER TABLE driver_pay.settlement_drafts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON driver_pay.settlement_cutoffs,driver_pay.settlement_periods,driver_pay.settlement_drafts FROM PUBLIC,anon,authenticated,service_role;
DROP TRIGGER IF EXISTS settlement_cutoffs_immutable ON driver_pay.settlement_cutoffs;
CREATE TRIGGER settlement_cutoffs_immutable BEFORE UPDATE OR DELETE ON driver_pay.settlement_cutoffs FOR EACH ROW EXECUTE FUNCTION driver_pay.reject_agreement_mutation();
DROP TRIGGER IF EXISTS settlement_cutoffs_no_truncate ON driver_pay.settlement_cutoffs;
CREATE TRIGGER settlement_cutoffs_no_truncate BEFORE TRUNCATE ON driver_pay.settlement_cutoffs FOR EACH STATEMENT EXECUTE FUNCTION driver_pay.reject_agreement_mutation();
DROP TRIGGER IF EXISTS settlement_periods_immutable ON driver_pay.settlement_periods;
CREATE TRIGGER settlement_periods_immutable BEFORE UPDATE OR DELETE ON driver_pay.settlement_periods FOR EACH ROW EXECUTE FUNCTION driver_pay.reject_agreement_mutation();
DROP TRIGGER IF EXISTS settlement_periods_no_truncate ON driver_pay.settlement_periods;
CREATE TRIGGER settlement_periods_no_truncate BEFORE TRUNCATE ON driver_pay.settlement_periods FOR EACH STATEMENT EXECUTE FUNCTION driver_pay.reject_agreement_mutation();
DROP TRIGGER IF EXISTS settlement_drafts_immutable ON driver_pay.settlement_drafts;
CREATE TRIGGER settlement_drafts_immutable BEFORE UPDATE OR DELETE ON driver_pay.settlement_drafts FOR EACH ROW EXECUTE FUNCTION driver_pay.reject_agreement_mutation();
DROP TRIGGER IF EXISTS settlement_drafts_no_truncate ON driver_pay.settlement_drafts;
CREATE TRIGGER settlement_drafts_no_truncate BEFORE TRUNCATE ON driver_pay.settlement_drafts FOR EACH STATEMENT EXECUTE FUNCTION driver_pay.reject_agreement_mutation();

CREATE OR REPLACE FUNCTION public.driver_pay_set_pilot_cutoff(p_org_id uuid,p_driver_profile_id uuid,p_starts_on date,p_verified_reference text,p_reason text,p_request_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE a record; c driver_pay.settlement_cutoffs%ROWTYPE;
BEGIN
 SELECT * INTO a FROM driver_pay.require_agreement_org(p_org_id,'driver_pay.settlements.cutoff');
 IF a.role<>'super_admin' THEN RAISE EXCEPTION 'DRIVER_PAY_SUPER_ADMIN_ONLY' USING ERRCODE='42501'; END IF;
 IF p_request_id IS NULL OR p_verified_reference IS NULL OR length(btrim(p_verified_reference)) NOT BETWEEN 1 AND 500 OR p_reason IS NULL OR length(btrim(p_reason)) NOT BETWEEN 1 AND 1000 OR p_starts_on IS NULL OR NOT isfinite(p_starts_on) THEN RAISE EXCEPTION 'DRIVER_PAY_INVALID_CUTOFF' USING ERRCODE='22023'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.driver_profiles x WHERE x.id=p_driver_profile_id AND x.org_id=p_org_id) THEN RAISE EXCEPTION 'DRIVER_PAY_DRIVER_NOT_FOUND' USING ERRCODE='42501'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(p_org_id::text||':driver:'||p_driver_profile_id::text,0));
 SELECT * INTO c FROM driver_pay.settlement_cutoffs x WHERE x.org_id=p_org_id AND x.request_id=p_request_id;
 IF FOUND THEN
  IF ROW(c.driver_profile_id,c.starts_on,c.verified_reference,c.reason) IS DISTINCT FROM ROW(p_driver_profile_id,p_starts_on,btrim(p_verified_reference),btrim(p_reason)) THEN RAISE EXCEPTION 'DRIVER_PAY_REQUEST_CONFLICT' USING ERRCODE='23505'; END IF;
  RETURN to_jsonb(c);
 END IF;
 IF p_starts_on<(now() AT TIME ZONE 'Europe/London')::date THEN RAISE EXCEPTION 'DRIVER_PAY_NO_HISTORICAL_CUTOFF' USING ERRCODE='22023'; END IF;
 INSERT INTO driver_pay.settlement_cutoffs(org_id,driver_profile_id,starts_on,verified_reference,reason,created_by,request_id)
 VALUES(p_org_id,p_driver_profile_id,p_starts_on,btrim(p_verified_reference),btrim(p_reason),a.user_id,p_request_id) RETURNING * INTO c;
 INSERT INTO driver_pay.audit_events(actor_user_id,actor_role,org_id,entity_type,entity_id,action,reason,new_values) VALUES(a.user_id,a.role,p_org_id,'settlement_cutoff',p_driver_profile_id,'configured',c.reason,to_jsonb(c));
 RETURN to_jsonb(c);
END $$;

CREATE OR REPLACE FUNCTION driver_pay.period_bounds(p_cycle text,p_start date) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE SET search_path='' SET timezone='UTC' AS $$
DECLARE e date;
BEGIN
 IF p_start IS NULL OR NOT isfinite(p_start) OR p_cycle IS NULL OR p_cycle NOT IN ('weekly','monthly') OR
 (p_cycle='weekly' AND extract(isodow FROM p_start)<>1) OR (p_cycle='monthly' AND extract(day FROM p_start)<>1) THEN RAISE EXCEPTION 'DRIVER_PAY_INVALID_PERIOD' USING ERRCODE='22023'; END IF;
 e:=CASE WHEN p_cycle='weekly' THEN p_start+7 ELSE (p_start+interval '1 month')::date END;
 RETURN jsonb_build_object('starts_on',p_start,'ends_before',e,'starts_at',p_start::timestamp AT TIME ZONE 'Europe/London','ends_at',e::timestamp AT TIME ZONE 'Europe/London','cycle',p_cycle);
END $$;

-- Extension point for part 5: returns approved reimbursements with the same
-- normalized source shape; no expense is included until explicit approval.
-- Separate name permits replacing the helper without changing a stored draft.
DO $guard$ BEGIN
 IF to_regclass('driver_pay.expense_approvals') IS NULL THEN
  EXECUTE $definition$CREATE OR REPLACE FUNCTION driver_pay.draft_expense_sources(p_org_id uuid,p_driver_id uuid,p_end date) RETURNS SETOF jsonb
   LANGUAGE sql STABLE SET search_path='' AS $$ SELECT NULL::jsonb WHERE false $$$definition$;
  EXECUTE $definition$CREATE OR REPLACE FUNCTION driver_pay.draft_expense_exceptions(p_org_id uuid,p_driver_id uuid,p_start date,p_end date) RETURNS SETOF jsonb
   LANGUAGE sql STABLE SET search_path='' AS $$ SELECT NULL::jsonb WHERE false $$$definition$;
 END IF;
END $guard$;

CREATE OR REPLACE FUNCTION driver_pay.draft_sources(p_org_id uuid,p_driver_id uuid,p_end date) RETURNS SETOF jsonb
LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT jsonb_build_object('kind','earning','source_id',e.id,'source_date',e.period_end,'service_start',e.period_start,
  'approved_at',e.created_at,'cycle',v.settlement_cycle,'currency',e.currency,'currency_exponent',e.currency_exponent,
  'net_minor',e.net_minor::text,'vat_minor',e.vat_minor::text,'gross_minor',e.gross_minor::text,'eligibility',driver_pay.earning_state(e),'event_kind',e.event_kind)
 FROM driver_pay.earning_events e JOIN driver_pay.agreement_versions v ON v.id=e.agreement_version_id AND v.org_id=e.org_id
 WHERE e.org_id=p_org_id AND e.driver_profile_id=p_driver_id AND e.period_end<p_end
 UNION ALL SELECT driver_pay.draft_expense_sources(p_org_id,p_driver_id,p_end)
$$;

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

CREATE OR REPLACE FUNCTION public.driver_pay_review_settlement_draft(p_org_id uuid,p_driver_profile_id uuid,p_cycle text,p_starts_on date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
BEGIN
 PERFORM driver_pay.require_agreement_org(p_org_id,'driver_pay.settlements.view');
 RETURN driver_pay.draft_candidate(p_org_id,p_driver_profile_id,p_cycle,p_starts_on);
END $$;
CREATE OR REPLACE FUNCTION public.driver_pay_prepare_settlement_draft(p_org_id uuid,p_driver_profile_id uuid,p_cycle text,p_starts_on date,p_fingerprint text,p_reason text,p_request_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE a record; m jsonb; p driver_pay.settlement_periods%ROWTYPE; d driver_pay.settlement_drafts%ROWTYPE; previous driver_pay.settlement_drafts%ROWTYPE;
BEGIN
 SELECT * INTO a FROM driver_pay.require_agreement_org(p_org_id,'driver_pay.settlements.prepare');
 IF p_request_id IS NULL OR p_driver_profile_id IS NULL OR p_reason IS NULL OR length(btrim(p_reason)) NOT BETWEEN 1 AND 1000 THEN RAISE EXCEPTION 'DRIVER_PAY_REQUEST_AND_REASON_REQUIRED' USING ERRCODE='22023'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(p_org_id::text||':driver:'||p_driver_profile_id::text,0));
 PERFORM pg_advisory_xact_lock(hashtextextended(p_org_id::text||':draft:'||p_request_id::text,0));
 SELECT * INTO d FROM driver_pay.settlement_drafts x WHERE x.org_id=p_org_id AND x.request_id=p_request_id;
 IF FOUND THEN
  SELECT * INTO p FROM driver_pay.settlement_periods x WHERE x.id=d.period_id;
  IF ROW(p.driver_profile_id,p.cycle,p.starts_on,d.fingerprint,d.reason) IS DISTINCT FROM ROW(p_driver_profile_id,p_cycle,p_starts_on,p_fingerprint,btrim(p_reason)) THEN RAISE EXCEPTION 'DRIVER_PAY_REQUEST_CONFLICT' USING ERRCODE='23505'; END IF;
  RETURN to_jsonb(d);
 END IF;
 m:=driver_pay.draft_candidate(p_org_id,p_driver_profile_id,p_cycle,p_starts_on);
 IF m->>'fingerprint' IS DISTINCT FROM p_fingerprint THEN RAISE EXCEPTION 'DRIVER_PAY_DRAFT_SOURCE_CHANGED' USING ERRCODE='22023'; END IF;
 SELECT * INTO p FROM driver_pay.settlement_periods x WHERE x.org_id=p_org_id AND x.driver_profile_id=p_driver_profile_id AND x.cycle=p_cycle AND x.starts_on=p_starts_on;
 IF NOT FOUND THEN
  INSERT INTO driver_pay.settlement_periods(org_id,driver_profile_id,cycle,starts_on,ends_before,starts_at,ends_at,created_by)
  VALUES(p_org_id,p_driver_profile_id,p_cycle,p_starts_on,(m->'period'->>'ends_before')::date,(m->'period'->>'starts_at')::timestamptz,(m->'period'->>'ends_at')::timestamptz,a.user_id) RETURNING * INTO p;
 END IF;
 SELECT * INTO previous FROM driver_pay.settlement_drafts x WHERE x.period_id=p.id ORDER BY revision DESC LIMIT 1;
 -- A changed source creates a new snapshot. A different request for an
 -- unchanged source is rejected; every successful request has its own key.
 IF previous.fingerprint=m->>'fingerprint' THEN RAISE EXCEPTION 'DRIVER_PAY_DRAFT_UNCHANGED' USING ERRCODE='23505'; END IF;
 INSERT INTO driver_pay.settlement_drafts(org_id,period_id,revision,fingerprint,snapshot,reason,created_by,request_id)
 VALUES(p_org_id,p.id,coalesce(previous.revision,0)+1,p_fingerprint,m,btrim(p_reason),a.user_id,p_request_id) RETURNING * INTO d;
 INSERT INTO driver_pay.audit_events(actor_user_id,actor_role,org_id,entity_type,entity_id,action,reason,old_values,new_values)
 VALUES(a.user_id,a.role,p_org_id,'settlement_draft',d.id,'prepared',d.reason,CASE WHEN previous.id IS NULL THEN NULL ELSE to_jsonb(previous) END,to_jsonb(d));
 RETURN to_jsonb(d);
END $$;
CREATE OR REPLACE FUNCTION public.driver_pay_list_settlement_drafts(p_org_id uuid,p_driver_profile_id uuid DEFAULT NULL) RETURNS SETOF jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
BEGIN
 PERFORM driver_pay.require_agreement_org(p_org_id,'driver_pay.settlements.view');
 RETURN QUERY SELECT to_jsonb(d)||jsonb_build_object('period',to_jsonb(p),'status','draft','latest',d.revision=(SELECT max(x.revision) FROM driver_pay.settlement_drafts x WHERE x.period_id=p.id))
 FROM driver_pay.settlement_drafts d JOIN driver_pay.settlement_periods p ON p.id=d.period_id AND p.org_id=d.org_id
 WHERE d.org_id=p_org_id AND (p_driver_profile_id IS NULL OR p.driver_profile_id=p_driver_profile_id) ORDER BY p.starts_on DESC,d.revision DESC,d.id;
END $$;
REVOKE ALL ON FUNCTION driver_pay.period_bounds(text,date),driver_pay.draft_expense_sources(uuid,uuid,date),driver_pay.draft_expense_exceptions(uuid,uuid,date,date),driver_pay.draft_sources(uuid,uuid,date),driver_pay.draft_candidate(uuid,uuid,text,date),
 public.driver_pay_set_pilot_cutoff(uuid,uuid,date,text,text,uuid),public.driver_pay_review_settlement_draft(uuid,uuid,text,date),public.driver_pay_prepare_settlement_draft(uuid,uuid,text,date,text,text,uuid),public.driver_pay_list_settlement_drafts(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.driver_pay_set_pilot_cutoff(uuid,uuid,date,text,text,uuid),public.driver_pay_review_settlement_draft(uuid,uuid,text,date),public.driver_pay_prepare_settlement_draft(uuid,uuid,text,date,text,text,uuid),public.driver_pay_list_settlement_drafts(uuid,uuid) TO authenticated;
