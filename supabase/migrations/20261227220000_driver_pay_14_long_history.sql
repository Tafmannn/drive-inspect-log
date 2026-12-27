-- Driver Pay 14: pay screens and automatic drafts that stay quick as history grows
-- (owner request, 27 Dec 2026).
--
-- Measured with 200 drivers and six months of paid work: the to-do list took 79 seconds and
-- could not load, the month could not be closed, one driver's draft took 2.4 seconds and kept
-- growing, and profitability refused more than 2,000 jobs.
--
--  * To-do list: anything owed, unpaid or on hold is still checked live. Fully paid pay, and
--    work already in it, uses its last background check, repeated every two hours. If that check
--    falls more than a day behind, the list says so. Paying, locking and correcting still check
--    live and never use a stored result.
--  * Jobs waiting for review: the same checks, and one page at a time. It took 21 seconds.
--  * Month-end close: fully paid settlements use a background check made in the last three hours.
--    Everything else is checked live. Before, it re-checked every settlement ever made.
--  * Drafts: settled pay is left out before its evidence is checked, not after.
--  * Jobs for some dates are found by index instead of reading every job.
--  * Duplicate receipts are found by index instead of reading every claim.
--  * Profitability checks each piece of evidence once and accepts up to 10,000 jobs.
--  * Automatic drafts: every driver who is due in one hourly run, each in its own transaction,
--    instead of 20 an hour.
--
-- Unchanged: every rule, amount, hold and fingerprint.
-- Forward-only. Rollback: supabase/rollback/20261227220000_driver_pay_14_long_history.down.sql

CREATE INDEX IF NOT EXISTS work_records_job_idx ON driver_pay.work_records(job_id);
CREATE INDEX IF NOT EXISTS jobs_org_job_date_idx ON public.jobs(org_id,job_date);
CREATE INDEX IF NOT EXISTS inspections_org_inspected_idx ON public.inspections(org_id,inspected_at) WHERE archived_at IS NULL;
CREATE INDEX IF NOT EXISTS job_aborts_org_confirmed_idx ON public.job_aborts(org_id,confirmed_at);
CREATE INDEX IF NOT EXISTS expense_approvals_receipts_idx ON driver_pay.expense_approvals USING gin((manifest->'receipts') jsonb_path_ops);

-- The last background check of settled work. Internal: read by the to-do list and the month-end close.
CREATE TABLE IF NOT EXISTS driver_pay.evidence_checks(
 org_id uuid NOT NULL REFERENCES public.organisations(id) ON DELETE CASCADE,
 kind text NOT NULL CHECK(kind IN ('settlement','segment')),
 source_id uuid NOT NULL,
 clear boolean NOT NULL,
 checked_at timestamptz NOT NULL,
 PRIMARY KEY(kind,source_id)
);
CREATE INDEX IF NOT EXISTS evidence_checks_org_checked_idx ON driver_pay.evidence_checks(org_id,checked_at);
CREATE INDEX IF NOT EXISTS evidence_checks_checked_idx ON driver_pay.evidence_checks(checked_at);
ALTER TABLE driver_pay.evidence_checks ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON driver_pay.evidence_checks FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION driver_pay.touched_jobs(p_org uuid, p_from date, p_to date)
 RETURNS SETOF uuid
 LANGUAGE sql
 STABLE ROWS 2000
 SET search_path TO ''
AS $function$
 -- Every job with anything on these London dates, by index. Callers apply their own exact rule to it.
 WITH span AS (SELECT p_from::timestamp AT TIME ZONE 'Europe/London' first_at,(p_to+1)::timestamp AT TIME ZONE 'Europe/London' end_at)
 SELECT j.id FROM public.jobs j WHERE j.org_id=p_org AND j.job_date BETWEEN p_from AND p_to
 UNION SELECT j.id FROM public.jobs j,span WHERE j.org_id=p_org AND j.completed_at>=first_at AND j.completed_at<end_at
 UNION SELECT i.job_id FROM public.inspections i,span WHERE i.org_id=p_org AND i.archived_at IS NULL AND i.inspected_at>=first_at AND i.inspected_at<end_at
 UNION SELECT b.job_id FROM public.job_aborts b,span WHERE b.org_id=p_org AND b.reopened_at IS NULL AND b.confirmed_at>=first_at AND b.confirmed_at<end_at
 UNION SELECT d.job_id FROM public.evidence_items d,span WHERE d.org_id=p_org AND d.archived_at IS NULL AND d.category='document' AND d.captured_at>=first_at AND d.captured_at<end_at
$function$;

CREATE OR REPLACE FUNCTION driver_pay.aggregate_candidate(p_org_id uuid, p_driver_id uuid, p_kind text, p_start date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
DECLARE finish date; today date:=(now() AT TIME ZONE 'Europe/London')::date; source jsonb; w driver_pay.work_records%ROWTYPE; v driver_pay.agreement_versions%ROWTYPE;
 e driver_pay.earning_events%ROWTYPE; chosen_version uuid; chosen_client jsonb; chosen_vehicle jsonb; scoped boolean; base numeric:=0; count_rows int:=0;
 ctx jsonb; source_rows jsonb:='[]'::jsonb; target_kinds text[]; state text;
 versions uuid[]:='{}'; mismatch boolean:=false; any_scoped boolean:=false; missing boolean; unpriced boolean;
BEGIN
 IF p_start IS NULL OR NOT isfinite(p_start) OR p_kind IS NULL OR p_kind NOT IN ('day','week','month') THEN RAISE EXCEPTION 'DRIVER_PAY_INVALID_AGGREGATE_PERIOD' USING ERRCODE='22023'; END IF;
 finish:=CASE p_kind WHEN 'day' THEN p_start WHEN 'week' THEN p_start+6 ELSE (p_start+INTERVAL '1 month -1 day')::date END;
 IF (p_kind='week' AND extract(isodow FROM p_start)<>1) OR (p_kind='month' AND extract(day FROM p_start)<>1) OR finish>=today THEN RAISE EXCEPTION 'DRIVER_PAY_AGGREGATE_PERIOD_NOT_CLOSED' USING ERRCODE='22023'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.driver_profiles x WHERE x.id=p_driver_id AND x.org_id=p_org_id) THEN RAISE EXCEPTION 'DRIVER_PAY_DRIVER_NOT_FOUND' USING ERRCODE='42501'; END IF;
 -- Include scheduled jobs, actual delivery and abort dates, and existing work
 -- records. Do not let missing segment planning silently remove an earning.
 -- A job already paid outside Axentra may have been marked without an amount.
 SELECT coalesce(bool_or(NOT q.outside),false),coalesce(bool_or(q.outside),false) INTO missing,unpriced FROM (
  SELECT j.status IN ('delivery_complete','pod_ready','completed','aborted') AND EXISTS(SELECT 1 FROM driver_pay.job_segments z WHERE z.job_id=j.id AND z.run_id=j.current_run_id)
   AND NOT EXISTS(SELECT 1 FROM driver_pay.job_segments z WHERE z.job_id=j.id AND z.run_id=j.current_run_id AND NOT driver_pay.paid_outside(z.id,p_driver_id)) outside
  FROM public.jobs j WHERE j.org_id=p_org_id
   -- Only jobs with something in this period can match below, so history does not slow it down.
   AND j.id=ANY(ARRAY(SELECT driver_pay.touched_jobs(p_org_id,p_start,finish)))
   AND (j.driver_id=p_driver_id OR EXISTS(
   SELECT 1 FROM driver_pay.job_segments z JOIN LATERAL (SELECT x.driver_profile_id FROM driver_pay.segment_assignments x WHERE x.segment_id=z.id ORDER BY x.assignment_no DESC LIMIT 1) la ON true
   WHERE z.job_id=j.id AND z.run_id=j.current_run_id AND la.driver_profile_id=p_driver_id))
   AND j.status NOT IN ('draft','incomplete','cancelled','failed')
   AND (j.job_date BETWEEN p_start AND finish OR
    EXISTS(SELECT 1 FROM public.inspections i WHERE i.job_id=j.id AND i.org_id=p_org_id AND i.run_id=j.current_run_id AND i.archived_at IS NULL AND (i.inspected_at AT TIME ZONE 'Europe/London')::date BETWEEN p_start AND finish) OR
    EXISTS(SELECT 1 FROM public.job_aborts b WHERE b.job_id=j.id AND b.org_id=p_org_id AND b.run_id=j.current_run_id AND b.reopened_at IS NULL AND (b.confirmed_at AT TIME ZONE 'Europe/London')::date BETWEEN p_start AND finish) OR
    EXISTS(SELECT 1 FROM public.evidence_items i JOIN public.driver_profiles dp ON dp.user_id=i.captured_by AND dp.org_id=p_org_id
      WHERE i.job_id=j.id AND i.org_id=p_org_id AND i.run_id=j.current_run_id AND i.archived_at IS NULL AND i.category='document'
        AND dp.id=p_driver_id AND (i.captured_at AT TIME ZONE 'Europe/London')::date BETWEEN p_start AND finish))
   AND (NOT EXISTS(SELECT 1 FROM driver_pay.job_segments z WHERE z.job_id=j.id AND z.run_id=j.current_run_id)
    OR EXISTS(SELECT 1 FROM driver_pay.job_segments z JOIN LATERAL (SELECT x.driver_profile_id FROM driver_pay.segment_assignments x WHERE x.segment_id=z.id ORDER BY x.assignment_no DESC LIMIT 1) la ON true
       WHERE z.job_id=j.id AND z.run_id=j.current_run_id AND la.driver_profile_id=p_driver_id
       AND NOT EXISTS(SELECT 1 FROM driver_pay.work_records x JOIN driver_pay.evidence_approvals a ON a.work_record_id=x.id JOIN driver_pay.earning_events y ON y.approval_id=a.id WHERE x.segment_id=z.id AND x.org_id=p_org_id AND x.driver_profile_id=p_driver_id AND driver_pay.current_work_state(x)='current')))
 ) q;
 IF missing THEN RAISE EXCEPTION 'DRIVER_PAY_AGGREGATE_INCOMPLETE_WORK' USING ERRCODE='22023'; END IF;
 target_kinds:=CASE WHEN p_kind='day' THEN ARRAY['per_day','daily_guarantee'] ELSE ARRAY['retainer'] END;
 FOR w IN SELECT x.* FROM driver_pay.work_records x WHERE x.org_id=p_org_id AND x.driver_profile_id=p_driver_id AND x.work_date BETWEEN p_start AND finish AND x.event='segment'
  AND NOT EXISTS(SELECT 1 FROM driver_pay.work_records y WHERE y.segment_id=x.segment_id AND y.record_no>x.record_no) ORDER BY x.id LOOP
  state:=driver_pay.current_work_state(w);
  IF state='superseded' THEN CONTINUE; END IF;
  IF NOT EXISTS(SELECT 1 FROM driver_pay.evidence_approvals a WHERE a.work_record_id=w.id AND a.org_id=p_org_id) AND driver_pay.paid_outside(w.segment_id,p_driver_id) THEN unpriced:=true; CONTINUE; END IF;
  IF state<>'current' THEN RAISE EXCEPTION 'DRIVER_PAY_AGGREGATE_SOURCE_HELD' USING ERRCODE='22023'; END IF;
  SELECT y.* INTO e FROM driver_pay.evidence_approvals a JOIN driver_pay.earning_events y ON y.approval_id=a.id WHERE a.work_record_id=w.id AND a.org_id=p_org_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'DRIVER_PAY_AGGREGATE_INCOMPLETE_WORK' USING ERRCODE='22023'; END IF;
  SELECT * INTO v FROM driver_pay.agreement_versions x WHERE x.id=w.agreement_version_id;
  IF count_rows=0 THEN chosen_client:=w.calculation_context->'client_id';chosen_vehicle:=w.calculation_context->'vehicle_type'; END IF;
  IF NOT v.id=ANY(versions) THEN versions:=versions||v.id; END IF;
  mismatch:=mismatch OR chosen_client IS DISTINCT FROM w.calculation_context->'client_id' OR chosen_vehicle IS DISTINCT FROM w.calculation_context->'vehicle_type';
  scoped:=EXISTS(SELECT 1 FROM jsonb_array_elements(v.rules->'components') c WHERE c->>'kind'=ANY(target_kinds) AND (c ? 'client_id' OR c ? 'vehicle_type'));
  any_scoped:=any_scoped OR scoped;
  IF any_scoped AND mismatch THEN RAISE EXCEPTION 'DRIVER_PAY_AGGREGATE_MIXED_SCOPE' USING ERRCODE='22023'; END IF;
  SELECT base+coalesce(sum((c->>'amount_minor')::numeric),0) INTO base FROM jsonb_array_elements(e.calculation_result->'lines') c WHERE c->>'kind' IN ('per_mile','per_job','hourly','minimum_job');
  source_rows:=source_rows||jsonb_build_object('work_record_id',w.id,'earning_id',e.id,'evidence_fingerprint',w.evidence_fingerprint);
  count_rows:=count_rows+1;
 END LOOP;
 IF count_rows=0 THEN RAISE EXCEPTION 'DRIVER_PAY_AGGREGATE_NO_APPROVED_SERVICE' USING ERRCODE='22023'; END IF;
 -- One agreement: that one. Jobs planned under different agreements: the day or
 -- period is still paid once, on the agreement in force when it began.
 IF cardinality(versions)=1 THEN chosen_version:=versions[1]; ELSE chosen_version:=driver_pay.period_agreement(p_org_id,versions,p_kind,p_start); END IF;
 SELECT * INTO v FROM driver_pay.agreement_versions x WHERE x.id=chosen_version;
 IF NOT EXISTS(SELECT 1 FROM jsonb_array_elements(v.rules->'components') c WHERE c->>'kind'=ANY(target_kinds)) THEN RAISE EXCEPTION 'DRIVER_PAY_AGGREGATE_NOT_APPLICABLE' USING ERRCODE='22023'; END IF;
 -- A daily guarantee tops up what the day's jobs earned, so it cannot be worked out while one of those amounts is unknown.
 IF unpriced AND p_kind='day' AND EXISTS(SELECT 1 FROM jsonb_array_elements(v.rules->'components') c WHERE c->>'kind'='daily_guarantee') THEN RAISE EXCEPTION 'DRIVER_PAY_AGGREGATE_INCOMPLETE_WORK' USING ERRCODE='22023'; END IF;
 ctx:=jsonb_build_object('event',CASE WHEN p_kind='day' THEN 'day' ELSE 'retainer' END,'client_id',chosen_client,'vehicle_type',chosen_vehicle,'scope_confirmed',true);
 IF p_kind='day' THEN ctx:=ctx||jsonb_build_object('day_other_base_minor',round(base,0)::text); ELSE ctx:=ctx||jsonb_build_object('retainer_period',p_kind); END IF;
 source:=jsonb_build_object('org_id',p_org_id,'driver_profile_id',p_driver_id,'agreement_version_id',chosen_version,'period_kind',p_kind,'period_start',p_start,'period_end',finish,'work_sources',source_rows,'context',ctx);
 -- Added only when there are several, so days on one agreement keep their fingerprints.
 IF cardinality(versions)>1 THEN source:=source||jsonb_build_object('agreement_versions',(SELECT jsonb_agg(x ORDER BY x) FROM unnest(versions) x)); END IF;
 RETURN source||jsonb_build_object('fingerprint',driver_pay.pay_hash(source));
END $function$;

CREATE OR REPLACE FUNCTION driver_pay.expense_candidate(p_org_id uuid, p_expense_id uuid, p_segment_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
 SET "TimeZone" TO 'UTC'
AS $function$
DECLARE e public.expenses%ROWTYPE; s driver_pay.job_segments%ROWTYPE; a driver_pay.segment_assignments%ROWTYPE;
 v driver_pay.agreement_versions%ROWTYPE; m jsonb; receipts jsonb; minor numeric; repaid numeric; share jsonb; incurred timestamptz; c int;
BEGIN
 SELECT * INTO e FROM public.expenses x WHERE x.id=p_expense_id AND x.org_id=p_org_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'DRIVER_PAY_EXPENSE_NOT_FOUND' USING ERRCODE='42501'; END IF;
 IF e.run_id IS NULL THEN SELECT r.run_id INTO e.run_id FROM driver_pay.funding_reviews r WHERE r.org_id=e.org_id AND r.expense_id=e.id AND r.driver_profile_id=e.claimant_driver_profile_id; END IF;
 IF e.claimant_driver_profile_id IS NULL OR e.funded_by<>'driver_personal' OR e.ownership_source NOT IN ('driver_self','admin_on_behalf','admin_attributed') OR e.run_id IS NULL OR e.is_hidden OR e.is_test OR e.amount<=0 OR NOT isfinite(e.date) OR e.date>(now() AT TIME ZONE 'Europe/London')::date THEN
  RAISE EXCEPTION 'DRIVER_PAY_EXPENSE_NOT_ELIGIBLE' USING ERRCODE='22023';
 END IF;
 IF NOT EXISTS(SELECT 1 FROM public.driver_profiles x WHERE x.id=e.claimant_driver_profile_id AND x.org_id=p_org_id) OR NOT EXISTS(SELECT 1 FROM public.jobs j WHERE j.id=e.job_id AND j.org_id=p_org_id AND NOT j.is_test) THEN
  RAISE EXCEPTION 'DRIVER_PAY_EXPENSE_SCOPE_INVALID' USING ERRCODE='42501';
 END IF;
 SELECT * INTO s FROM driver_pay.job_segments x WHERE x.id=p_segment_id AND x.org_id=p_org_id AND x.job_id=e.job_id AND x.run_id=e.run_id;
 IF NOT FOUND OR (e.job_segment_id IS NOT NULL AND e.job_segment_id<>s.id) THEN RAISE EXCEPTION 'DRIVER_PAY_EXPENSE_SEGMENT_REQUIRED' USING ERRCODE='22023'; END IF;
 -- Use the claimant's historical assignment, not the job's latest driver.
 -- A date-only claim with multiple matching rate locks is ambiguous.
 incurred:=CASE WHEN e.time IS NULL THEN (e.date+1)::timestamp AT TIME ZONE 'Europe/London' ELSE (e.date+e.time) AT TIME ZONE 'Europe/London' END;
 SELECT count(DISTINCT x.agreement_version_id) INTO c FROM driver_pay.segment_assignments x
 WHERE x.org_id=p_org_id AND x.segment_id=s.id AND x.driver_profile_id=e.claimant_driver_profile_id AND x.locked_at<=incurred;
 IF c<>1 THEN RAISE EXCEPTION 'DRIVER_PAY_EXPENSE_AGREEMENT_REVIEW_REQUIRED' USING ERRCODE='22023'; END IF;
 SELECT * INTO a FROM driver_pay.segment_assignments x WHERE x.org_id=p_org_id AND x.segment_id=s.id AND x.driver_profile_id=e.claimant_driver_profile_id AND x.locked_at<=incurred ORDER BY x.assignment_no DESC LIMIT 1;
 SELECT * INTO v FROM driver_pay.agreement_versions x WHERE x.id=a.agreement_version_id AND x.org_id=p_org_id AND x.driver_profile_id=e.claimant_driver_profile_id;
 IF NOT FOUND OR e.currency<>v.currency OR NOT (v.rules->'expense_policy'->'allowed_categories' ? e.category) THEN RAISE EXCEPTION 'DRIVER_PAY_EXPENSE_POLICY_NOT_ELIGIBLE' USING ERRCODE='22023'; END IF;
 minor:=e.amount*power(10::numeric,v.currency_exponent);
 IF minor<>trunc(minor) OR minor>99999999999999 THEN RAISE EXCEPTION 'DRIVER_PAY_EXPENSE_CURRENCY_PRECISION' USING ERRCODE='22023'; END IF;
 share:=v.rules->'expense_policy'->'repaid_percent'->e.category;
 repaid:=CASE WHEN share IS NULL THEN minor ELSE driver_pay.calc_v1_round_ratio(minor*(share #>> '{}')::numeric,100) END;
 IF repaid<=0 THEN RAISE EXCEPTION 'DRIVER_PAY_EXPENSE_NOTHING_TO_REPAY' USING ERRCODE='22023'; END IF;
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',r.id,'hash',driver_pay.pay_hash(to_jsonb(r)),
 'identity',driver_pay.pay_hash(jsonb_build_array(r.backend,coalesce(nullif(btrim(r.backend_ref),''),r.url)))) ORDER BY r.id),'[]'::jsonb)
 INTO receipts FROM public.expense_receipts r WHERE r.expense_id=e.id AND nullif(btrim(r.url),'') IS NOT NULL;
 IF (v.rules->'expense_policy'->>'receipt_required')::boolean AND jsonb_array_length(receipts)=0 THEN RAISE EXCEPTION 'DRIVER_PAY_EXPENSE_RECEIPT_REQUIRED' USING ERRCODE='22023'; END IF;
 -- Identity hashes permit duplicate detection without copying receipt URLs.
 -- Counted, not EXISTS: that keeps the lookup on the receipt index.
 IF (SELECT count(*) FROM jsonb_array_elements(receipts) new_r JOIN driver_pay.expense_approvals x
   ON x.manifest->'receipts' @> jsonb_build_array(jsonb_build_object('identity',new_r->>'identity')) WHERE x.org_id=p_org_id AND x.expense_id<>e.id)>0 THEN
  RAISE EXCEPTION 'DRIVER_PAY_RECEIPT_ALREADY_REIMBURSED' USING ERRCODE='23505';
 END IF;
 m:=jsonb_build_object('expense_id',e.id,'org_id',p_org_id,'job_id',e.job_id,'run_id',e.run_id,'segment_id',s.id,'assignment_id',a.id,
  'driver_profile_id',e.claimant_driver_profile_id,'agreement_version_id',v.id,'expense_date',e.date,'category',e.category,'currency',v.currency,'currency_exponent',v.currency_exponent,
  'gross_minor',trunc(repaid)::text,'reported_expense_vat',e.vat_amount,'source_hash',driver_pay.pay_hash(to_jsonb(e)),'receipts',receipts);
 -- Added only when the agreement has the rule, so earlier approvals keep
 -- their fingerprints.
 IF share IS NOT NULL THEN m:=m||jsonb_build_object('claimed_minor',trunc(minor)::text,'repaid_percent',share); END IF;
 IF v.rules->'expense_policy'->'prior_approval' ? e.category THEN m:=m||jsonb_build_object('prior_approval_required',true); END IF;
 RETURN m||jsonb_build_object('fingerprint',driver_pay.pay_hash(m));
END $function$;

CREATE OR REPLACE FUNCTION driver_pay.draft_expense_sources(p_org_id uuid, p_driver_id uuid, p_end date)
 RETURNS SETOF jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
 SELECT jsonb_build_object('kind','expense','source_id',a.id,'source_date',a.expense_date,'service_start',a.expense_date,'approved_at',a.approved_at,
 'cycle',v.settlement_cycle,'currency',a.currency,'currency_exponent',a.currency_exponent,'net_minor',a.gross_minor::text,'vat_minor','0',
 'gross_minor',a.gross_minor::text,'eligibility',driver_pay.expense_eligibility(a),'event_kind','reimbursement')
 FROM driver_pay.expense_approvals a JOIN driver_pay.agreement_versions v ON v.id=a.agreement_version_id AND v.org_id=a.org_id
 WHERE a.org_id=p_org_id AND a.driver_profile_id=p_driver_id AND a.expense_date<p_end
 AND NOT EXISTS(SELECT 1 FROM driver_pay.locked_settlement_lines l WHERE l.org_id=p_org_id AND l.source_kind='expense' AND l.source_id=a.id)
$function$;

CREATE OR REPLACE FUNCTION driver_pay.draft_sources(p_org_id uuid, p_driver_id uuid, p_end date)
 RETURNS SETOF jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
 -- Settled pay is left out before its evidence is checked, not after.
 SELECT i FROM (
  SELECT jsonb_build_object('kind','earning','source_id',e.id,'source_date',e.period_end,'service_start',e.period_start,
   'approved_at',greatest(e.created_at,(SELECT max(n.recorded_at) FROM driver_pay.paid_outside_entries n WHERE n.segment_id=driver_pay.earning_segment(e) AND n.action='undone')),'cycle',v.settlement_cycle,'currency',e.currency,'currency_exponent',e.currency_exponent,
   'net_minor',e.net_minor::text,'vat_minor',e.vat_minor::text,'gross_minor',e.gross_minor::text,'eligibility',driver_pay.earning_state(e),'event_kind',e.event_kind) AS i
  FROM driver_pay.earning_events e JOIN driver_pay.agreement_versions v ON v.id=e.agreement_version_id AND v.org_id=e.org_id
  WHERE e.org_id=p_org_id AND e.driver_profile_id=p_driver_id AND e.period_end<p_end AND NOT driver_pay.paid_outside(driver_pay.earning_segment(e),e.driver_profile_id)
   AND NOT EXISTS(SELECT 1 FROM driver_pay.locked_settlement_lines l WHERE l.org_id=p_org_id AND l.source_kind='earning' AND l.source_id=e.id)
  UNION ALL SELECT driver_pay.draft_expense_sources(p_org_id,p_driver_id,p_end)
 ) q
$function$;

CREATE OR REPLACE FUNCTION driver_pay.draft_candidate(p_org_id uuid, p_driver_id uuid, p_cycle text, p_start date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
 SET "TimeZone" TO 'UTC'
AS $function$
DECLARE bounds jsonb; ending date; cutoff date; p driver_pay.settlement_periods%ROWTYPE; item jsonb; source_day date;
 included jsonb:='[]'; exceptions jsonb:='[]'; reconciliation jsonb; totals jsonb; snapshot jsonb; prior_draft boolean; reserved boolean;
BEGIN
 bounds:=driver_pay.period_bounds(p_cycle,p_start); ending:=(bounds->>'ends_before')::date;
 IF (bounds->>'ends_at')::timestamptz>now() THEN RAISE EXCEPTION 'DRIVER_PAY_PERIOD_NOT_CLOSED' USING ERRCODE='22023'; END IF;
 SELECT starts_on INTO cutoff FROM driver_pay.effective_cutoffs WHERE org_id=p_org_id AND driver_profile_id=p_driver_id;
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
  AND driver_pay.current_work_state(w)='current' AND NOT EXISTS(SELECT 1 FROM driver_pay.evidence_approvals a WHERE a.work_record_id=w.id) AND NOT driver_pay.paid_outside(w.segment_id,p_driver_id)),'[]'::jsonb);
 exceptions:=exceptions||coalesce((SELECT jsonb_agg(x ORDER BY x->>'source_id') FROM driver_pay.draft_expense_exceptions(p_org_id,p_driver_id,greatest(cutoff,p_start),ending) x),'[]'::jsonb);
 exceptions:=exceptions||coalesce((SELECT jsonb_agg(jsonb_build_object('kind','job','source_id',j.id,'source_date',driver_pay.service_day(j),'exception','job_evidence_or_agreement_review_required') ORDER BY j.id)
  FROM public.jobs j WHERE j.org_id=p_org_id AND NOT j.is_test AND NOT j.is_hidden AND j.driver_id=p_driver_id AND j.current_run_id IS NOT NULL AND (driver_pay.service_day(j) IS NULL OR (driver_pay.service_day(j)>=greatest(cutoff,p_start) AND driver_pay.service_day(j)<ending))
  AND j.status IN ('delivery_complete','pod_ready','completed','aborted')
  AND NOT EXISTS(SELECT 1 FROM driver_pay.job_segments z JOIN driver_pay.work_records w ON w.segment_id=z.id JOIN driver_pay.evidence_approvals a ON a.work_record_id=w.id
   WHERE z.job_id=j.id AND z.run_id=j.current_run_id AND w.driver_profile_id=p_driver_id AND driver_pay.current_work_state(w)='current')
  AND NOT EXISTS(SELECT 1 FROM driver_pay.job_segments z WHERE z.job_id=j.id AND z.run_id=j.current_run_id AND driver_pay.paid_outside(z.id,p_driver_id))),'[]'::jsonb);
 -- Split legs must not disappear just because the operational job has a
 -- different primary driver. A closed cycle must surface every current leg.
 exceptions:=exceptions||coalesce((SELECT jsonb_agg(jsonb_build_object('kind','segment','source_id',s.id,'source_date',driver_pay.service_day(j),'exception','split_leg_evidence_review_required') ORDER BY s.id)
 FROM driver_pay.job_segments s JOIN public.jobs j ON j.id=s.job_id AND j.org_id=s.org_id AND j.current_run_id=s.run_id
 JOIN LATERAL(SELECT x.driver_profile_id FROM driver_pay.segment_assignments x WHERE x.segment_id=s.id ORDER BY assignment_no DESC LIMIT 1) a ON true
 WHERE s.org_id=p_org_id AND s.id IN (SELECT mine.segment_id FROM driver_pay.segment_assignments mine WHERE mine.org_id=p_org_id AND mine.driver_profile_id=p_driver_id)
 AND a.driver_profile_id=p_driver_id AND j.driver_id IS DISTINCT FROM p_driver_id AND NOT j.is_hidden AND NOT j.is_test
 AND j.status IN ('delivery_complete','pod_ready','completed','aborted') AND (driver_pay.service_day(j) IS NULL OR (driver_pay.service_day(j)>=greatest(cutoff,p_start) AND driver_pay.service_day(j)<ending))
 AND NOT EXISTS(SELECT 1 FROM driver_pay.work_records w JOIN driver_pay.evidence_approvals e ON e.work_record_id=w.id WHERE w.segment_id=s.id AND w.driver_profile_id=p_driver_id AND driver_pay.current_work_state(w)='current')),'[]');
 -- A zero segment earning or a hybrid direct earning does not establish
 -- that its daily guarantee/retainer was reviewed. Never omit a due aggregate.
 exceptions:=exceptions||coalesce((WITH paid AS MATERIALIZED (
  -- Each approved day or retainer is checked once, however many jobs it covers.
  SELECT e.event_kind,src->>'work_record_id' work_id FROM driver_pay.earning_events e CROSS JOIN LATERAL jsonb_array_elements(e.source_manifest->'work_sources') src
  WHERE e.org_id=p_org_id AND e.driver_profile_id=p_driver_id AND e.event_kind IN ('day','retainer') AND e.period_end>=cutoff AND e.period_start<ending AND driver_pay.earning_state(e)='payable')
 SELECT jsonb_agg(jsonb_build_object('kind','aggregate','source_id',w.id,'source_date',w.work_date,'exception','aggregate_entitlement_review_required') ORDER BY w.id,k.kind)
 FROM driver_pay.work_records w JOIN driver_pay.evidence_approvals a ON a.work_record_id=w.id JOIN driver_pay.agreement_versions v ON v.id=w.agreement_version_id
 CROSS JOIN LATERAL(SELECT DISTINCT CASE WHEN r->>'kind'='retainer' THEN 'retainer' ELSE 'day' END kind FROM jsonb_array_elements(v.rules->'components') r
 WHERE r->>'kind' IN ('per_day','daily_guarantee','retainer') AND (r->>'kind'<>'retainer' OR (CASE r->>'unit' WHEN 'week' THEN date_trunc('week',w.work_date)+interval '7 days' WHEN 'month' THEN date_trunc('month',w.work_date)+interval '1 month' ELSE w.work_date+1 END)::date<=ending)) k
 WHERE w.org_id=p_org_id AND w.driver_profile_id=p_driver_id AND w.event='segment' AND w.work_date>=cutoff AND w.work_date<ending
 AND NOT EXISTS(SELECT 1 FROM paid WHERE paid.event_kind=k.kind AND paid.work_id=w.id::text)
 AND driver_pay.current_work_state(w)='current'),'[]');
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
END $function$;

CREATE OR REPLACE FUNCTION public.driver_pay_workspace_jobs(p_org_id uuid, p_from date, p_to date, p_limit integer DEFAULT NULL::integer, p_offset integer DEFAULT 0)
 RETURNS SETOF jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
 SET "TimeZone" TO 'UTC'
 SET statement_timeout TO '30s'
AS $function$
BEGIN
 PERFORM driver_pay.require_agreement_org(p_org_id,'driver_pay.workspace.view');
 PERFORM driver_pay.require_agreement_org(p_org_id,'driver_pay.segments.view');
 PERFORM driver_pay.require_agreement_org(p_org_id,'driver_pay.earnings.view');
 PERFORM driver_pay.require_agreement_org(p_org_id,'driver_pay.expenses.view');
 IF p_from IS NULL OR p_to IS NULL OR NOT isfinite(p_from) OR NOT isfinite(p_to) OR p_from>p_to OR p_to-p_from>366 THEN
  RAISE EXCEPTION 'DRIVER_PAY_INVALID_DATE_FILTER' USING ERRCODE='22023';
 END IF;
 RETURN QUERY
 SELECT driver_pay.workspace_job(j)
 FROM (SELECT x.id FROM public.jobs x WHERE x.id=ANY(ARRAY(SELECT driver_pay.touched_jobs(p_org_id,p_from,p_to))) AND x.org_id=p_org_id AND NOT x.is_test AND NOT x.is_hidden AND driver_pay.service_day(x) BETWEEN p_from AND p_to
  ORDER BY driver_pay.service_day(x) DESC NULLS LAST,x.id LIMIT p_limit OFFSET p_offset) page
 JOIN public.jobs j ON j.id=page.id
 ORDER BY driver_pay.service_day(j) DESC NULLS LAST,j.id;
END $function$;

CREATE OR REPLACE FUNCTION public.driver_pay_profitability(p_org_id uuid, p_from date, p_to date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
 SET statement_timeout TO '30s'
AS $function$
DECLARE lines jsonb; rows jsonb; totals jsonb;
BEGIN
 PERFORM driver_pay.require_agreement_org(p_org_id,'driver_pay.profitability.view');
 PERFORM driver_pay.require_agreement_org(p_org_id,'driver_pay.earnings.view');
 PERFORM driver_pay.require_agreement_org(p_org_id,'driver_pay.expenses.view');
 PERFORM driver_pay.require_agreement_org(p_org_id,'driver_pay.segments.view');
 IF p_from IS NULL OR p_to IS NULL OR NOT isfinite(p_from) OR NOT isfinite(p_to) OR p_from>p_to OR p_to-p_from>92 OR p_to>(now() AT TIME ZONE 'Europe/London')::date THEN RAISE EXCEPTION 'DRIVER_PAY_INVALID_PROFITABILITY_RANGE' USING ERRCODE='22023'; END IF;
 IF (SELECT count(*) FROM public.jobs j WHERE j.id=ANY(ARRAY(SELECT driver_pay.touched_jobs(p_org_id,p_from,p_to))) AND j.org_id=p_org_id AND driver_pay.service_day(j) BETWEEN p_from AND p_to)>10000 THEN RAISE EXCEPTION 'DRIVER_PAY_NARROW_PROFITABILITY_RANGE' USING ERRCODE='22023'; END IF;
 SELECT coalesce(jsonb_agg(x ORDER BY x->>'job_id',x->>'driver_profile_id'),'[]') INTO lines FROM driver_pay.profitability_lines(p_org_id,p_from,p_to) x;
 SELECT coalesce(jsonb_agg(to_jsonb(r) ORDER BY driver_profile_id NULLS LAST),'[]') INTO rows FROM (
 SELECT x->>'driver_profile_id' driver_profile_id,sum((x->>'revenue_minor')::numeric)::text revenue_minor,sum((x->>'remuneration_minor')::numeric)::text remuneration_minor,
 sum((x->>'expenses_minor')::numeric)::text expenses_minor,sum((x->>'contribution_minor')::numeric)::text contribution_minor,
 count(DISTINCT x->>'job_id') jobs,count(DISTINCT x->>'job_id') FILTER(WHERE jsonb_array_length(x->'issues')>0) jobs_with_issues
 FROM jsonb_array_elements(lines) x GROUP BY 1) r;
 SELECT jsonb_build_object('revenue_minor',coalesce(sum((x->>'revenue_minor')::numeric),0)::text,'remuneration_minor',coalesce(sum((x->>'remuneration_minor')::numeric),0)::text,
 'expenses_minor',coalesce(sum((x->>'expenses_minor')::numeric),0)::text,'contribution_minor',coalesce(sum((x->>'contribution_minor')::numeric),0)::text,
 'jobs',count(DISTINCT x->>'job_id'),'jobs_with_issues',count(DISTINCT x->>'job_id') FILTER(WHERE jsonb_array_length(x->'issues')>0))
 INTO totals FROM jsonb_array_elements(lines) x;
 RETURN jsonb_build_object('from',p_from,'to',p_to,'currency','GBP','currency_exponent',2,'basis','financial_service_date','revenue_method','planned_road_miles','aggregate_cost_method','equal_verified_work_records','rows',rows,'totals',totals,'lines',lines);
END $function$;

CREATE OR REPLACE FUNCTION driver_pay.scoped_lines(p_org uuid, p_from date, p_to date, p_jobs uuid[])
 RETURNS SETOF jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
WITH near AS MATERIALIZED (
  SELECT unnest(p_jobs) id WHERE p_jobs IS NOT NULL
  UNION SELECT t FROM driver_pay.touched_jobs(p_org,p_from,p_to) t WHERE p_jobs IS NULL
), jobs AS MATERIALIZED (
 SELECT j.id,j.current_run_id,j.driver_id,j.job_date,
 CASE WHEN j.status='aborted' THEN (SELECT b.approved_amount FROM public.job_aborts b WHERE b.org_id=j.org_id AND b.job_id=j.id AND b.run_id=j.current_run_id AND b.reopened_at IS NULL AND b.finance_status='approved')
 ELSE p.total_price + coalesce((SELECT sum(r.amount_charged) FROM public.invoice_expenses r WHERE r.job_id=j.id AND NOT r.voided),0) END price
 FROM near JOIN public.jobs j ON j.id=near.id LEFT JOIN public.job_pricing p ON p.job_id=j.id AND p.org_id=j.org_id
 WHERE j.org_id=p_org AND NOT j.is_hidden AND NOT j.is_test AND j.status IN ('delivery_complete','pod_ready','completed','aborted')
 AND CASE WHEN p_jobs IS NOT NULL THEN true ELSE driver_pay.service_day(j) BETWEEN p_from AND p_to END
), legs AS (
 SELECT j.id job_id,j.driver_id primary_driver,s.segment_no,a.driver_profile_id,s.planned_road_miles,
 count(*) OVER(PARTITION BY j.id) n,count(a.driver_profile_id) OVER(PARTITION BY j.id) known_drivers,
 count(s.planned_road_miles) OVER(PARTITION BY j.id) known_miles,sum(s.planned_road_miles) OVER(PARTITION BY j.id) total_miles,
 first_value(a.driver_profile_id) OVER(PARTITION BY j.id ORDER BY s.segment_no) first_driver
 FROM jobs j JOIN driver_pay.job_segments s ON s.org_id=p_org AND s.job_id=j.id AND s.run_id=j.current_run_id
 LEFT JOIN LATERAL(SELECT x.driver_profile_id FROM driver_pay.segment_assignments x JOIN public.driver_profiles d ON d.id=x.driver_profile_id AND d.org_id=x.org_id WHERE x.segment_id=s.id AND x.org_id=p_org ORDER BY x.assignment_no DESC LIMIT 1) a ON true
), weighted AS (
 SELECT l.*,CASE WHEN n=1 THEN 1::numeric ELSE planned_road_miles END weight,CASE WHEN n=1 THEN 1::numeric ELSE total_miles END denominator
 FROM legs l WHERE known_drivers=n AND first_driver=primary_driver AND (n=1 OR known_miles=n AND total_miles>0)
), cumulative AS (
 SELECT w.*,sum(weight) OVER(PARTITION BY job_id ORDER BY segment_no ROWS UNBOUNDED PRECEDING) cum FROM weighted w
), revenue AS (
 SELECT j.id job_id,w.driver_profile_id,
 CASE WHEN j.price>=0 AND j.price*100=trunc(j.price*100) THEN div(j.price*100*w.cum,w.denominator)-div(j.price*100*(w.cum-w.weight),w.denominator) ELSE NULL END amount,
 CASE WHEN j.price>=0 AND j.price*100=trunc(j.price*100) THEN NULL ELSE 'unknown_revenue' END issue
 FROM jobs j JOIN cumulative w ON w.job_id=j.id
 UNION ALL
 SELECT j.id,NULL,CASE WHEN j.price>=0 AND j.price*100=trunc(j.price*100) THEN trunc(j.price*100) ELSE NULL END,
 CASE WHEN j.price>=0 AND j.price*100=trunc(j.price*100) THEN 'unallocated_revenue' ELSE 'unknown_revenue' END
 FROM jobs j WHERE NOT EXISTS(SELECT 1 FROM weighted w WHERE w.job_id=j.id)
), works AS MATERIALIZED (
 SELECT w.*,driver_pay.current_work_state(w) state FROM driver_pay.work_records w JOIN jobs j ON j.id=w.job_id AND j.current_run_id=w.run_id WHERE w.org_id=p_org
), periods AS MATERIALIZED (
 -- The approved days and retainers that these jobs are part of.
 SELECT e.*,driver_pay.earning_state(e) state FROM driver_pay.earning_events e WHERE e.id IN (
  SELECT x.id FROM works w JOIN driver_pay.earning_events x ON x.org_id=p_org AND x.driver_profile_id=w.driver_profile_id AND x.event_kind IN ('day','retainer') AND w.work_date BETWEEN x.period_start AND x.period_end
  WHERE x.source_manifest->'work_sources' @> jsonb_build_array(jsonb_build_object('work_record_id',w.id)))
), direct AS MATERIALIZED (
 SELECT e.id,e.event_kind,w.state FROM works w JOIN driver_pay.evidence_approvals a ON a.work_record_id=w.id AND a.org_id=p_org JOIN driver_pay.earning_events e ON e.approval_id=a.id AND e.org_id=p_org
), bases AS MATERIALIZED (
 SELECT id,event_kind,state FROM direct UNION ALL SELECT id,event_kind,state FROM periods
), roots AS MATERIALIZED (
 -- One state for each earning: the same answer as source_current, reusing the evidence checked above.
 SELECT e.*,CASE WHEN EXISTS(SELECT 1 FROM driver_pay.locked_settlement_lines l JOIN driver_pay.settlement_corrections c ON c.line_id=l.id AND c.org_id=l.org_id
   JOIN driver_pay.correction_details d ON d.correction_id=c.id WHERE l.org_id=p_org AND l.source_kind='earning' AND l.source_id=e.id) THEN driver_pay.source_current(p_org,'earning',e.id)
  WHEN b.state IS NULL THEN driver_pay.source_current(p_org,'earning',e.id)
  WHEN b.event_kind IN ('day','retainer') THEN b.state
  WHEN b.state<>'current' THEN b.state
  WHEN jsonb_array_length(e.calculation_result->'lines')=0 THEN 'approved_aggregate_source' ELSE 'payable' END state,coalesce(r.approval_id,e.approval_id) root_approval,coalesce(r.source_manifest,e.source_manifest) root_manifest,coalesce(r.event_kind,e.event_kind) root_kind
 FROM driver_pay.earning_events e LEFT JOIN driver_pay.earning_events r ON r.id=e.related_earning_id AND r.org_id=e.org_id LEFT JOIN bases b ON b.id=e.id
 WHERE e.org_id=p_org AND (e.id IN (SELECT id FROM bases) OR e.related_earning_id IN (SELECT id FROM bases))
 AND NOT EXISTS(SELECT 1 FROM driver_pay.locked_settlement_lines l JOIN driver_pay.settlement_corrections c ON c.line_id=l.id WHERE l.org_id=e.org_id AND l.source_kind='earning' AND l.source_id=e.id AND NOT EXISTS(SELECT 1 FROM driver_pay.correction_details d WHERE d.correction_id=c.id))
), targets AS (
 SELECT e.id earning_id,e.driver_profile_id,w.job_id,w.run_id,w.id work_id,driver_pay.corrected_gross(p_org,'earning',e.id,e.gross_minor) gross_minor,e.currency,e.currency_exponent,e.state
 FROM roots e JOIN driver_pay.evidence_approvals a ON a.id=e.root_approval AND a.org_id=p_org
 JOIN driver_pay.work_records w ON w.id=a.work_record_id AND w.org_id=p_org
 UNION ALL
 SELECT e.id,e.driver_profile_id,w.job_id,w.run_id,w.id,driver_pay.corrected_gross(p_org,'earning',e.id,e.gross_minor) gross_minor,e.currency,e.currency_exponent,e.state
 FROM roots e CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN e.root_kind IN ('day','retainer') THEN coalesce(e.root_manifest->'work_sources','[]') ELSE '[]' END) src
 JOIN driver_pay.work_records w ON w.id=(src->>'work_record_id')::uuid AND w.org_id=p_org
), share AS (
 SELECT t.*,row_number() OVER(PARTITION BY earning_id ORDER BY work_id) rn,count(*) OVER(PARTITION BY earning_id) n FROM targets t
), covered AS MATERIALIZED (
 SELECT p.driver_profile_id,p.event_kind,(src->>'work_record_id')::uuid work_id FROM periods p CROSS JOIN LATERAL jsonb_array_elements(p.source_manifest->'work_sources') src WHERE p.state='payable'
), remuneration AS (
 SELECT t.job_id,t.driver_profile_id,CASE WHEN t.currency='GBP' AND t.currency_exponent=2 AND t.state='payable' THEN div(t.gross_minor*t.rn,t.n)-div(t.gross_minor*(t.rn-1),t.n)
 WHEN t.currency='GBP' AND t.currency_exponent=2 AND t.state='approved_aggregate_source' THEN 0 ELSE NULL END amount,
 CASE WHEN t.currency<>'GBP' OR t.currency_exponent<>2 THEN 'non_gbp_earning_excluded'
 WHEN t.state NOT IN ('payable','approved_aggregate_source') THEN 'held_earning_excluded' ELSE NULL END issue
 FROM share t JOIN jobs j ON j.id=t.job_id AND j.current_run_id=t.run_id
), expense AS (
 SELECT j.id job_id,
 CASE WHEN e.funded_by='driver_personal' THEN a.driver_profile_id
 WHEN EXISTS(SELECT 1 FROM legs l WHERE l.job_id=j.id AND l.driver_profile_id=e.incurred_by_driver_profile_id) THEN e.incurred_by_driver_profile_id ELSE NULL END driver_profile_id,
 CASE WHEN e.currency<>'GBP' THEN NULL
 WHEN e.funded_by IN ('company_card','company_account') THEN trunc(e.amount*100)
 WHEN e.funded_by='driver_personal' AND a.currency='GBP' AND a.currency_exponent=2 AND ex.state='payable' AND NOT EXISTS(SELECT 1 FROM driver_pay.locked_settlement_lines l JOIN driver_pay.settlement_corrections c ON c.line_id=l.id WHERE l.org_id=p_org AND l.source_kind='expense' AND l.source_id=a.id AND NOT EXISTS(SELECT 1 FROM driver_pay.correction_details d WHERE d.correction_id=c.id)) THEN driver_pay.corrected_gross(p_org,'expense',a.id,a.gross_minor) ELSE NULL END amount,
 CASE WHEN e.currency<>'GBP' THEN 'non_gbp_expense_excluded'
 WHEN e.funded_by IN ('company_card','company_account') THEN CASE WHEN EXISTS(SELECT 1 FROM legs l WHERE l.job_id=j.id AND l.driver_profile_id=e.incurred_by_driver_profile_id) THEN NULL ELSE 'unallocated_company_expense' END
 WHEN e.funded_by='driver_personal' AND a.currency='GBP' AND a.currency_exponent=2 AND ex.state='payable' AND NOT EXISTS(SELECT 1 FROM driver_pay.locked_settlement_lines l JOIN driver_pay.settlement_corrections c ON c.line_id=l.id WHERE l.org_id=p_org AND l.source_kind='expense' AND l.source_id=a.id AND NOT EXISTS(SELECT 1 FROM driver_pay.correction_details d WHERE d.correction_id=c.id)) THEN NULL
 ELSE 'expense_review_required' END issue
 FROM jobs j JOIN public.expenses e ON e.job_id=j.id AND e.org_id=p_org AND NOT e.is_test AND NOT e.is_hidden
 LEFT JOIN driver_pay.expense_approvals a ON a.expense_id=e.id AND a.org_id=p_org
 LEFT JOIN LATERAL(SELECT driver_pay.source_current(p_org,'expense',a.id) state WHERE a.id IS NOT NULL OFFSET 0) ex ON true
 WHERE e.funded_by IN ('company_card','company_account','driver_personal','unknown')
), pending AS (
 SELECT j.id job_id,l.driver_profile_id,'work_review_required' issue
 FROM jobs j JOIN legs l ON l.job_id=j.id
 WHERE NOT EXISTS(SELECT 1 FROM works w JOIN driver_pay.evidence_approvals a ON a.work_record_id=w.id
 JOIN driver_pay.job_segments s ON s.id=w.segment_id AND s.segment_no=l.segment_no
 WHERE w.job_id=j.id AND w.driver_profile_id=l.driver_profile_id AND w.state='current')
 UNION ALL
 SELECT j.id,w.driver_profile_id,'aggregate_review_required'
 FROM jobs j JOIN works w ON w.job_id=j.id
 JOIN driver_pay.evidence_approvals a ON a.work_record_id=w.id JOIN driver_pay.agreement_versions av ON av.id=w.agreement_version_id
 CROSS JOIN LATERAL(SELECT DISTINCT CASE WHEN r->>'kind'='retainer' THEN 'retainer' ELSE 'day' END kind FROM jsonb_array_elements(av.rules->'components') r WHERE r->>'kind' IN ('per_day','daily_guarantee','retainer')) k
 WHERE w.event='segment' AND w.state='current'
 AND NOT EXISTS(SELECT 1 FROM covered c WHERE c.driver_profile_id=w.driver_profile_id AND c.event_kind=k.kind AND c.work_id=w.id)
), facts AS (
 SELECT job_id,driver_profile_id,amount revenue,0::numeric remuneration,0::numeric expenses,issue FROM revenue
 UNION ALL SELECT job_id,driver_profile_id,0,amount,0,issue FROM remuneration
 UNION ALL SELECT job_id,driver_profile_id,0,0,amount,issue FROM expense
 UNION ALL SELECT job_id,driver_profile_id,0,0,0,issue FROM pending
), grouped AS (
 SELECT job_id,driver_profile_id,trunc(coalesce(sum(revenue),0)) revenue,trunc(coalesce(sum(remuneration),0)) remuneration,trunc(coalesce(sum(expenses),0)) expenses,
 coalesce(jsonb_agg(DISTINCT issue ORDER BY issue) FILTER(WHERE issue IS NOT NULL),'[]') issues
 FROM facts GROUP BY job_id,driver_profile_id
)
SELECT jsonb_build_object('job_id',g.job_id,'job_reference',(SELECT j.external_job_number FROM public.jobs j WHERE j.id=g.job_id AND j.org_id=p_org),'driver_profile_id',g.driver_profile_id,
 'revenue_minor',g.revenue::text,'remuneration_minor',g.remuneration::text,'expenses_minor',g.expenses::text,'contribution_minor',(g.revenue-g.remuneration-g.expenses)::text,'issues',g.issues)
FROM grouped g ORDER BY g.job_id,g.driver_profile_id NULLS LAST
$function$;

CREATE OR REPLACE FUNCTION driver_pay.close_candidate(p_org uuid, p_end date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
DECLARE prior date; m jsonb; held_count bigint; unpaid_count bigint; imbalance_count bigint;
BEGIN
 IF p_end IS NULL OR NOT isfinite(p_end) OR extract(day FROM p_end)<>1 OR p_end>date_trunc('month',now() AT TIME ZONE 'Europe/London')::date THEN RAISE EXCEPTION 'DRIVER_PAY_INVALID_CLOSE_DATE' USING ERRCODE='22023'; END IF;
 SELECT max(ends_before) INTO prior FROM driver_pay.finance_closes WHERE org_id=p_org;
 IF prior IS NOT NULL AND p_end<>(prior+interval '1 month')::date THEN RAISE EXCEPTION 'DRIVER_PAY_CLOSE_SEQUENCE_REQUIRED' USING ERRCODE='22023'; END IF;
 -- Live for anything unpaid, held, or not checked in the last three hours.
 SELECT count(*) FILTER (WHERE b.unpaid),
 count(*) FILTER (WHERE CASE WHEN k.clear AND NOT b.unpaid THEN false ELSE driver_pay.unreversed_hold(s.id) END) INTO unpaid_count,held_count
 FROM driver_pay.locked_settlements s LEFT JOIN driver_pay.settlement_periods p ON p.id=s.period_id
 LEFT JOIN driver_pay.evidence_checks k ON k.kind='settlement' AND k.source_id=s.id AND k.checked_at>now()-interval '3 hours'
 CROSS JOIN LATERAL(SELECT (driver_pay.settlement_balance(s.id)).due>0 unpaid OFFSET 0) b
 WHERE s.org_id=p_org AND ((s.approved_at AT TIME ZONE 'Europe/London')::date<p_end OR p.ends_before<=p_end);
 SELECT count(*) INTO imbalance_count FROM driver_pay.reconcile_finance(p_org,NULL) x WHERE (x->>'difference_minor')::numeric<>0;
 m:=jsonb_build_object('ends_before',p_end,'unpaid_count',unpaid_count,'held_count',held_count,'imbalance_count',imbalance_count,'rows',driver_pay.finance_account_totals(p_org,(p_end-interval '1 month')::date,p_end-1));
 RETURN m||jsonb_build_object('fingerprint',driver_pay.pay_hash(m));
END $function$;

CREATE OR REPLACE FUNCTION public.driver_pay_close_finance_period(p_org_id uuid, p_ends_before date, p_fingerprint text, p_reason text, p_request_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
 SET statement_timeout TO '30s'
AS $function$
DECLARE a record; r driver_pay.finance_closes%ROWTYPE; m jsonb;
BEGIN
 SELECT * INTO a FROM driver_pay.require_agreement_org(p_org_id,'driver_pay.finance.close');
 IF a.role<>'super_admin' THEN RAISE EXCEPTION 'DRIVER_PAY_SUPER_ADMIN_ONLY' USING ERRCODE='42501'; END IF;
 PERFORM driver_pay.require_ledger_request(p_request_id,p_reason);
 PERFORM pg_advisory_xact_lock(hashtextextended(p_org_id::text||':finance-close',0));
 SELECT * INTO r FROM driver_pay.finance_closes WHERE org_id=p_org_id AND request_id=p_request_id;
 IF FOUND THEN
  IF ROW(r.ends_before,r.snapshot->>'fingerprint',r.reason) IS DISTINCT FROM ROW(p_ends_before,p_fingerprint,btrim(p_reason)) THEN RAISE EXCEPTION 'DRIVER_PAY_REQUEST_CONFLICT' USING ERRCODE='23505'; END IF;
  RETURN to_jsonb(r);
 END IF;
 m:=driver_pay.close_candidate(p_org_id,p_ends_before);
 IF m->>'fingerprint' IS DISTINCT FROM p_fingerprint THEN RAISE EXCEPTION 'DRIVER_PAY_CLOSE_REVIEW_CHANGED' USING ERRCODE='22023'; END IF;
 IF (m->>'imbalance_count')::bigint>0 THEN RAISE EXCEPTION 'DRIVER_PAY_FINANCE_IMBALANCE' USING ERRCODE='22023'; END IF;
 IF (m->>'unpaid_count')::bigint>0 OR (m->>'held_count')::bigint>0 THEN RAISE EXCEPTION 'DRIVER_PAY_UNPAID_OR_HELD_SETTLEMENTS' USING ERRCODE='22023'; END IF;
 INSERT INTO driver_pay.finance_closes(org_id,ends_before,reason,request_id,closed_by,snapshot) VALUES(p_org_id,p_ends_before,btrim(p_reason),p_request_id,a.user_id,m) RETURNING * INTO r;
 INSERT INTO driver_pay.audit_events(actor_user_id,actor_role,org_id,entity_type,entity_id,action,reason,new_values)
 VALUES(a.user_id,a.role,p_org_id,'finance_close',r.id,'closed',r.reason,to_jsonb(r));
 RETURN to_jsonb(r);
END $function$;

-- Replaced, not overloaded, like the lists in batch 12.
DROP FUNCTION IF EXISTS public.driver_pay_jobs_to_review(uuid);
CREATE OR REPLACE FUNCTION public.driver_pay_jobs_to_review(p_org_id uuid, p_limit integer DEFAULT NULL::integer, p_offset integer DEFAULT 0)
 RETURNS SETOF jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
 SET "TimeZone" TO 'UTC'
 SET statement_timeout TO '30s'
AS $function$
BEGIN
 PERFORM driver_pay.require_agreement_org(p_org_id,'driver_pay.workspace.view');
 PERFORM driver_pay.require_agreement_org(p_org_id,'driver_pay.segments.view');
 PERFORM driver_pay.require_agreement_org(p_org_id,'driver_pay.earnings.view');
 PERFORM driver_pay.require_agreement_org(p_org_id,'driver_pay.expenses.view');
 RETURN QUERY
 SELECT driver_pay.workspace_job(j) FROM (SELECT j.id,driver_pay.service_day(j) on_day FROM public.jobs j
 WHERE j.org_id=p_org_id AND NOT j.is_test AND NOT j.is_hidden AND j.status IN ('delivery_complete','pod_ready','completed','aborted')
 AND EXISTS(SELECT 1 FROM driver_pay.job_segments s WHERE s.org_id=j.org_id AND s.job_id=j.id AND s.run_id=j.current_run_id AND NOT driver_pay.paid_outside(s.id,j.driver_id)
  -- Settled and older work uses its last background check, as the to-do list does. Everything else is checked now.
  AND NOT EXISTS(SELECT 1 FROM driver_pay.evidence_checks k WHERE k.kind='segment' AND k.source_id=s.id AND k.clear)
  AND NOT EXISTS(SELECT 1 FROM driver_pay.work_records w WHERE w.segment_id=s.id AND driver_pay.current_work_state(w)='current'))
 ORDER BY on_day NULLS LAST,j.id LIMIT p_limit OFFSET p_offset) page JOIN public.jobs j ON j.id=page.id
 ORDER BY page.on_day NULLS LAST,j.id;
END $function$;
REVOKE ALL ON FUNCTION public.driver_pay_jobs_to_review(uuid,integer,integer) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.driver_pay_jobs_to_review(uuid,integer,integer) TO authenticated;

CREATE OR REPLACE FUNCTION public.driver_pay_review_inbox(p_org_id uuid)
 RETURNS SETOF jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
 SET statement_timeout TO '30s'
AS $function$
BEGIN
 PERFORM driver_pay.require_agreement_org(p_org_id,'driver_pay.automation.view');
 PERFORM driver_pay.require_agreement_org(p_org_id,'driver_pay.segments.view');
 PERFORM driver_pay.require_agreement_org(p_org_id,'driver_pay.earnings.view');
 PERFORM driver_pay.require_agreement_org(p_org_id,'driver_pay.expenses.view');
 PERFORM driver_pay.require_agreement_org(p_org_id,'driver_pay.settlements.view');
 PERFORM driver_pay.require_agreement_org(p_org_id,'driver_pay.payments.view');
 RETURN QUERY WITH unplanned AS MATERIALIZED (
  SELECT j.* FROM public.jobs j WHERE j.org_id=p_org_id AND NOT j.is_test AND NOT j.is_hidden AND j.current_run_id IS NOT NULL
  AND NOT EXISTS(SELECT 1 FROM driver_pay.job_segments s WHERE s.org_id=j.org_id AND s.job_id=j.id AND s.run_id=j.current_run_id)
 ), tasks AS (
 SELECT 'job' kind,j.id source_id,j.driver_id driver_profile_id,driver_pay.service_day(j) service_date,
 CASE WHEN j.status IN ('new','assigned','ready_for_pickup') THEN 'financial_plan_required' ELSE 'job_evidence_or_plan_required' END code
 FROM unplanned x JOIN public.jobs j ON j.id=x.id JOIN driver_pay.effective_cutoffs c ON c.org_id=j.org_id AND c.driver_profile_id=j.driver_id
 WHERE (driver_pay.service_day(j)>=c.starts_on OR driver_pay.service_day(j) IS NULL)
 AND j.status IN ('new','ready_for_pickup','assigned','pickup_in_progress','pickup_complete','in_transit','delivery_in_progress','delivery_complete','pod_ready','completed','aborted')
 UNION ALL
 SELECT 'segment',s.id,a.driver_profile_id,driver_pay.service_day(j),
 CASE WHEN s.segment_no=1 AND j.driver_id IS DISTINCT FROM a.driver_profile_id THEN 'assignment_review_required' WHEN a.agreement_version_id IS NULL THEN 'missing_agreement' WHEN s.route_source='unavailable' THEN 'route_review_required' ELSE 'evidence_review_required' END
 FROM driver_pay.job_segments s JOIN public.jobs j ON j.id=s.job_id AND j.org_id=s.org_id AND j.current_run_id=s.run_id
 LEFT JOIN driver_pay.evidence_checks k ON k.kind='segment' AND k.source_id=s.id
 JOIN LATERAL (SELECT x.* FROM driver_pay.segment_assignments x WHERE x.segment_id=s.id ORDER BY x.assignment_no DESC LIMIT 1) a ON true
 JOIN driver_pay.effective_cutoffs c ON c.org_id=s.org_id AND c.driver_profile_id=a.driver_profile_id
 WHERE s.org_id=p_org_id AND NOT j.is_test AND NOT j.is_hidden AND (s.segment_no=1 AND j.driver_id IS DISTINCT FROM a.driver_profile_id OR a.agreement_version_id IS NULL OR s.route_source='unavailable' OR j.status IN ('delivery_complete','pod_ready','completed','aborted') AND k.clear IS NOT TRUE AND NOT driver_pay.segment_clear(s.id))
 AND NOT (driver_pay.paid_outside(s.id,a.driver_profile_id) AND j.driver_id IS NOT DISTINCT FROM a.driver_profile_id)
 AND (driver_pay.service_day(j)>=c.starts_on OR driver_pay.service_day(j) IS NULL)
 UNION ALL
 SELECT 'expense',e.id,coalesce(e.claimant_driver_profile_id,ej.driver_id),e.date,'expense_approval_required'
 FROM public.expenses e JOIN public.jobs ej ON ej.id=e.job_id AND ej.org_id=e.org_id AND NOT ej.is_test AND NOT ej.is_hidden LEFT JOIN driver_pay.effective_cutoffs c ON c.org_id=e.org_id AND c.driver_profile_id=e.claimant_driver_profile_id
 WHERE e.org_id=p_org_id AND NOT e.is_hidden AND NOT e.is_test AND (e.funded_by='unknown' OR e.date>=c.starts_on) AND e.funded_by IN ('driver_personal','unknown') AND NOT EXISTS(SELECT 1 FROM driver_pay.expense_approvals a WHERE a.expense_id=e.id)
 UNION ALL
 SELECT 'draft',d.id,p.driver_profile_id,p.starts_on,CASE WHEN jsonb_array_length(d.snapshot->'exceptions')>0 THEN 'draft_exceptions' ELSE 'draft_ready_for_review' END
 FROM driver_pay.settlement_periods p JOIN LATERAL(SELECT x.* FROM driver_pay.settlement_drafts x WHERE x.period_id=p.id ORDER BY x.revision DESC LIMIT 1) d ON true
 WHERE p.org_id=p_org_id AND NOT EXISTS(SELECT 1 FROM driver_pay.locked_settlements s WHERE s.period_id=p.id) AND (jsonb_array_length(d.snapshot->'items')>0 OR jsonb_array_length(d.snapshot->'exceptions')>0)
 UNION ALL
 SELECT 'settlement',s.id,s.driver_profile_id,(s.approved_at AT TIME ZONE 'Europe/London')::date,
 CASE WHEN h.held THEN 'locked_source_hold'
 WHEN cfg.enabled AND (s.approved_at AT TIME ZONE 'Europe/London')::date+cfg.overdue_days<(now() AT TIME ZONE 'Europe/London')::date THEN 'payment_overdue' ELSE 'payment_outstanding' END
 FROM driver_pay.locked_settlements s LEFT JOIN LATERAL(SELECT x.* FROM driver_pay.automation_settings x WHERE x.org_id=s.org_id AND x.driver_profile_id=s.driver_profile_id ORDER BY revision DESC LIMIT 1) cfg ON true
 LEFT JOIN driver_pay.evidence_checks k ON k.kind='settlement' AND k.source_id=s.id
 CROSS JOIN LATERAL(SELECT (driver_pay.settlement_balance(s.id)).due>0 owed OFFSET 0) b
 -- Live for anything owed, held or not yet checked. Fully paid pay uses its last background check.
 CROSS JOIN LATERAL(SELECT CASE WHEN k.clear AND NOT b.owed THEN false ELSE driver_pay.unreversed_hold(s.id) END held OFFSET 0) h
 WHERE s.org_id=p_org_id AND (h.held OR b.owed)
 UNION ALL
 -- Never let an old result pass as current: say so if the background check has stopped.
 SELECT 'check',p_org_id,NULL,(min(k.checked_at) AT TIME ZONE 'Europe/London')::date,'paid_work_check_delayed'
 FROM driver_pay.evidence_checks k WHERE k.org_id=p_org_id HAVING min(k.checked_at)<now()-interval '1 day'
 )
 SELECT to_jsonb(t) FROM tasks t ORDER BY service_date NULLS LAST,kind,source_id LIMIT 500;
END $function$;

CREATE OR REPLACE FUNCTION driver_pay.segment_clear(p_segment uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
 SELECT EXISTS(SELECT 1 FROM driver_pay.evidence_approvals e JOIN driver_pay.work_records w ON w.id=e.work_record_id WHERE e.segment_id=p_segment AND driver_pay.current_work_state(w)='current')
$function$;

CREATE OR REPLACE FUNCTION driver_pay.refresh_evidence_checks(p_before timestamptz, p_limit integer)
 RETURNS integer
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
DECLARE r record; result boolean; n integer:=0;
BEGIN
 -- Switched off: check nothing and record nothing.
 IF NOT driver_pay.feature_enabled() THEN RETURN 0; END IF;
 IF NOT pg_try_advisory_xact_lock(hashtextextended('driver_pay:evidence_checks:v1',0)) THEN RETURN 0; END IF;
 FOR r IN
  SELECT q.* FROM (
   (SELECT 1 turn,NULL::timestamptz checked_at,s.org_id,'settlement' kind,s.id source_id,true present FROM (SELECT x.id,x.org_id FROM driver_pay.locked_settlements x
     WHERE NOT EXISTS(SELECT 1 FROM driver_pay.evidence_checks k WHERE k.kind='settlement' AND k.source_id=x.id) OFFSET 0) s
    WHERE (driver_pay.settlement_balance(s.id)).due<=0 LIMIT p_limit)
   UNION ALL
   -- Work joins once its pay is locked, or 45 days after it was done. Until then the to-do list checks it live.
   (SELECT 1,NULL,a.org_id,'segment',a.segment_id,true FROM driver_pay.evidence_approvals a
    WHERE NOT EXISTS(SELECT 1 FROM driver_pay.evidence_checks k WHERE k.kind='segment' AND k.source_id=a.segment_id)
    AND (EXISTS(SELECT 1 FROM driver_pay.earning_events e JOIN driver_pay.locked_settlement_lines l ON l.org_id=e.org_id AND l.source_kind='earning' AND l.source_id=e.id WHERE e.approval_id=a.id)
     OR EXISTS(SELECT 1 FROM driver_pay.work_records w WHERE w.id=a.work_record_id AND w.work_date<(now() AT TIME ZONE 'Europe/London')::date-45)) LIMIT p_limit)
   UNION ALL
   (SELECT 2,k.checked_at,k.org_id,k.kind,k.source_id,CASE k.kind WHEN 'settlement' THEN EXISTS(SELECT 1 FROM driver_pay.locked_settlements s WHERE s.id=k.source_id) ELSE EXISTS(SELECT 1 FROM driver_pay.job_segments s WHERE s.id=k.source_id) END
    FROM driver_pay.evidence_checks k WHERE k.checked_at<p_before ORDER BY k.checked_at LIMIT p_limit)
  ) q ORDER BY q.turn,q.checked_at LIMIT p_limit
 LOOP
  n:=n+1;
  IF NOT r.present THEN DELETE FROM driver_pay.evidence_checks WHERE kind=r.kind AND source_id=r.source_id; CONTINUE; END IF;
  BEGIN
   result:=CASE r.kind WHEN 'settlement' THEN NOT driver_pay.unreversed_hold(r.source_id) ELSE driver_pay.segment_clear(r.source_id) END;
  EXCEPTION WHEN OTHERS THEN result:=false;  -- not clear: the to-do list checks it live
  END;
  INSERT INTO driver_pay.evidence_checks(org_id,kind,source_id,clear,checked_at) VALUES(r.org_id,r.kind,r.source_id,coalesce(result,false),clock_timestamp())
  ON CONFLICT(kind,source_id) DO UPDATE SET clear=excluded.clear,checked_at=excluded.checked_at;
 END LOOP;
 RETURN n;
END $function$;

CREATE OR REPLACE FUNCTION driver_pay.prepare_next_draft(p_before timestamptz)
 RETURNS text
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
DECLARE cfg driver_pay.automation_settings%ROWTYPE; m jsonb;
BEGIN
 -- Switched off: prepare nothing and record nothing.
 IF NOT driver_pay.feature_enabled() THEN RETURN NULL; END IF;
 IF NOT pg_try_advisory_xact_lock(hashtextextended('driver_pay:scheduled_drafts:v1',0)) THEN RETURN NULL; END IF;
 -- The driver who has waited longest, and not one already checked in this run.
 SELECT latest.* INTO cfg FROM (
  SELECT DISTINCT ON(org_id,driver_profile_id) * FROM driver_pay.automation_settings ORDER BY org_id,driver_profile_id,revision DESC
 ) latest LEFT JOIN driver_pay.automation_health h USING(org_id,driver_profile_id)
 WHERE latest.enabled AND (h.checked_at IS NULL OR h.checked_at<p_before) ORDER BY h.checked_at NULLS FIRST,latest.org_id,latest.driver_profile_id LIMIT 1;
 IF NOT FOUND THEN RETURN NULL; END IF;
 BEGIN
  m:=driver_pay.prepare_scheduled_draft(cfg);
 EXCEPTION WHEN SQLSTATE '22023' OR SQLSTATE '42501' OR unique_violation THEN
  -- Expected holds are visible without exposing raw SQL, PII or provider data.
  m:=jsonb_build_object('status','held','code',CASE WHEN SQLERRM LIKE 'DRIVER_PAY_%' THEN split_part(SQLERRM,':',1) ELSE 'review_required' END);
 WHEN OTHERS THEN
  m:=jsonb_build_object('status','error','code','scheduler_error_'||SQLSTATE);
 END;
 INSERT INTO driver_pay.automation_health(org_id,driver_profile_id,setting_id,checked_at,period_start,status,code)
 VALUES(cfg.org_id,cfg.driver_profile_id,cfg.id,clock_timestamp(),(m->>'period_start')::date,m->>'status',m->>'code')
 ON CONFLICT(org_id,driver_profile_id) DO UPDATE SET setting_id=excluded.setting_id,checked_at=excluded.checked_at,period_start=excluded.period_start,status=excluded.status,code=excluded.code;
 RETURN m->>'status';
END $function$;

CREATE OR REPLACE FUNCTION driver_pay.run_draft_scheduler()
 RETURNS integer
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
DECLARE began timestamptz:=clock_timestamp(); outcome text; n integer:=0;
BEGIN
 FOR i IN 1..20 LOOP
  outcome:=driver_pay.prepare_next_draft(began);
  EXIT WHEN outcome IS NULL;
  IF outcome='prepared' THEN n:=n+1; END IF;
 END LOOP;
 RETURN n;
END $function$;

CREATE OR REPLACE PROCEDURE driver_pay.run_scheduled_drafts()
 LANGUAGE plpgsql
AS $procedure$
-- Every driver who is due, one transaction each, so nobody else's pay work waits for the run.
-- Stops after 90 seconds. Whoever is left goes first next hour.
DECLARE began timestamptz:=pg_catalog.clock_timestamp();
BEGIN
 LOOP
  EXIT WHEN driver_pay.prepare_next_draft(began) IS NULL;
  COMMIT;
  EXIT WHEN pg_catalog.clock_timestamp()>began+interval '90 seconds';
 END LOOP;
END $procedure$;

CREATE OR REPLACE PROCEDURE driver_pay.run_evidence_checks()
 LANGUAGE plpgsql
AS $procedure$
-- Re-checks settled work that has waited two hours, longest first. Stops after 60 seconds.
DECLARE began timestamptz:=pg_catalog.clock_timestamp();
BEGIN
 LOOP
  EXIT WHEN driver_pay.refresh_evidence_checks(began-interval '2 hours',50)=0;
  COMMIT;
  EXIT WHEN pg_catalog.clock_timestamp()>began+interval '60 seconds';
 END LOOP;
END $procedure$;

REVOKE ALL ON FUNCTION driver_pay.touched_jobs(uuid,date,date) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION driver_pay.segment_clear(uuid) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION driver_pay.refresh_evidence_checks(timestamptz,integer) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION driver_pay.prepare_next_draft(timestamptz) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON PROCEDURE driver_pay.run_scheduled_drafts() FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON PROCEDURE driver_pay.run_evidence_checks() FROM PUBLIC,anon,authenticated,service_role;

DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM cron.job WHERE jobname='driver-pay-draft-scheduler') THEN PERFORM cron.unschedule('driver-pay-draft-scheduler'); END IF;
 PERFORM cron.schedule('driver-pay-draft-scheduler','17 * * * *','CALL driver_pay.run_scheduled_drafts();');
 IF EXISTS(SELECT 1 FROM cron.job WHERE jobname='driver-pay-evidence-checks') THEN PERFORM cron.unschedule('driver-pay-evidence-checks'); END IF;
 PERFORM cron.schedule('driver-pay-evidence-checks','7-59/15 * * * *','CALL driver_pay.run_evidence_checks();');
END $$;

-- The "already paid outside Axentra" rule must still be in every function that decides what is owed or still to do.
DO $$ DECLARE lost text; BEGIN
 SELECT string_agg(fn,', ' ORDER BY fn) INTO lost FROM (VALUES
  ('driver_pay.draft_sources(uuid,uuid,date)',1),
  ('driver_pay.draft_candidate(uuid,uuid,text,date)',2),
  ('driver_pay.final_candidate(uuid,uuid,date)',1),
  ('public.driver_pay_review_inbox(uuid)',1),
  ('public.driver_pay_jobs_to_review(uuid,integer,integer)',1),
  ('public.driver_pay_list_earnings(uuid,uuid,date,date,integer,integer)',1)
 ) v(fn,times) WHERE (SELECT (length(p.prosrc)-length(replace(p.prosrc,'driver_pay.paid_outside(','')))/length('driver_pay.paid_outside(') FROM pg_proc p WHERE p.oid=to_regprocedure(v.fn)) IS DISTINCT FROM v.times;
 IF lost IS NOT NULL THEN RAISE EXCEPTION 'DRIVER_PAY_PAID_OUTSIDE_RULE_LOST: %',lost; END IF;
END $$;
