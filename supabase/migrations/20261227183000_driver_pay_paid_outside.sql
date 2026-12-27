-- Driver Pay could note a payment made before a settlement (Reconcile historical payments), but the job
-- still went into a settlement and could be paid twice. Let staff mark a finished job as already paid in
-- full outside Axentra. One rule follows: nothing earned on a marked job goes into a settlement. Pay
-- records, approvals and job costs are untouched, and undoing the mark puts the job back where it was.
create table if not exists driver_pay.paid_outside_entries (
 id uuid primary key default gen_random_uuid(),
 org_id uuid not null, segment_id uuid not null, job_id uuid not null, driver_profile_id uuid not null,
 entry_no integer not null check(entry_no>0),
 action text not null check(action in ('paid','undone')),
 paid_on date check(isfinite(paid_on)), method text check(method in ('bank','cash')),
 reason text not null check(length(btrim(reason)) between 5 and 1000),
 request_id uuid not null, recorded_by uuid not null, recorded_at timestamptz not null default clock_timestamp(),
 check((action='paid')=(paid_on is not null) and (action='paid')=(method is not null)),
 unique(segment_id,entry_no), unique(request_id,segment_id),
 foreign key(segment_id,org_id) references driver_pay.job_segments(id,org_id) on delete restrict
);
alter table driver_pay.paid_outside_entries enable row level security;
revoke all on driver_pay.paid_outside_entries from public,anon,authenticated,service_role;
drop trigger if exists immutable_paid_outside_entries on driver_pay.paid_outside_entries;
create trigger immutable_paid_outside_entries before update or delete or truncate on driver_pay.paid_outside_entries
for each statement execute function driver_pay.reject_agreement_mutation();

-- The newest entry decides, and only for the driver who was paid.
create or replace function driver_pay.paid_outside(p_segment uuid,p_driver uuid) returns boolean
language sql stable set search_path='' as $$
 select coalesce((select n.action='paid' and n.driver_profile_id=p_driver from driver_pay.paid_outside_entries n
  where n.segment_id=p_segment order by n.entry_no desc limit 1),false)
$$;
-- The leg an earning, or an adjustment to it, belongs to. Day and retainer pay belongs to no single leg.
create or replace function driver_pay.earning_segment(e driver_pay.earning_events) returns uuid
language sql stable set search_path='' as $$
 select a.segment_id from driver_pay.earning_events r join driver_pay.evidence_approvals a on a.id=r.approval_id and a.org_id=r.org_id
 where r.id=coalesce(e.related_earning_id,e.id) and r.org_id=e.org_id
$$;
revoke all on function driver_pay.paid_outside(uuid,uuid),driver_pay.earning_segment(driver_pay.earning_events) from public,anon,authenticated,service_role;

-- Add the rule to each function that decides what is owed or still to do. Each edit must match exactly
-- once, so a function that has changed since this was written stops the migration instead of losing the rule.
do $$
declare edit record; body text; hits integer;
begin
 for edit in select * from (values
  -- Settlements: leave out what a marked job earned. After an undo, treat the earning as newly approved
  -- so that it can still join a later settlement when its own week has been closed without it.
  ('driver_pay.draft_sources(uuid,uuid,date)',
   'e.driver_profile_id=p_driver_id AND e.period_end<p_end',
   'e.driver_profile_id=p_driver_id AND e.period_end<p_end AND NOT driver_pay.paid_outside(driver_pay.earning_segment(e),e.driver_profile_id)'),
  ('driver_pay.draft_sources(uuid,uuid,date)',
   '''approved_at'',e.created_at',
   '''approved_at'',greatest(e.created_at,(SELECT max(n.recorded_at) FROM driver_pay.paid_outside_entries n WHERE n.segment_id=driver_pay.earning_segment(e) AND n.action=''undone''))'),
  -- Settlement checks: a marked job has nothing left to approve.
  ('driver_pay.draft_candidate(uuid,uuid,text,date)',
   'NOT EXISTS(SELECT 1 FROM driver_pay.evidence_approvals a WHERE a.work_record_id=w.id)),',
   'NOT EXISTS(SELECT 1 FROM driver_pay.evidence_approvals a WHERE a.work_record_id=w.id) AND NOT driver_pay.paid_outside(w.segment_id,p_driver_id)),'),
  ('driver_pay.draft_candidate(uuid,uuid,text,date)',
   'WHERE z.job_id=j.id AND z.run_id=j.current_run_id AND w.driver_profile_id=p_driver_id AND driver_pay.current_work_state(w)=''current'')),',
   'WHERE z.job_id=j.id AND z.run_id=j.current_run_id AND w.driver_profile_id=p_driver_id AND driver_pay.current_work_state(w)=''current'')
  AND NOT EXISTS(SELECT 1 FROM driver_pay.job_segments z WHERE z.job_id=j.id AND z.run_id=j.current_run_id AND driver_pay.paid_outside(z.id,p_driver_id))),'),
  ('driver_pay.final_candidate(uuid,uuid,date)',
   'j.status NOT IN (''draft'',''incomplete'',''cancelled'',''failed'')',
   'j.status NOT IN (''draft'',''incomplete'',''cancelled'',''failed'')
 AND NOT (j.status IN (''delivery_complete'',''pod_ready'',''completed'',''aborted'') AND EXISTS(SELECT 1 FROM driver_pay.job_segments z WHERE z.job_id=j.id AND z.run_id=j.current_run_id AND driver_pay.paid_outside(z.id,p_driver)))'),
  -- To-do lists. A job whose driver has changed since it was marked still needs a look.
  ('public.driver_pay_review_inbox(uuid)',
   'WHERE e.segment_id=s.id AND driver_pay.current_work_state(w)=''current''))',
   'WHERE e.segment_id=s.id AND driver_pay.current_work_state(w)=''current''))
 AND NOT (driver_pay.paid_outside(s.id,a.driver_profile_id) AND j.driver_id IS NOT DISTINCT FROM a.driver_profile_id)'),
  ('public.driver_pay_jobs_to_review(uuid)',
   'WHERE s.org_id=j.org_id AND s.job_id=j.id AND s.run_id=j.current_run_id',
   'WHERE s.org_id=j.org_id AND s.job_id=j.id AND s.run_id=j.current_run_id AND NOT driver_pay.paid_outside(s.id,j.driver_id)'),
  -- The earnings ledger says which pay has already been handed over.
  ('public.driver_pay_list_earnings(uuid,uuid)',
   '''eligibility'',driver_pay.earning_state(e)',
   '''eligibility'',driver_pay.earning_state(e),''segment_id'',driver_pay.earning_segment(e),''paid_outside'',driver_pay.paid_outside(driver_pay.earning_segment(e),e.driver_profile_id)')
 ) v(fn,was,now) loop
  body:=pg_get_functiondef(edit.fn::regprocedure);
  continue when position(edit.now in body)>0;
  hits:=(length(body)-length(replace(body,edit.was,'')))/length(edit.was);
  if hits<>1 then raise exception 'Expected one match in %, found %: %',edit.fn,hits,edit.was; end if;
  execute replace(body,edit.was,edit.now);
 end loop;
end $$;

-- Mark finished jobs as paid in full. An item sent with the amount and fingerprint shown on screen is
-- approved in the same step, so the job's cost is recorded. One that can't be approved is marked without
-- an amount, and its cost stays unknown rather than nil.
create or replace function public.driver_pay_mark_paid_outside(p_org_id uuid,p_driver_profile_id uuid,p_items jsonb,
 p_paid_on date,p_method text,p_reason text,p_request_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare actor record; result jsonb; previous jsonb; ids uuid[]; priced jsonb; leg record; n integer:=0;
begin
 select * into actor from driver_pay.require_agreement_org(p_org_id,'driver_pay.payments.record');
 if actor.role is null or actor.role not in ('admin','super_admin') then raise exception 'DRIVER_PAY_STAFF_ONLY'; end if;
 perform driver_pay.require_ledger_request(p_request_id,p_reason);
 if jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items) not between 1 and 50 or length(trim(p_reason))<5
  or p_method is null or p_method not in ('bank','cash') or p_paid_on is null or not isfinite(p_paid_on)
  or p_paid_on>(now() at time zone 'Europe/London')::date then raise exception 'DRIVER_PAY_PAID_OUTSIDE_INVALID'; end if;
 perform pg_advisory_xact_lock(hashtextextended(p_org_id::text||':paid-outside:'||p_request_id::text,0));
 result:=jsonb_build_object('driver',p_driver_profile_id,'items',p_items,'paid_on',p_paid_on,'method',p_method,'reason',trim(p_reason),'actor',actor.user_id);
 select new_values into previous from driver_pay.audit_events where org_id=p_org_id and entity_type='paid_outside' and entity_id=p_request_id;
 if found then
  if result is distinct from previous then raise exception 'DRIVER_PAY_REQUEST_CONFLICT'; end if;
  return result;
 end if;
 select array_agg(distinct (z->>'segment')::uuid) into ids from jsonb_array_elements(p_items) z;
 if cardinality(ids)<>jsonb_array_length(p_items) then raise exception 'DRIVER_PAY_DUPLICATE_SEGMENT'; end if;
 perform 1 from public.jobs j join driver_pay.job_segments s on s.job_id=j.id and s.org_id=j.org_id
  where j.org_id=p_org_id and s.id=any(ids) order by j.id for update of j;
 perform driver_pay.ledger_lock(p_org_id,p_driver_profile_id);
 for leg in
  select s.id,s.job_id,a.agreement_version_id from driver_pay.job_segments s
  join public.jobs j on j.id=s.job_id and j.org_id=s.org_id and j.current_run_id=s.run_id
  join lateral (select * from driver_pay.segment_assignments x where x.segment_id=s.id order by x.assignment_no desc limit 1) a on true
  where s.org_id=p_org_id and s.id=any(ids) and a.driver_profile_id=p_driver_profile_id and j.driver_id=p_driver_profile_id
  and j.status in ('delivery_complete','pod_ready','completed','aborted') and not j.is_test and not j.is_hidden
 loop
  if exists(select from driver_pay.job_segments o join driver_pay.job_segments s on s.job_id=o.job_id and s.run_id=o.run_id where s.id=leg.id and o.id<>leg.id)
   then raise exception 'DRIVER_PAY_PAID_OUTSIDE_SPLIT'; end if;
  -- Day, guarantee and retainer pay covers a period, so marking one job would not stop it being paid.
  if leg.agreement_version_id is null or exists(select from driver_pay.agreement_versions v, jsonb_array_elements(v.rules->'components') c
   where v.id=leg.agreement_version_id and c->>'kind' in ('per_day','daily_guarantee','retainer')) then raise exception 'DRIVER_PAY_PAID_OUTSIDE_TERMS'; end if;
  if driver_pay.paid_outside(leg.id,p_driver_profile_id) then raise exception 'DRIVER_PAY_PAID_OUTSIDE_ALREADY'; end if;
  if exists(select from driver_pay.earning_events e join driver_pay.locked_settlement_lines l on l.org_id=e.org_id and l.source_kind='earning' and l.source_id=e.id
   where e.org_id=p_org_id and e.driver_profile_id=p_driver_profile_id and driver_pay.earning_segment(e)=leg.id) then raise exception 'DRIVER_PAY_PAID_OUTSIDE_SETTLED'; end if;
  n:=n+1;
 end loop;
 if n<>cardinality(ids) then raise exception 'DRIVER_PAY_BATCH_CHANGED'; end if;
 select jsonb_agg(z) into priced from jsonb_array_elements(p_items) z where jsonb_typeof(z->'amount')='object';
 if priced is not null then
  perform public.driver_pay_approve_standard(p_org_id,p_driver_profile_id,priced,p_reason,md5(p_request_id::text||':approve')::uuid);
 end if;
 insert into driver_pay.paid_outside_entries(org_id,segment_id,job_id,driver_profile_id,entry_no,action,paid_on,method,reason,request_id,recorded_by)
 select p_org_id,s.id,s.job_id,p_driver_profile_id,1+coalesce((select max(o.entry_no) from driver_pay.paid_outside_entries o where o.segment_id=s.id),0),
  'paid',p_paid_on,p_method,trim(p_reason),p_request_id,actor.user_id from driver_pay.job_segments s where s.id=any(ids);
 insert into driver_pay.audit_events(actor_user_id,actor_role,org_id,entity_type,entity_id,action,reason,new_values)
 values(actor.user_id,actor.role,p_org_id,'paid_outside',p_request_id,'marked',trim(p_reason),result);
 return result;
end $$;

-- Take a mark back. The job returns to where it was: waiting, or approved and owed.
create or replace function public.driver_pay_undo_paid_outside(p_org_id uuid,p_entry_id uuid,p_reason text,p_request_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare actor record; marked driver_pay.paid_outside_entries%rowtype; latest driver_pay.paid_outside_entries%rowtype;
begin
 select * into actor from driver_pay.require_agreement_org(p_org_id,'driver_pay.payments.reverse');
 if actor.role is null or actor.role not in ('admin','super_admin') then raise exception 'DRIVER_PAY_STAFF_ONLY'; end if;
 perform driver_pay.require_ledger_request(p_request_id,p_reason);
 if length(trim(p_reason))<5 then raise exception 'DRIVER_PAY_REASON_REQUIRED'; end if;
 select * into marked from driver_pay.paid_outside_entries where id=p_entry_id and org_id=p_org_id and action='paid';
 if not found then raise exception 'DRIVER_PAY_PAID_OUTSIDE_CHANGED'; end if;
 perform driver_pay.ledger_lock(p_org_id,marked.driver_profile_id);
 select * into latest from driver_pay.paid_outside_entries where segment_id=marked.segment_id order by entry_no desc limit 1;
 if latest.request_id=p_request_id and latest.action='undone' and latest.entry_no=marked.entry_no+1 and latest.reason=trim(p_reason) then return to_jsonb(latest); end if;
 if latest.id<>marked.id then raise exception 'DRIVER_PAY_PAID_OUTSIDE_CHANGED'; end if;
 insert into driver_pay.paid_outside_entries(org_id,segment_id,job_id,driver_profile_id,entry_no,action,reason,request_id,recorded_by)
 values(p_org_id,marked.segment_id,marked.job_id,marked.driver_profile_id,marked.entry_no+1,'undone',trim(p_reason),p_request_id,actor.user_id) returning * into latest;
 insert into driver_pay.audit_events(actor_user_id,actor_role,org_id,entity_type,entity_id,action,reason,new_values)
 values(actor.user_id,actor.role,p_org_id,'paid_outside',latest.id,'undone',latest.reason,to_jsonb(latest));
 return to_jsonb(latest);
end $$;

-- Jobs marked as already paid, newest work first. The amount is what was approved, or null if nothing was.
create or replace function public.driver_pay_list_paid_outside(p_org_id uuid)
returns setof jsonb language plpgsql stable security definer set search_path='' as $$
begin
 perform driver_pay.require_agreement_org(p_org_id,'driver_pay.payments.view');
 perform driver_pay.require_agreement_org(p_org_id,'driver_pay.earnings.view');
 return query
 select jsonb_build_object('id',n.id,'job_id',j.id,'reference',coalesce(nullif(j.external_job_number,''),j.vehicle_reg),'vehicle_reg',j.vehicle_reg,
  'job_date',driver_pay.service_day(j),'driver_profile_id',n.driver_profile_id,'paid_on',n.paid_on,'method',n.method,'reason',n.reason,
  'amount',(select jsonb_build_object('currency',min(e.currency),'currency_exponent',min(e.currency_exponent),'gross_minor',sum(e.gross_minor)::text)
    from driver_pay.earning_events e where e.org_id=n.org_id and e.driver_profile_id=n.driver_profile_id and driver_pay.earning_segment(e)=n.segment_id having count(*)>0))
 from driver_pay.paid_outside_entries n join driver_pay.job_segments s on s.id=n.segment_id
 join public.jobs j on j.id=n.job_id and j.org_id=n.org_id and j.current_run_id=s.run_id
 where n.org_id=p_org_id and not j.is_test and not j.is_hidden and n.action='paid'
 and not exists(select from driver_pay.paid_outside_entries later where later.segment_id=n.segment_id and later.entry_no>n.entry_no)
 order by driver_pay.service_day(j) desc nulls last,j.id;
end $$;
revoke all on function public.driver_pay_mark_paid_outside(uuid,uuid,jsonb,date,text,text,uuid),public.driver_pay_undo_paid_outside(uuid,uuid,text,uuid),
 public.driver_pay_list_paid_outside(uuid) from public,anon,service_role;
grant execute on function public.driver_pay_mark_paid_outside(uuid,uuid,jsonb,date,text,text,uuid),public.driver_pay_undo_paid_outside(uuid,uuid,text,uuid),
 public.driver_pay_list_paid_outside(uuid) to authenticated;
