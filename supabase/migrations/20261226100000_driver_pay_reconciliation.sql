-- No historical updates. Preserve the original cutoff and all financial records.
create table if not exists driver_pay.cutoff_revisions (
  revision bigint generated always as identity primary key,
  org_id uuid not null, driver_profile_id uuid not null, request_id uuid not null,
  starts_on date not null, previous_date date not null,
  verified_reference text not null, reason text not null, created_by uuid not null,
  created_at timestamptz not null default clock_timestamp(),
  unique(org_id, request_id), check(starts_on <> previous_date)
);
alter table driver_pay.cutoff_revisions enable row level security;
revoke all on driver_pay.cutoff_revisions from public, anon, authenticated, service_role;
drop trigger if exists immutable_cutoff_revisions on driver_pay.cutoff_revisions;
create trigger immutable_cutoff_revisions before update or delete or truncate on driver_pay.cutoff_revisions
for each statement execute function driver_pay.reject_agreement_mutation();
create or replace view driver_pay.effective_cutoffs as
select c.org_id,c.driver_profile_id,coalesce(r.starts_on,c.starts_on) starts_on,
 coalesce(r.request_id,c.request_id) request_id,coalesce(r.reason,c.reason) reason,
 coalesce(r.verified_reference,c.verified_reference) verified_reference,
 coalesce(r.created_at,c.created_at) created_at,coalesce(r.created_by,c.created_by) created_by
from driver_pay.settlement_cutoffs c left join lateral (
 select * from driver_pay.cutoff_revisions h where h.org_id=c.org_id and h.driver_profile_id=c.driver_profile_id
 order by revision desc limit 1
) r on true;
revoke all on driver_pay.effective_cutoffs from public,anon,authenticated,service_role;

create or replace function public.driver_pay_amend_unused_cutoff(p_org_id uuid,p_driver_profile_id uuid,
 p_expected_request uuid,p_starts_on date,p_verified_reference text,p_reason text,p_request_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare actor record; old_row driver_pay.effective_cutoffs%rowtype; entry driver_pay.cutoff_revisions%rowtype;
begin
 select * into actor from driver_pay.require_agreement_org(p_org_id,'driver_pay.settlements.cutoff');
 if actor.role is distinct from 'super_admin' then raise exception 'DRIVER_PAY_SUPER_ADMIN_ONLY'; end if;
 perform driver_pay.require_ledger_request(p_request_id,p_reason);
 if coalesce(length(trim(p_verified_reference)),0) not between 3 and 500 or length(trim(p_reason))<5
    or p_starts_on is null or not isfinite(p_starts_on) or p_starts_on<(now() at time zone 'Europe/London')::date-366
 then raise exception 'DRIVER_PAY_INVALID_CUTOFF'; end if;
 perform driver_pay.ledger_lock(p_org_id,p_driver_profile_id);
 select * into entry from driver_pay.cutoff_revisions where org_id=p_org_id and request_id=p_request_id;
 if found then
   if row(entry.driver_profile_id,entry.starts_on,entry.verified_reference,entry.reason)
     is distinct from row(p_driver_profile_id,p_starts_on,trim(p_verified_reference),trim(p_reason))
   then raise exception 'DRIVER_PAY_REQUEST_CONFLICT'; end if;
   return to_jsonb(entry);
 end if;
 select * into old_row from driver_pay.effective_cutoffs where org_id=p_org_id and driver_profile_id=p_driver_profile_id;
 if not found or old_row.request_id is distinct from p_expected_request or old_row.starts_on=p_starts_on
 then raise exception 'DRIVER_PAY_CUTOFF_CHANGED'; end if;
 if exists(select from driver_pay.opening_balances where driver_profile_id=p_driver_profile_id)
 or exists(select from driver_pay.settlement_periods where driver_profile_id=p_driver_profile_id)
 or exists(select from driver_pay.locked_settlements where driver_profile_id=p_driver_profile_id)
 or exists(select from driver_pay.external_payments where driver_profile_id=p_driver_profile_id)
 or exists(select from driver_pay.driver_credits where driver_profile_id=p_driver_profile_id)
 or exists(select from driver_pay.automation_settings where driver_profile_id=p_driver_profile_id)
 then raise exception 'DRIVER_PAY_CUTOFF_IN_USE'; end if;
 perform driver_pay.ledger_open_date(p_org_id,least(p_starts_on,old_row.starts_on));
 insert into driver_pay.cutoff_revisions(org_id,driver_profile_id,request_id,starts_on,previous_date,verified_reference,reason,created_by)
 values(p_org_id,p_driver_profile_id,p_request_id,p_starts_on,old_row.starts_on,trim(p_verified_reference),trim(p_reason),actor.user_id)
 returning * into entry;
 insert into driver_pay.audit_events(actor_user_id,actor_role,org_id,entity_type,entity_id,action,reason,new_values)
 values(actor.user_id,actor.role,p_org_id,'settlement_cutoff',p_driver_profile_id,'amended',entry.reason,to_jsonb(entry));
 return to_jsonb(entry);
end $$;
revoke all on function public.driver_pay_amend_unused_cutoff(uuid,uuid,uuid,date,text,text,uuid) from public,anon,service_role;
grant execute on function public.driver_pay_amend_unused_cutoff(uuid,uuid,uuid,date,text,text,uuid) to authenticated;

-- Keep RPC signatures and grants. Resolve the effective revision for every existing reader.
do $$
declare f record; body text;
begin
 for f in select p.oid,p.proname from pg_proc p where p.pronamespace in ('driver_pay'::regnamespace,'public'::regnamespace)
 and p.proname in ('driver_pay_workspace_cutoffs','urgent_candidate','driver_pay_record_payment','driver_pay_apply_available_credits',
 'driver_pay_verify_opening_balance','prepare_scheduled_draft','driver_pay_configure_automation','final_candidate','capture_operational_assignment')
 and p.prosrc like '%driver_pay.settlement_cutoffs%'
 loop
   body:=replace(pg_get_functiondef(f.oid),'driver_pay.settlement_cutoffs','driver_pay.effective_cutoffs');
   if f.proname='driver_pay_verify_opening_balance' then
     body:=replace(body,'SELECT starts_on INTO cutoff','PERFORM driver_pay.ledger_lock(p_org_id,p_driver_profile_id); SELECT starts_on INTO cutoff');
   end if;
   execute body;
 end loop;
end $$;

-- Use the delivery evidence date for completed movements and confirmation date for aborts.
-- Scheduling and rate locking continue to use their existing dates.
create or replace function driver_pay.service_day(j public.jobs) returns date
language sql stable set search_path='' as $$
 select coalesce(
 case when j.status='aborted' then
   (select max(b.confirmed_at at time zone 'Europe/London')::date from public.job_aborts b
    where b.org_id=j.org_id and b.job_id=j.id and b.run_id=j.current_run_id and b.reopened_at is null)
 else
   (select max(i.inspected_at at time zone 'Europe/London')::date from public.inspections i
    where i.org_id=j.org_id and i.job_id=j.id and i.run_id=j.current_run_id and i.archived_at is null and i.type='delivery')
 end,(j.completed_at at time zone 'Europe/London')::date,j.job_date)
$$;
revoke all on function driver_pay.service_day(public.jobs) from public,anon,authenticated,service_role;
-- Historical expenses retain their original provenance. A verified link fills a missing run only for pay.
create table if not exists driver_pay.funding_reviews (
 expense_id uuid primary key, org_id uuid not null, request_id uuid not null, run_id uuid not null,
 driver_profile_id uuid, funded_by text not null, reviewed_by uuid not null, reason text not null,
 reviewed_at timestamptz not null default clock_timestamp(), unique(org_id,request_id)
);
alter table driver_pay.funding_reviews enable row level security;
revoke all on driver_pay.funding_reviews from public,anon,authenticated,service_role;
drop trigger if exists immutable_funding_reviews on driver_pay.funding_reviews;
create trigger immutable_funding_reviews before update or delete or truncate on driver_pay.funding_reviews
for each statement execute function driver_pay.reject_agreement_mutation();

create or replace function public.driver_pay_confirm_funding(p_org_id uuid,p_expense_id uuid,p_driver_profile_id uuid,
 p_funded_by text,p_expected text,p_reason text,p_request_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare actor record; e public.expenses%rowtype; r driver_pay.funding_reviews%rowtype; run uuid;
begin
 select * into actor from driver_pay.require_agreement_org(p_org_id,'driver_pay.expenses.approve');
 if actor.role not in ('admin','super_admin') or actor.role is null then raise exception 'DRIVER_PAY_STAFF_ONLY'; end if;
 perform driver_pay.require_ledger_request(p_request_id,p_reason);
 if length(trim(p_reason))<5 or p_funded_by is null or p_funded_by not in ('driver_personal','company_card','company_account','customer','third_party')
 or ((p_funded_by='driver_personal') is distinct from (p_driver_profile_id is not null)) then raise exception 'DRIVER_PAY_FUNDING_INVALID'; end if;
 select * into e from public.expenses where id=p_expense_id and org_id=p_org_id and not is_test and not is_hidden for update;
 if not found then raise exception 'DRIVER_PAY_EXPENSE_NOT_FOUND'; end if;
 select * into r from driver_pay.funding_reviews where expense_id=e.id;
 if found then
   if row(r.org_id,r.request_id,r.driver_profile_id,r.funded_by,r.reason) is distinct from
      row(p_org_id,p_request_id,p_driver_profile_id,p_funded_by,trim(p_reason))
   then raise exception 'DRIVER_PAY_EXPENSE_CHANGED'; end if;
   return to_jsonb(r);
 end if;
 select current_run_id into run from public.jobs where id=e.job_id and org_id=p_org_id and not is_test and not is_hidden for share;
 if run is null or (e.run_id is not null and e.run_id<>run) or e.funded_by<>'unknown'
 or driver_pay.pay_hash(to_jsonb(e)||jsonb_build_object('review_run',run)) is distinct from p_expected
 or exists(select from driver_pay.expense_approvals where expense_id=e.id)
 then raise exception 'DRIVER_PAY_EXPENSE_CHANGED'; end if;
 perform driver_pay.ledger_open_date(p_org_id,e.date);
 if p_driver_profile_id is not null and not exists(
   select from driver_pay.job_segments s join lateral (
     select a.driver_profile_id from driver_pay.segment_assignments a where a.segment_id=s.id and a.org_id=p_org_id order by assignment_no desc limit 1
   ) a on true where s.org_id=p_org_id and s.job_id=e.job_id and s.run_id=run and a.driver_profile_id=p_driver_profile_id
 ) then raise exception 'DRIVER_PAY_CHECK_DRIVER_PLAN'; end if;
 insert into driver_pay.funding_reviews(expense_id,org_id,request_id,run_id,driver_profile_id,funded_by,reviewed_by,reason)
 values(e.id,p_org_id,p_request_id,run,p_driver_profile_id,p_funded_by,actor.user_id,trim(p_reason)) returning * into r;
 update public.expenses set funded_by=p_funded_by,claimant_driver_profile_id=p_driver_profile_id,
 incurred_by_driver_profile_id=coalesce(p_driver_profile_id,e.incurred_by_driver_profile_id) where id=e.id and org_id=p_org_id;
 insert into driver_pay.audit_events(actor_user_id,actor_role,org_id,entity_type,entity_id,action,reason,new_values)
 values(actor.user_id,actor.role,p_org_id,'expense',e.id,'funding_confirmed',r.reason,to_jsonb(r));
 return to_jsonb(r);
end $$;
revoke all on function public.driver_pay_confirm_funding(uuid,uuid,uuid,text,text,text,uuid) from public,anon,service_role;
grant execute on function public.driver_pay_confirm_funding(uuid,uuid,uuid,text,text,text,uuid) to authenticated;

-- An estimate calls the same engine as post_earning. It never writes an earning.
create or replace function public.driver_pay_preview_segment(p_org_id uuid,p_segment_id uuid,p_evidence_fingerprint text,p_approved_facts jsonb)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare m jsonb; v driver_pay.agreement_versions%rowtype;
begin
 perform driver_pay.require_agreement_org(p_org_id,'driver_pay.earnings.view');
 m:=driver_pay.evidence_candidate(p_org_id,p_segment_id);
 if m->>'fingerprint' is distinct from p_evidence_fingerprint then raise exception 'DRIVER_PAY_EVIDENCE_CHANGED'; end if;
 select * into strict v from driver_pay.agreement_versions where org_id=p_org_id and id=(m->>'agreement_version_id')::uuid;
 return driver_pay.calculate_v1(v.rules,v.currency,v.currency_exponent,v.vat_mode,trim_scale(v.vat_rate)::text,driver_pay.work_context(m,p_approved_facts));
end $$;
revoke all on function public.driver_pay_preview_segment(uuid,uuid,text,jsonb) from public,anon,service_role;
grant execute on function public.driver_pay_preview_segment(uuid,uuid,text,jsonb) to authenticated;

CREATE OR REPLACE FUNCTION public.driver_pay_set_pilot_cutoff(p_org_id uuid, p_driver_profile_id uuid, p_starts_on date, p_verified_reference text, p_reason text, p_request_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
 IF p_starts_on<(now() AT TIME ZONE 'Europe/London')::date-366 THEN RAISE EXCEPTION 'DRIVER_PAY_CUTOFF_TOO_OLD' USING ERRCODE='22023'; END IF;
 IF EXISTS(SELECT FROM driver_pay.settlement_cutoffs WHERE org_id=p_org_id AND driver_profile_id=p_driver_profile_id) THEN RAISE EXCEPTION 'DRIVER_PAY_CUTOFF_EXISTS'; END IF;
 INSERT INTO driver_pay.settlement_cutoffs(org_id,driver_profile_id,starts_on,verified_reference,reason,created_by,request_id)
 VALUES(p_org_id,p_driver_profile_id,p_starts_on,btrim(p_verified_reference),btrim(p_reason),a.user_id,p_request_id) RETURNING * INTO c;
 INSERT INTO driver_pay.audit_events(actor_user_id,actor_role,org_id,entity_type,entity_id,action,reason,new_values) VALUES(a.user_id,a.role,p_org_id,'settlement_cutoff',p_driver_profile_id,'configured',c.reason,to_jsonb(c));
 RETURN to_jsonb(c);
END $function$;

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
  AND driver_pay.current_work_state(w)='current' AND NOT EXISTS(SELECT 1 FROM driver_pay.evidence_approvals a WHERE a.work_record_id=w.id)),'[]'::jsonb);
 exceptions:=exceptions||coalesce((SELECT jsonb_agg(x ORDER BY x->>'source_id') FROM driver_pay.draft_expense_exceptions(p_org_id,p_driver_id,greatest(cutoff,p_start),ending) x),'[]'::jsonb);
 exceptions:=exceptions||coalesce((SELECT jsonb_agg(jsonb_build_object('kind','job','source_id',j.id,'source_date',driver_pay.service_day(j),'exception','job_evidence_or_agreement_review_required') ORDER BY j.id)
  FROM public.jobs j WHERE j.org_id=p_org_id AND NOT j.is_test AND NOT j.is_hidden AND j.driver_id=p_driver_id AND j.current_run_id IS NOT NULL AND (driver_pay.service_day(j) IS NULL OR (driver_pay.service_day(j)>=greatest(cutoff,p_start) AND driver_pay.service_day(j)<ending))
  AND j.status IN ('delivery_complete','pod_ready','completed','aborted')
  AND NOT EXISTS(SELECT 1 FROM driver_pay.job_segments z JOIN driver_pay.work_records w ON w.segment_id=z.id JOIN driver_pay.evidence_approvals a ON a.work_record_id=w.id
   WHERE z.job_id=j.id AND z.run_id=j.current_run_id AND w.driver_profile_id=p_driver_id AND driver_pay.current_work_state(w)='current')),'[]'::jsonb);
 -- Split legs must not disappear just because the operational job has a
 -- different primary driver. A closed cycle must surface every current leg.
 exceptions:=exceptions||coalesce((SELECT jsonb_agg(jsonb_build_object('kind','segment','source_id',s.id,'source_date',driver_pay.service_day(j),'exception','split_leg_evidence_review_required') ORDER BY s.id)
 FROM driver_pay.job_segments s JOIN public.jobs j ON j.id=s.job_id AND j.org_id=s.org_id AND j.current_run_id=s.run_id
 JOIN LATERAL(SELECT x.driver_profile_id FROM driver_pay.segment_assignments x WHERE x.segment_id=s.id ORDER BY assignment_no DESC LIMIT 1) a ON true
 WHERE s.org_id=p_org_id AND a.driver_profile_id=p_driver_id AND j.driver_id IS DISTINCT FROM p_driver_id AND NOT j.is_hidden AND NOT j.is_test
 AND j.status IN ('delivery_complete','pod_ready','completed','aborted') AND (driver_pay.service_day(j) IS NULL OR (driver_pay.service_day(j)>=greatest(cutoff,p_start) AND driver_pay.service_day(j)<ending))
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
END $function$;

CREATE OR REPLACE FUNCTION public.driver_pay_review_inbox(p_org_id uuid)
 RETURNS SETOF jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
 PERFORM driver_pay.require_agreement_org(p_org_id,'driver_pay.automation.view');
 PERFORM driver_pay.require_agreement_org(p_org_id,'driver_pay.segments.view');
 PERFORM driver_pay.require_agreement_org(p_org_id,'driver_pay.earnings.view');
 PERFORM driver_pay.require_agreement_org(p_org_id,'driver_pay.expenses.view');
 PERFORM driver_pay.require_agreement_org(p_org_id,'driver_pay.settlements.view');
 PERFORM driver_pay.require_agreement_org(p_org_id,'driver_pay.payments.view');
 RETURN QUERY WITH tasks AS (
 SELECT 'job' kind,j.id source_id,j.driver_id driver_profile_id,driver_pay.service_day(j) service_date,
 CASE WHEN j.status IN ('new','assigned','ready_for_pickup') THEN 'financial_plan_required' ELSE 'job_evidence_or_plan_required' END code
 FROM public.jobs j JOIN driver_pay.effective_cutoffs c ON c.org_id=j.org_id AND c.driver_profile_id=j.driver_id
 WHERE j.org_id=p_org_id AND NOT j.is_test AND NOT j.is_hidden AND (driver_pay.service_day(j)>=c.starts_on OR driver_pay.service_day(j) IS NULL) AND j.current_run_id IS NOT NULL
 AND j.status IN ('new','ready_for_pickup','assigned','pickup_in_progress','pickup_complete','in_transit','delivery_in_progress','delivery_complete','pod_ready','completed','aborted')
 AND NOT EXISTS(SELECT 1 FROM driver_pay.job_segments s WHERE s.org_id=j.org_id AND s.job_id=j.id AND s.run_id=j.current_run_id)
 UNION ALL
 SELECT 'segment',s.id,a.driver_profile_id,driver_pay.service_day(j),
 CASE WHEN s.segment_no=1 AND j.driver_id IS DISTINCT FROM a.driver_profile_id THEN 'assignment_review_required' WHEN a.agreement_version_id IS NULL THEN 'missing_agreement' WHEN s.route_source='unavailable' THEN 'route_review_required' ELSE 'evidence_review_required' END
 FROM driver_pay.job_segments s JOIN public.jobs j ON j.id=s.job_id AND j.org_id=s.org_id AND j.current_run_id=s.run_id
 JOIN LATERAL (SELECT x.* FROM driver_pay.segment_assignments x WHERE x.segment_id=s.id ORDER BY x.assignment_no DESC LIMIT 1) a ON true
 JOIN driver_pay.effective_cutoffs c ON c.org_id=s.org_id AND c.driver_profile_id=a.driver_profile_id
 WHERE s.org_id=p_org_id AND NOT j.is_test AND NOT j.is_hidden AND (driver_pay.service_day(j)>=c.starts_on OR driver_pay.service_day(j) IS NULL)
 AND (s.segment_no=1 AND j.driver_id IS DISTINCT FROM a.driver_profile_id OR a.agreement_version_id IS NULL OR s.route_source='unavailable' OR j.status IN ('delivery_complete','pod_ready','completed','aborted') AND NOT EXISTS(SELECT 1 FROM driver_pay.evidence_approvals e JOIN driver_pay.work_records w ON w.id=e.work_record_id WHERE e.segment_id=s.id AND driver_pay.current_work_state(w)='current'))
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
 CASE WHEN driver_pay.unreversed_hold(s.id) THEN 'locked_source_hold'
 WHEN cfg.enabled AND (s.approved_at AT TIME ZONE 'Europe/London')::date+cfg.overdue_days<(now() AT TIME ZONE 'Europe/London')::date THEN 'payment_overdue' ELSE 'payment_outstanding' END
 FROM driver_pay.locked_settlements s LEFT JOIN LATERAL(SELECT x.* FROM driver_pay.automation_settings x WHERE x.org_id=s.org_id AND x.driver_profile_id=s.driver_profile_id ORDER BY revision DESC LIMIT 1) cfg ON true
 WHERE s.org_id=p_org_id AND ((driver_pay.settlement_amounts(s.id)->>'due_minor')::numeric>0 OR driver_pay.unreversed_hold(s.id))
 )
 SELECT to_jsonb(t) FROM tasks t ORDER BY service_date NULLS LAST,kind,source_id LIMIT 500;
END $function$;

CREATE OR REPLACE FUNCTION driver_pay.draft_expense_exceptions(p_org_id uuid, p_driver_id uuid, p_start date, p_end date)
 RETURNS SETOF jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
 SELECT jsonb_build_object('kind','expense','source_id',e.id,'source_date',e.date,
 'exception',CASE WHEN e.funded_by='unknown' THEN 'expense_funding_review_required' ELSE 'expense_approval_required' END)
 FROM public.expenses e WHERE e.org_id=p_org_id AND (e.claimant_driver_profile_id=p_driver_id OR (e.claimant_driver_profile_id IS NULL AND e.funded_by='unknown' AND EXISTS(SELECT FROM public.jobs j WHERE j.id=e.job_id AND j.org_id=p_org_id AND j.driver_id=p_driver_id AND NOT j.is_hidden AND NOT j.is_test))) AND e.date>=p_start AND e.date<p_end
 AND NOT e.is_test AND NOT e.is_hidden AND e.funded_by IN ('unknown','driver_personal') AND NOT EXISTS(SELECT 1 FROM driver_pay.expense_approvals a WHERE a.expense_id=e.id)
$function$;

CREATE OR REPLACE FUNCTION public.driver_pay_workspace_jobs(p_org_id uuid, p_from date, p_to date)
 RETURNS SETOF jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
 SET "TimeZone" TO 'UTC'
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
 SELECT jsonb_build_object('id',j.id,'run_id',j.current_run_id,'reference',coalesce(nullif(j.external_job_number,''),j.vehicle_reg),'vehicle_reg',j.vehicle_reg,
 'job_date',driver_pay.service_day(j),'status',j.status,'driver_profile_id',j.driver_id,'planned_miles',CASE WHEN s.n>0 AND s.known=s.n THEN s.total::text
  WHEN s.n=0 AND j.maps_validated AND j.route_eta_minutes IS NOT NULL AND j.route_distance_miles>=0 THEN j.route_distance_miles::text ELSE NULL END,
 'planned_source',CASE WHEN s.n>0 AND s.known=s.n THEN 'locked_segments' WHEN s.n=0 AND j.maps_validated AND j.route_eta_minutes IS NOT NULL AND j.route_distance_miles>=0 THEN 'operational_route_only' ELSE 'unknown' END,
 'odometer_miles',CASE WHEN i.pn=1 AND i.dn=1 AND i.pickup>=0 AND i.delivery>=i.pickup THEN (i.delivery::numeric-i.pickup)::text ELSE NULL END,
 'segment_count',s.n,'segments',s.rows,'direct_earnings',coalesce(cost.rows,'[]'::jsonb),'logged_expenses',coalesce(exp.rows,'[]'::jsonb))
 FROM public.jobs j
 CROSS JOIN LATERAL (SELECT count(*) n,count(z.planned_road_miles) known,sum(z.planned_road_miles) total,
 coalesce(jsonb_agg(jsonb_build_object('id',z.id,'segment_no',z.segment_no,'planned_miles',z.planned_road_miles::text,
 'pickup_address',z.pickup_address,'delivery_address',z.delivery_address,'route_source',z.route_source,'driver_profile_id',a.driver_profile_id,'agreement_version_id',a.agreement_version_id) ORDER BY z.segment_no),'[]') rows
 FROM driver_pay.job_segments z LEFT JOIN LATERAL (SELECT x.driver_profile_id,x.agreement_version_id FROM driver_pay.segment_assignments x WHERE x.segment_id=z.id ORDER BY x.assignment_no DESC LIMIT 1) a ON true
 WHERE z.org_id=p_org_id AND z.job_id=j.id AND z.run_id=j.current_run_id) s
 CROSS JOIN LATERAL (SELECT count(*) FILTER(WHERE x.type='pickup') pn,count(*) FILTER(WHERE x.type='delivery') dn,
 max(x.odometer) FILTER(WHERE x.type='pickup') pickup,max(x.odometer) FILTER(WHERE x.type='delivery') delivery
 FROM public.inspections x WHERE x.org_id=p_org_id AND x.job_id=j.id AND x.run_id=j.current_run_id AND x.archived_at IS NULL) i
 LEFT JOIN LATERAL (SELECT jsonb_agg(to_jsonb(t) ORDER BY currency,currency_exponent) rows FROM
   (SELECT e.currency,e.currency_exponent,sum(e.gross_minor)::text gross_minor
   FROM driver_pay.earning_events e JOIN driver_pay.evidence_approvals ap ON ap.id=e.approval_id AND ap.org_id=e.org_id
   JOIN driver_pay.work_records w ON w.id=ap.work_record_id AND w.org_id=e.org_id
   WHERE e.org_id=p_org_id AND w.job_id=j.id AND w.run_id=j.current_run_id AND driver_pay.earning_state(e)='payable'
   GROUP BY e.currency,e.currency_exponent) t) cost ON true
 LEFT JOIN LATERAL (SELECT jsonb_agg(to_jsonb(t) ORDER BY currency) rows FROM
  (SELECT e.currency,sum(e.amount)::text amount FROM public.expenses e WHERE e.org_id=p_org_id AND e.job_id=j.id AND NOT e.is_hidden AND NOT e.is_test GROUP BY e.currency) t) exp ON true
 WHERE j.org_id=p_org_id AND NOT j.is_test AND NOT j.is_hidden AND driver_pay.service_day(j) BETWEEN p_from AND p_to
 ORDER BY driver_pay.service_day(j) DESC NULLS LAST,j.id;
END $function$;

CREATE OR REPLACE FUNCTION public.driver_pay_list_work_records(p_org_id uuid, p_driver_profile_id uuid DEFAULT NULL::uuid)
 RETURNS SETOF jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
 PERFORM driver_pay.require_agreement_org(p_org_id,'driver_pay.earnings.view');
 RETURN QUERY SELECT to_jsonb(w)||jsonb_build_object('job_reference',(SELECT j.external_job_number FROM public.jobs j WHERE j.id=w.job_id AND j.org_id=p_org_id),'source_state',driver_pay.current_work_state(w),'review_state',CASE WHEN EXISTS(SELECT 1 FROM driver_pay.evidence_approvals a WHERE a.work_record_id=w.id) THEN 'approved' ELSE 'pending' END)
 FROM driver_pay.work_records w WHERE w.org_id=p_org_id AND (p_driver_profile_id IS NULL OR w.driver_profile_id=p_driver_profile_id) ORDER BY w.recorded_at DESC,w.id;
END $function$;

CREATE OR REPLACE FUNCTION public.driver_pay_list_earnings(p_org_id uuid, p_driver_profile_id uuid DEFAULT NULL::uuid)
 RETURNS SETOF jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
 PERFORM driver_pay.require_agreement_org(p_org_id,'driver_pay.earnings.view');
 RETURN QUERY SELECT driver_pay.earning_json(e)||jsonb_build_object('job_reference',(SELECT j.external_job_number FROM driver_pay.work_records w JOIN public.jobs j ON j.id=w.job_id AND j.org_id=w.org_id WHERE w.id=(e.source_manifest->>'work_record_id')::uuid AND w.org_id=p_org_id),'eligibility',driver_pay.earning_state(e)) FROM driver_pay.earning_events e
 WHERE e.org_id=p_org_id AND (p_driver_profile_id IS NULL OR e.driver_profile_id=p_driver_profile_id) ORDER BY e.created_at DESC,e.id;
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
 IF EXISTS(SELECT 1 FROM driver_pay.expense_approvals x CROSS JOIN LATERAL jsonb_array_elements(x.manifest->'receipts') old_r
   CROSS JOIN LATERAL jsonb_array_elements(receipts) new_r WHERE x.org_id=p_org_id AND x.expense_id<>e.id AND old_r->>'identity'=new_r->>'identity') THEN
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

CREATE OR REPLACE FUNCTION public.driver_pay_list_expense_reviews(p_org_id uuid, p_driver_profile_id uuid DEFAULT NULL::uuid)
 RETURNS SETOF jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
 PERFORM driver_pay.require_agreement_org(p_org_id,'driver_pay.expenses.view');
 RETURN QUERY SELECT jsonb_build_object('id',e.id,'job_id',e.job_id,'run_id',e.run_id,'driver_profile_id',e.claimant_driver_profile_id,
 'job_reference',j.external_job_number,'review_key',driver_pay.pay_hash(to_jsonb(e)||jsonb_build_object('review_run',j.current_run_id)),'date',e.date,'category',e.category,'amount',e.amount::text,'currency',e.currency,'funded_by',e.funded_by,'ownership_source',e.ownership_source,
 'receipt_count',(SELECT count(*) FROM public.expense_receipts r WHERE r.expense_id=e.id AND nullif(btrim(r.url),'') IS NOT NULL),
 'segment_ids',coalesce((SELECT jsonb_agg(s.id ORDER BY s.segment_no) FROM driver_pay.job_segments s WHERE s.job_id=e.job_id AND s.org_id=e.org_id AND s.run_id=coalesce(e.run_id,fr.run_id)
  AND EXISTS(SELECT 1 FROM driver_pay.segment_assignments a2 WHERE a2.segment_id=s.id AND a2.driver_profile_id=e.claimant_driver_profile_id)),'[]'::jsonb),
 'approval',CASE WHEN a.id IS NULL THEN NULL ELSE to_jsonb(a)||jsonb_build_object('gross_minor',a.gross_minor::text,'eligibility',driver_pay.expense_eligibility(a)) END,
 'state',CASE WHEN a.id IS NOT NULL THEN driver_pay.expense_eligibility(a) WHEN e.funded_by='unknown' THEN 'funding_review_required' WHEN e.claimant_driver_profile_id IS NULL OR e.funded_by<>'driver_personal' THEN 'not_reimbursable' ELSE 'pending_review' END)
 FROM public.expenses e JOIN public.jobs j ON j.id=e.job_id AND j.org_id=e.org_id LEFT JOIN driver_pay.funding_reviews fr ON fr.expense_id=e.id AND fr.org_id=e.org_id LEFT JOIN driver_pay.expense_approvals a ON a.expense_id=e.id AND a.org_id=e.org_id
 WHERE e.org_id=p_org_id AND NOT e.is_test AND NOT e.is_hidden AND (p_driver_profile_id IS NULL OR e.claimant_driver_profile_id=p_driver_profile_id)
 ORDER BY e.date DESC,e.id;
END $function$;

CREATE OR REPLACE FUNCTION driver_pay.scoped_lines(p_org uuid, p_from date, p_to date, p_jobs uuid[])
 RETURNS SETOF jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
WITH jobs AS MATERIALIZED (
 SELECT j.id,j.current_run_id,j.driver_id,j.job_date,
 CASE WHEN j.status='aborted' THEN (SELECT b.approved_amount FROM public.job_aborts b WHERE b.org_id=j.org_id AND b.job_id=j.id AND b.run_id=j.current_run_id AND b.reopened_at IS NULL AND b.finance_status='approved')
 ELSE p.total_price + coalesce((SELECT sum(r.amount_charged) FROM public.invoice_expenses r WHERE r.job_id=j.id AND NOT r.voided),0) END price
 FROM public.jobs j LEFT JOIN public.job_pricing p ON p.job_id=j.id AND p.org_id=j.org_id
 WHERE j.org_id=p_org AND NOT j.is_hidden AND NOT j.is_test AND j.status IN ('delivery_complete','pod_ready','completed','aborted')
 AND ((p_jobs IS NOT NULL AND j.id=ANY(p_jobs)) OR (p_jobs IS NULL AND driver_pay.service_day(j) BETWEEN p_from AND p_to))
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
), roots AS (
 SELECT e.*,coalesce(r.approval_id,e.approval_id) root_approval,coalesce(r.source_manifest,e.source_manifest) root_manifest,coalesce(r.event_kind,e.event_kind) root_kind
 FROM driver_pay.earning_events e LEFT JOIN driver_pay.earning_events r ON r.id=e.related_earning_id AND r.org_id=e.org_id
 WHERE e.org_id=p_org
 AND NOT EXISTS(SELECT 1 FROM driver_pay.locked_settlement_lines l JOIN driver_pay.settlement_corrections c ON c.line_id=l.id WHERE l.org_id=e.org_id AND l.source_kind='earning' AND l.source_id=e.id AND NOT EXISTS(SELECT 1 FROM driver_pay.correction_details d WHERE d.correction_id=c.id))
), targets AS (
 SELECT e.id earning_id,e.driver_profile_id,w.job_id,w.run_id,w.id work_id,driver_pay.corrected_gross(p_org,'earning',e.id,e.gross_minor) gross_minor,e.currency,e.currency_exponent
 FROM roots e JOIN driver_pay.evidence_approvals a ON a.id=e.root_approval AND a.org_id=p_org
 JOIN driver_pay.work_records w ON w.id=a.work_record_id AND w.org_id=p_org
 UNION ALL
 SELECT e.id,e.driver_profile_id,w.job_id,w.run_id,w.id,driver_pay.corrected_gross(p_org,'earning',e.id,e.gross_minor) gross_minor,e.currency,e.currency_exponent
 FROM roots e CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN e.root_kind IN ('day','retainer') THEN coalesce(e.root_manifest->'work_sources','[]') ELSE '[]' END) src
 JOIN driver_pay.work_records w ON w.id=(src->>'work_record_id')::uuid AND w.org_id=p_org
), share AS (
 SELECT t.*,row_number() OVER(PARTITION BY earning_id ORDER BY work_id) rn,count(*) OVER(PARTITION BY earning_id) n FROM targets t
), remuneration AS (
 SELECT t.job_id,t.driver_profile_id,CASE WHEN t.currency='GBP' AND t.currency_exponent=2 AND driver_pay.source_current(p_org,'earning',e.id)='payable' THEN div(t.gross_minor*t.rn,t.n)-div(t.gross_minor*(t.rn-1),t.n)
 WHEN t.currency='GBP' AND t.currency_exponent=2 AND driver_pay.source_current(p_org,'earning',e.id)='approved_aggregate_source' THEN 0 ELSE NULL END amount,
 CASE WHEN t.currency<>'GBP' OR t.currency_exponent<>2 THEN 'non_gbp_earning_excluded'
 WHEN driver_pay.source_current(p_org,'earning',e.id) NOT IN ('payable','approved_aggregate_source') THEN 'held_earning_excluded' ELSE NULL END issue
 FROM share t JOIN jobs j ON j.id=t.job_id AND j.current_run_id=t.run_id JOIN driver_pay.earning_events e ON e.id=t.earning_id AND e.org_id=p_org
), expense AS (
 SELECT j.id job_id,
 CASE WHEN e.funded_by='driver_personal' THEN a.driver_profile_id
 WHEN EXISTS(SELECT 1 FROM legs l WHERE l.job_id=j.id AND l.driver_profile_id=e.incurred_by_driver_profile_id) THEN e.incurred_by_driver_profile_id ELSE NULL END driver_profile_id,
 CASE WHEN e.currency<>'GBP' THEN NULL
 WHEN e.funded_by IN ('company_card','company_account') THEN trunc(e.amount*100)
 WHEN e.funded_by='driver_personal' AND a.currency='GBP' AND a.currency_exponent=2 AND driver_pay.source_current(p_org,'expense',a.id)='payable' AND NOT EXISTS(SELECT 1 FROM driver_pay.locked_settlement_lines l JOIN driver_pay.settlement_corrections c ON c.line_id=l.id WHERE l.org_id=p_org AND l.source_kind='expense' AND l.source_id=a.id AND NOT EXISTS(SELECT 1 FROM driver_pay.correction_details d WHERE d.correction_id=c.id)) THEN driver_pay.corrected_gross(p_org,'expense',a.id,a.gross_minor) ELSE NULL END amount,
 CASE WHEN e.currency<>'GBP' THEN 'non_gbp_expense_excluded'
 WHEN e.funded_by IN ('company_card','company_account') THEN CASE WHEN EXISTS(SELECT 1 FROM legs l WHERE l.job_id=j.id AND l.driver_profile_id=e.incurred_by_driver_profile_id) THEN NULL ELSE 'unallocated_company_expense' END
 WHEN e.funded_by='driver_personal' AND a.currency='GBP' AND a.currency_exponent=2 AND driver_pay.source_current(p_org,'expense',a.id)='payable' AND NOT EXISTS(SELECT 1 FROM driver_pay.locked_settlement_lines l JOIN driver_pay.settlement_corrections c ON c.line_id=l.id WHERE l.org_id=p_org AND l.source_kind='expense' AND l.source_id=a.id AND NOT EXISTS(SELECT 1 FROM driver_pay.correction_details d WHERE d.correction_id=c.id)) THEN NULL
 ELSE 'expense_review_required' END issue
 FROM jobs j JOIN public.expenses e ON e.job_id=j.id AND e.org_id=p_org AND NOT e.is_test AND NOT e.is_hidden
 LEFT JOIN driver_pay.expense_approvals a ON a.expense_id=e.id AND a.org_id=p_org
 WHERE e.funded_by IN ('company_card','company_account','driver_personal','unknown')
), pending AS (
 SELECT j.id job_id,l.driver_profile_id,'work_review_required' issue
 FROM jobs j JOIN legs l ON l.job_id=j.id
 WHERE NOT EXISTS(SELECT 1 FROM driver_pay.work_records w JOIN driver_pay.evidence_approvals a ON a.work_record_id=w.id
 JOIN driver_pay.job_segments s ON s.id=w.segment_id AND s.segment_no=l.segment_no
 WHERE w.org_id=p_org AND w.job_id=j.id AND w.run_id=j.current_run_id AND w.driver_profile_id=l.driver_profile_id AND driver_pay.current_work_state(w)='current')
 UNION ALL
 SELECT j.id,w.driver_profile_id,'aggregate_review_required'
 FROM jobs j JOIN driver_pay.work_records w ON w.org_id=p_org AND w.job_id=j.id AND w.run_id=j.current_run_id
 JOIN driver_pay.evidence_approvals a ON a.work_record_id=w.id JOIN driver_pay.agreement_versions av ON av.id=w.agreement_version_id
 CROSS JOIN LATERAL(SELECT DISTINCT CASE WHEN r->>'kind'='retainer' THEN 'retainer' ELSE 'day' END kind FROM jsonb_array_elements(av.rules->'components') r WHERE r->>'kind' IN ('per_day','daily_guarantee','retainer')) k
 WHERE w.event='segment' AND driver_pay.current_work_state(w)='current'
 AND NOT EXISTS(SELECT 1 FROM driver_pay.earning_events e WHERE e.org_id=p_org AND e.driver_profile_id=w.driver_profile_id AND e.event_kind=k.kind AND e.source_manifest->'work_sources' @> jsonb_build_array(jsonb_build_object('work_record_id',w.id)) AND driver_pay.earning_state(e)='payable')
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

REVOKE ALL ON FUNCTION driver_pay.scoped_lines(uuid,date,date,uuid[]) FROM public,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION driver_pay.profitability_lines(p_org uuid, p_from date, p_to date)
 RETURNS SETOF jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$ SELECT * FROM driver_pay.scoped_lines(p_org,p_from,p_to,NULL) $function$;

CREATE OR REPLACE FUNCTION public.driver_pay_profitability(p_org_id uuid, p_from date, p_to date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE lines jsonb; rows jsonb; totals jsonb;
BEGIN
 PERFORM driver_pay.require_agreement_org(p_org_id,'driver_pay.profitability.view');
 PERFORM driver_pay.require_agreement_org(p_org_id,'driver_pay.earnings.view');
 PERFORM driver_pay.require_agreement_org(p_org_id,'driver_pay.expenses.view');
 PERFORM driver_pay.require_agreement_org(p_org_id,'driver_pay.segments.view');
 IF p_from IS NULL OR p_to IS NULL OR NOT isfinite(p_from) OR NOT isfinite(p_to) OR p_from>p_to OR p_to-p_from>92 OR p_to>(now() AT TIME ZONE 'Europe/London')::date THEN RAISE EXCEPTION 'DRIVER_PAY_INVALID_PROFITABILITY_RANGE' USING ERRCODE='22023'; END IF;
 IF (SELECT count(*) FROM public.jobs j WHERE j.org_id=p_org_id AND driver_pay.service_day(j) BETWEEN p_from AND p_to)>2000 THEN RAISE EXCEPTION 'DRIVER_PAY_NARROW_PROFITABILITY_RANGE' USING ERRCODE='22023'; END IF;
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

-- The control desk and job detail use exactly the same allocations as Driver Pay.
create or replace function public.driver_pay_job_costs(p_jobs uuid[])
returns setof jsonb language plpgsql stable security definer set search_path='' as $$
declare tenant uuid;
begin
 if cardinality(p_jobs)>500 then raise exception 'DRIVER_PAY_TOO_MANY_JOBS'; end if;
 for tenant in select distinct j.org_id from public.jobs j where j.id=any(p_jobs) and j.org_id is not null loop
  perform driver_pay.require_agreement_org(tenant,'driver_pay.profitability.view');
  perform driver_pay.require_agreement_org(tenant,'driver_pay.earnings.view');
  perform driver_pay.require_agreement_org(tenant,'driver_pay.expenses.view');
  perform driver_pay.require_agreement_org(tenant,'driver_pay.segments.view');
  return query select * from driver_pay.scoped_lines(tenant,null,null,p_jobs);
 end loop;
end $$;
revoke all on function public.driver_pay_job_costs(uuid[]) from public,anon,service_role;
grant execute on function public.driver_pay_job_costs(uuid[]) to authenticated;
-- Block incomplete signed submissions before they are reported as completed.
-- Existing unsigned inspections are left intact for recovery.
create or replace function driver_pay.check_delivery_signatures() returns trigger
language plpgsql set search_path='' as $$
begin
 if new.type='delivery' and new.archived_at is null and
   (new.submission_session_id is not null or (tg_op='UPDATE' and old.driver_signature_url is not null and old.customer_signature_url is not null))
   and (nullif(btrim(new.driver_signature_url),'') is null or nullif(btrim(new.customer_signature_url),'') is null)
 then raise exception 'DRIVER_PAY_DELIVERY_SIGNATURES_REQUIRED' using errcode='22023'; end if;
 return new;
end $$;
revoke all on function driver_pay.check_delivery_signatures() from public,anon,authenticated,service_role;
drop trigger if exists require_signed_delivery_submission on public.inspections;
create trigger require_signed_delivery_submission before insert or update of driver_signature_url,customer_signature_url,submission_session_id
on public.inspections for each row execute function driver_pay.check_delivery_signatures();

-- A changed signed inspection, removal, changed assignment or altered old photo
-- always remains held. Approval of additions binds to the exact reviewed manifest.
create table if not exists driver_pay.evidence_addenda (
 org_id uuid not null, work_id uuid not null references driver_pay.work_records(id),
 fingerprint text not null, manifest jsonb not null, request_id uuid not null,
 reviewed_by uuid not null, reason text not null, reviewed_at timestamptz not null default clock_timestamp(),
 primary key(work_id,fingerprint), unique(org_id,request_id)
);
alter table driver_pay.evidence_addenda enable row level security;
revoke all on driver_pay.evidence_addenda from public,anon,authenticated,service_role;
drop trigger if exists immutable_evidence_addenda on driver_pay.evidence_addenda;
create trigger immutable_evidence_addenda before update or delete or truncate on driver_pay.evidence_addenda
for each statement execute function driver_pay.reject_agreement_mutation();

create or replace function driver_pay.additions_only(original jsonb, candidate jsonb) returns boolean language sql immutable set search_path='' as $$
 select (original - array['fingerprint','photo_hashes','damage_hashes','evidence_hashes']) =
        (candidate - array['fingerprint','photo_hashes','damage_hashes','evidence_hashes'])
 and (candidate-'fingerprint') @> (original-'fingerprint')
 and (candidate-'fingerprint') <> (original-'fingerprint')
$$;
revoke all on function driver_pay.additions_only(jsonb,jsonb) from public,anon,authenticated,service_role;

create or replace function public.driver_pay_review_additions(p_org_id uuid,p_work_record_id uuid,p_expected text default null,
 p_request_id uuid default null,p_reason text default null) returns jsonb language plpgsql security definer set search_path='' as $$
declare w driver_pay.work_records%rowtype; actor record; m jsonb; info jsonb; previous jsonb;
begin
 select * into actor from driver_pay.require_agreement_org(p_org_id,'driver_pay.earnings.approve');
 select * into strict w from driver_pay.work_records where org_id=p_org_id and id=p_work_record_id;
 perform 1 from public.jobs where org_id=p_org_id and id=w.job_id for update;
 perform driver_pay.ledger_lock(p_org_id,w.driver_profile_id);
 if p_request_id is not null and exists(select from driver_pay.evidence_addenda where org_id=p_org_id and work_id=w.id and request_id=p_request_id and fingerprint=p_expected and reason=trim(p_reason)) then return jsonb_build_object('reviewed',true); end if;
 if not exists(select from driver_pay.evidence_approvals where work_record_id=w.id)
 or driver_pay.current_work_state(w)<>'held:DRIVER_PAY_EVIDENCE_CHANGED'
 then raise exception 'DRIVER_PAY_REVIEW_NO_LONGER_CURRENT'; end if;
 m:=driver_pay.evidence_candidate(p_org_id,w.segment_id);
 select manifest into previous from driver_pay.evidence_addenda where work_id=w.id order by reviewed_at desc limit 1;
 previous:=coalesce(previous,w.evidence_manifest);
 if driver_pay.additions_only(previous,m) is not true then raise exception 'Changed or removed evidence requires a separate financial review.'; end if;
 info:=jsonb_build_object('fingerprint',m->>'fingerprint',
 'photos',jsonb_array_length(m->'photo_hashes')-jsonb_array_length(previous->'photo_hashes'),
 'damage',jsonb_array_length(m->'damage_hashes')-jsonb_array_length(previous->'damage_hashes'),
 'other',jsonb_array_length(m->'evidence_hashes')-jsonb_array_length(previous->'evidence_hashes'));
 if p_expected is null then return info; end if;
 perform driver_pay.require_ledger_request(p_request_id,p_reason);
 if p_expected is distinct from m->>'fingerprint' or length(trim(p_reason))<5 then raise exception 'DRIVER_PAY_EVIDENCE_CHANGED'; end if;
 insert into driver_pay.evidence_addenda(org_id,work_id,fingerprint,manifest,request_id,reviewed_by,reason)
 values(p_org_id,w.id,p_expected,m,p_request_id,actor.user_id,trim(p_reason));
 insert into driver_pay.audit_events(actor_user_id,actor_role,org_id,entity_type,entity_id,action,reason,new_values)
 values(actor.user_id,actor.role,p_org_id,'work_record',w.id,'additional_evidence_reviewed',trim(p_reason),info);
 return info;
end $$;
revoke all on function public.driver_pay_review_additions(uuid,uuid,text,uuid,text) from public,anon,service_role;
grant execute on function public.driver_pay_review_additions(uuid,uuid,text,uuid,text) to authenticated;

CREATE OR REPLACE FUNCTION driver_pay.current_work_state(w driver_pay.work_records)
 RETURNS text
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
DECLARE manifest jsonb;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.jobs j WHERE j.id=w.job_id AND j.org_id=w.org_id AND j.current_run_id=w.run_id) THEN RETURN 'superseded'; END IF;
 IF EXISTS(SELECT 1 FROM driver_pay.work_records x WHERE x.segment_id=w.segment_id AND x.record_no>w.record_no) THEN RETURN 'superseded'; END IF;
 BEGIN
  manifest:=driver_pay.evidence_candidate(w.org_id,w.segment_id);
 EXCEPTION WHEN SQLSTATE '22023' OR SQLSTATE '42501' THEN RETURN 'held:'||SQLERRM;
 END;
 IF manifest->>'fingerprint' IS DISTINCT FROM coalesce((SELECT a.fingerprint FROM driver_pay.evidence_addenda a WHERE a.org_id=w.org_id AND a.work_id=w.id ORDER BY a.reviewed_at DESC LIMIT 1),w.evidence_fingerprint) THEN RETURN 'held:DRIVER_PAY_EVIDENCE_CHANGED'; END IF;
 RETURN 'current';
END $function$
;
-- Explicit, atomic batch for standard single-driver work. No settlements or money transfers.
create or replace function public.driver_pay_standard_review(p_org_id uuid,p_driver_profile_id uuid,p_segments uuid[])
returns setof jsonb language plpgsql stable security definer set search_path='' as $$
declare item record; m jsonb; calc jsonb; cutoff date;
begin
 perform driver_pay.require_agreement_org(p_org_id,'driver_pay.earnings.view');
 perform driver_pay.require_agreement_org(p_org_id,'driver_pay.segments.view');
 if coalesce(cardinality(p_segments),0) not between 1 and 50 then raise exception 'Select between 1 and 50 legs.'; end if;
 select starts_on into cutoff from driver_pay.effective_cutoffs where org_id=p_org_id and driver_profile_id=p_driver_profile_id;
 for item in
  select s.id,s.job_id,j.external_job_number ref,v.rules from driver_pay.job_segments s
  join public.jobs j on j.id=s.job_id and j.current_run_id=s.run_id and j.org_id=s.org_id
  join lateral (select * from driver_pay.segment_assignments a where a.segment_id=s.id and a.org_id=s.org_id order by assignment_no desc limit 1) a on true
  join driver_pay.agreement_versions v on v.id=a.agreement_version_id and v.org_id=s.org_id
  where s.org_id=p_org_id and s.id=any(p_segments) and a.driver_profile_id=p_driver_profile_id
  and j.status in ('delivery_complete','pod_ready','completed') and not j.is_test and not j.is_hidden
  and not exists(select from driver_pay.work_records w where w.segment_id=s.id)
  and not exists(select from driver_pay.job_segments other where other.job_id=s.job_id and other.run_id=s.run_id and other.id<>s.id)
  order by s.job_id
 loop
  begin
   m:=driver_pay.evidence_candidate(p_org_id,item.id);
   if exists(select from jsonb_array_elements(item.rules->'components') c where c->>'kind' not in ('per_job','per_mile','minimum_job'))
     then raise exception 'Review additional pay terms individually.' using errcode='22023'; end if;
   calc:=public.driver_pay_preview_segment(p_org_id,item.id,m->>'fingerprint','{}'::jsonb);
   return next jsonb_build_object('segment',item.id,'job',item.job_id,'ref',item.ref,'fingerprint',m->>'fingerprint',
    'work_date',m->>'work_date','miles',m->'planned_miles','amount',calc,
    'issue',case when cutoff is null or (m->>'work_date')::date<cutoff then 'Outside settlement eligibility' end);
  exception when sqlstate '22023' then
   return next jsonb_build_object('segment',item.id,'job',item.job_id,'ref',item.ref,'issue',sqlerrm);
  end;
 end loop;
end $$;

create or replace function public.driver_pay_approve_standard(p_org_id uuid,p_driver_profile_id uuid,p_items jsonb,p_reason text,p_request_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare ids uuid[]; x jsonb; item jsonb; w jsonb; n integer:=0; actor record; previous jsonb; result jsonb;
begin
 select * into actor from driver_pay.require_agreement_org(p_org_id,'driver_pay.earnings.approve');
 perform driver_pay.require_agreement_org(p_org_id,'driver_pay.earnings.record');
 perform driver_pay.require_ledger_request(p_request_id,p_reason);
 if jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items) not between 1 and 50 or length(trim(p_reason))<5
 then raise exception 'DRIVER_PAY_INVALID_BATCH'; end if;
 perform pg_advisory_xact_lock(hashtextextended(p_org_id::text||':standard-pay:'||p_request_id::text,0));
 select new_values into previous from driver_pay.audit_events where org_id=p_org_id and entity_type='standard_batch' and entity_id=p_request_id;
 result:=jsonb_build_object('driver',p_driver_profile_id,'items',p_items,'reason',trim(p_reason),'actor',actor.user_id);
 if found then
  if result is distinct from previous then raise exception 'DRIVER_PAY_REQUEST_CONFLICT'; end if;
  return result;
 end if;
 select array_agg(distinct (z->>'segment')::uuid) into ids from jsonb_array_elements(p_items) z;
 if cardinality(ids)<>jsonb_array_length(p_items) then raise exception 'DRIVER_PAY_DUPLICATE_SEGMENT'; end if;
 perform 1 from public.jobs j join driver_pay.job_segments s on s.job_id=j.id and s.org_id=j.org_id
  where j.org_id=p_org_id and s.id=any(ids) order by j.id for update of j;
 perform driver_pay.ledger_lock(p_org_id,p_driver_profile_id);
 for x in select * from public.driver_pay_standard_review(p_org_id,p_driver_profile_id,ids) loop
   select z into strict item from jsonb_array_elements(p_items) z where z->>'segment'=x->>'segment';
   if x->>'issue' is not null or x->>'fingerprint' is distinct from item->>'fingerprint'
    or x->'amount' is distinct from item->'amount' then raise exception 'DRIVER_PAY_BATCH_CHANGED'; end if;
   w:=public.driver_pay_record_segment_work(p_org_id,(x->>'segment')::uuid,x->>'fingerprint','{}'::jsonb,
    'Handover review '||coalesce(x->>'ref',x->>'job'),p_reason,gen_random_uuid());
   perform public.driver_pay_approve_segment_evidence(p_org_id,(w->>'id')::uuid,w->>'evidence_fingerprint',p_reason,gen_random_uuid());
   n:=n+1;
 end loop;
 if n<>jsonb_array_length(p_items) then raise exception 'DRIVER_PAY_BATCH_CHANGED'; end if;
 insert into driver_pay.audit_events(actor_user_id,actor_role,org_id,entity_type,entity_id,action,reason,new_values)
 values(actor.user_id,actor.role,p_org_id,'standard_batch',p_request_id,'approved',trim(p_reason),result);
 return result;
end $$;
revoke all on function public.driver_pay_standard_review(uuid,uuid,uuid[]),public.driver_pay_approve_standard(uuid,uuid,jsonb,text,uuid) from public,anon,service_role;
grant execute on function public.driver_pay_standard_review(uuid,uuid,uuid[]),public.driver_pay_approve_standard(uuid,uuid,jsonb,text,uuid) to authenticated;

-- Historical evidence is separate from cash, credits and settlement approval.
create or replace function public.driver_pay_history_register(p_org_id uuid)
returns setof jsonb language plpgsql stable security definer set search_path='' as $$
begin
 perform driver_pay.require_agreement_org(p_org_id,'driver_pay.payments.view');
 return query select e.new_values from driver_pay.audit_events e
 where e.org_id=p_org_id and e.entity_type='historical_receipt'
 and not exists(select from driver_pay.audit_events v where v.org_id=e.org_id
   and v.entity_type='historical_void' and v.new_values->>'void_id'=e.entity_id::text)
 order by e.new_values->>'paid_on' desc,e.entity_id;
end $$;

create or replace function public.driver_pay_history_review(p_org_id uuid,p_request_id uuid,p_reason text,
 p_driver_profile_id uuid,p_paid_on date,p_minor text,p_method text,p_reference text,p_parts jsonb,p_void_id uuid,p_similar boolean)
returns jsonb language plpgsql security definer set search_path='' as $$
declare actor record; previous jsonb; result jsonb; part jsonb; total numeric:=0; amount numeric; ref text; kind text;
begin
 select * into actor from driver_pay.require_agreement_org(p_org_id,'driver_pay.payments.record');
 if actor.role is null or actor.role not in ('admin','super_admin') then raise exception 'DRIVER_PAY_STAFF_ONLY'; end if;
 perform driver_pay.require_ledger_request(p_request_id,p_reason);
 if length(trim(p_reason))<5 then raise exception 'DRIVER_PAY_REASON_REQUIRED'; end if;
 perform pg_advisory_xact_lock(hashtextextended(p_org_id::text||':historical-register',0));
 kind:=case when p_void_id is null then 'historical_receipt' else 'historical_void' end;
 result:=jsonb_build_object('id',p_request_id,'driver',p_driver_profile_id,'paid_on',p_paid_on,'minor',p_minor,
 'method',p_method,'reference',trim(p_reference),'parts',p_parts,'void_id',p_void_id,'reason',trim(p_reason),'actor',actor.user_id,'similar',p_similar);
 select new_values into previous from driver_pay.audit_events where org_id=p_org_id and entity_type in ('historical_receipt','historical_void') and entity_id=p_request_id;
 if found then
   if previous is distinct from result then raise exception 'DRIVER_PAY_REQUEST_CONFLICT'; end if;
   return result;
 end if;
 if p_void_id is not null then
   perform driver_pay.require_agreement_org(p_org_id,'driver_pay.payments.reverse');
   if not exists(select from public.driver_pay_history_register(p_org_id) h where h->>'id'=p_void_id::text and h->>'driver'=p_driver_profile_id::text)
     then raise exception 'DRIVER_PAY_HISTORY_CHANGED'; end if;
 else
   if p_method is null or p_method not in ('bank','cash','advance_bank','advance_cash')
      or p_paid_on is null or not isfinite(p_paid_on) or p_paid_on>(now() at time zone 'Europe/London')::date
      or p_minor is null or p_minor!~'^[1-9][0-9]{0,14}$' or jsonb_typeof(p_parts) is distinct from 'array'
      or jsonb_array_length(p_parts)>100 or not exists(select from public.driver_profiles where org_id=p_org_id and id=p_driver_profile_id)
   then raise exception 'DRIVER_PAY_HISTORY_INVALID'; end if;
   ref:=driver_pay.payment_reference(p_reference);
   amount:=driver_pay.parse_positive_minor(p_minor);
   perform driver_pay.ledger_lock(p_org_id,p_driver_profile_id);
   if exists(select from public.driver_pay_history_register(p_org_id) h where driver_pay.payment_reference(h->>'reference')=ref)
     or exists(select from driver_pay.external_payments where org_id=p_org_id and reference_key=ref)
     then raise exception 'DRIVER_PAY_HISTORY_DUPLICATE'; end if;
   if p_similar is not true and (exists(select from public.driver_pay_history_register(p_org_id) h where h->>'driver'=p_driver_profile_id::text
      and h->>'paid_on'=p_paid_on::text and h->>'minor'=p_minor)
      or exists(select from driver_pay.external_payments where org_id=p_org_id and driver_profile_id=p_driver_profile_id and paid_on=p_paid_on and currency='GBP' and amount_minor=amount))
     then raise exception 'DRIVER_PAY_HISTORY_SIMILAR'; end if;
   if (select count(distinct (x->>'job')::uuid) from jsonb_array_elements(p_parts) x)<>jsonb_array_length(p_parts)
     then raise exception 'DRIVER_PAY_HISTORY_INVALID'; end if;
   for part in select * from jsonb_array_elements(p_parts) loop
     if part->>'minor' is null or part->>'minor'!~'^[1-9][0-9]{0,14}$' or not exists(
       select from public.jobs j where j.org_id=p_org_id and j.id=(part->>'job')::uuid and j.current_run_id=(part->>'run')::uuid
       and j.driver_id=p_driver_profile_id and not j.is_hidden and not j.is_test and j.status in ('delivery_complete','pod_ready','completed','aborted')
       and coalesce(nullif(j.external_job_number,''),j.vehicle_reg)=part->>'ref'
       and not exists(select from driver_pay.job_segments s where s.job_id=j.id and s.run_id=j.current_run_id and s.org_id=j.org_id
        and (select a.driver_profile_id from driver_pay.segment_assignments a where a.segment_id=s.id and a.org_id=j.org_id order by assignment_no desc limit 1) is distinct from p_driver_profile_id)
     ) then raise exception 'DRIVER_PAY_HISTORY_CHANGED'; end if;
     total:=total+(part->>'minor')::numeric;
   end loop;
   if total>amount then raise exception 'DRIVER_PAY_HISTORY_INVALID'; end if;
 end if;
 insert into driver_pay.audit_events(actor_user_id,actor_role,org_id,entity_type,entity_id,action,reason,new_values)
 values(actor.user_id,actor.role,p_org_id,kind,p_request_id,'reviewed',trim(p_reason),result);
 return result;
end $$;
revoke all on function public.driver_pay_history_register(uuid),public.driver_pay_history_review(uuid,uuid,text,uuid,date,text,text,text,jsonb,uuid,boolean) from public,anon,service_role;
grant execute on function public.driver_pay_history_register(uuid),public.driver_pay_history_review(uuid,uuid,text,uuid,date,text,text,text,jsonb,uuid,boolean) to authenticated;
