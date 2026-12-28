-- Controller estimates never change the agreed booking, inspections or customer messages.
create table if not exists public.controller_eta_events (
  event_id uuid primary key,
  seq bigint generated always as identity unique,
  org_id uuid not null,
  job_id uuid not null,
  run_id uuid not null,
  driver_id uuid not null,
  actor_id uuid not null,
  job_version timestamptz not null,
  stage text not null check (stage in ('collection','delivery')),
  previous_id uuid,
  reported_eta timestamptz,
  next_job_id uuid,
  transfer_minutes integer check (transfer_minutes between 0 and 1440),
  undo boolean not null,
  created_at timestamptz not null default clock_timestamp()
);
create index if not exists controller_eta_current on public.controller_eta_events(job_id, run_id, driver_id, stage, seq desc);
alter table public.controller_eta_events enable row level security;
revoke all on public.controller_eta_events from public, anon, authenticated;

create or replace function public.controller_eta_list(p_jobs uuid[])
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(to_jsonb(r)), '[]'::jsonb)
  from (
    select distinct on (e.job_id,e.stage) e.job_id,e.stage,e.event_id,e.reported_eta,e.next_job_id,
      e.transfer_minutes,e.created_at, (e.actor_id=auth.uid() and not e.undo) as can_undo
    from public.jobs j join public.controller_eta_events e
      on e.job_id=j.id and e.org_id=j.org_id and e.run_id=j.current_run_id and e.driver_id=j.driver_id
    where public.is_admin_or_super_admin() and not j.is_hidden
      and (public.is_super_admin() or j.org_id=public.user_org_id())
      and j.id=any(p_jobs)
      and ((j.status in ('assigned','ready_for_pickup') and e.stage='collection')
        or (j.status in ('pickup_complete','in_transit','delivery_in_progress') and e.stage='delivery'))
    order by e.job_id,e.stage,e.seq desc
  ) r
$$;
revoke all on function public.controller_eta_list(uuid[]) from public, anon;
grant execute on function public.controller_eta_list(uuid[]) to authenticated;

create or replace function public.controller_eta_record(
  p_event uuid, p_job uuid, p_version timestamptz, p_previous uuid, p_eta timestamptz,
  p_next uuid, p_transfer integer, p_undo boolean
) returns uuid language plpgsql security definer set search_path = '' as $$
declare
  j public.jobs%rowtype;
  prior public.controller_eta_events%rowtype;
  restored public.controller_eta_events%rowtype;
  v_stage text;
begin
  if not coalesce(public.is_admin_or_super_admin(),false) or auth.uid() is null then
    raise exception 'Controller access required' using errcode='42501';
  end if;
  select * into j from public.jobs where id=p_job and not is_hidden
    and (public.is_super_admin() or org_id=public.user_org_id()) for update;
  if not found or j.driver_id is null or j.updated_at is distinct from p_version then
    raise exception 'Job changed. Refresh the board.' using errcode='P0001';
  end if;
  if j.status in ('assigned','ready_for_pickup') then v_stage := 'collection';
  elsif j.status in ('pickup_complete','in_transit','delivery_in_progress') then v_stage := 'delivery';
  else raise exception 'This stage does not accept an estimate.';
  end if;
  if exists(select from public.controller_eta_events where event_id=p_event and actor_id=auth.uid()
    and job_id=j.id and run_id=j.current_run_id and driver_id=j.driver_id and job_version=p_version
    and previous_id is not distinct from p_previous and undo=p_undo
    and (p_undo or (reported_eta=p_eta and next_job_id is not distinct from p_next
         and transfer_minutes is not distinct from p_transfer))) then return p_event; end if;
  select * into prior from public.controller_eta_events where job_id=j.id and org_id=j.org_id
    and run_id=j.current_run_id and driver_id=j.driver_id and stage=v_stage order by seq desc limit 1;
  if prior.event_id is distinct from p_previous then raise exception 'Estimate changed. Refresh the board.'; end if;
  if p_undo then
    if prior.actor_id is distinct from auth.uid() or prior.undo then raise exception 'Cannot undo this update.'; end if;
    select * into restored from public.controller_eta_events where event_id=prior.previous_id and job_id=j.id
      and org_id=j.org_id and run_id=j.current_run_id and driver_id=j.driver_id and stage=v_stage;
    p_eta := restored.reported_eta;
    p_next := restored.next_job_id;
    p_transfer := restored.transfer_minutes;
  else
    if p_eta is null or p_eta < date_trunc('minute',now()) or p_eta > now()+interval '48 hours' then
      raise exception 'Enter a future ETA within 48 hours.';
    end if;
    if (p_transfer is null) <> (p_next is null) or (p_next is not null and not exists(
      select from public.jobs n where n.id=p_next and n.id<>j.id and n.driver_id=j.driver_id and n.org_id=j.org_id
        and not n.is_hidden and n.status in ('assigned','ready_for_pickup')
    )) then raise exception 'Next collection changed. Refresh the board.'; end if;
  end if;
  insert into public.controller_eta_events(event_id,org_id,job_id,run_id,driver_id,actor_id,job_version,
    stage,previous_id,reported_eta,next_job_id,transfer_minutes,undo)
  values(p_event,j.org_id,j.id,j.current_run_id,j.driver_id,auth.uid(),j.updated_at,
    v_stage,prior.event_id,p_eta,p_next,p_transfer,p_undo);
  return p_event;
end $$;
revoke all on function public.controller_eta_record(uuid,uuid,timestamptz,uuid,timestamptz,uuid,integer,boolean) from public, anon;
grant execute on function public.controller_eta_record(uuid,uuid,timestamptz,uuid,timestamptz,uuid,integer,boolean) to authenticated;
