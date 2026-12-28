-- Only for staging with synthetic fixtures. All sample writes roll back.
begin;
do $$
declare
  j public.jobs%rowtype;
  actor uuid;
  second_actor uuid;
  request_id uuid := gen_random_uuid();
  new_time timestamptz := now()+interval '60 minutes';
  counter integer;
  conflict boolean := false;
  undo_id uuid := gen_random_uuid();
begin
  select * into strict j from public.jobs t
  where t.driver_id is not null and not t.is_hidden
    and t.status in ('assigned','ready_for_pickup','pickup_complete','in_transit','delivery_in_progress')
    and not exists(select from public.controller_eta_events where job_id=t.id)
    and (select count(*) from public.user_profiles p where p.org_id=t.org_id and p.role='admin'
      and p.account_status='active' and p.email ~* '(staging|fixture|test|example|invalid)') >= 2
  order by t.id limit 1;
  select (array_agg(auth_user_id order by auth_user_id))[1], (array_agg(auth_user_id order by auth_user_id))[2]
    into actor, second_actor from public.user_profiles
    where org_id=j.org_id and role='admin' and account_status='active' and email ~* '(staging|fixture|test|example|invalid)';
  perform set_config('request.jwt.claims',json_build_object('sub',actor,'role','authenticated')::text,true);
  set local role authenticated;
  for i in 1..2 loop
    perform public.controller_eta_record(request_id,j.id,j.updated_at,null,new_time,null,null,false);
  end loop;
  if (public.controller_eta_list(array[j.id])->0->>'reported_eta')::timestamptz is distinct from new_time then
    raise exception 'Estimate not visible after save';
  end if;
  perform set_config('request.jwt.claims',json_build_object('sub',second_actor,'role','authenticated')::text,true);
  if (public.controller_eta_list(array[j.id])->0->>'can_undo')::boolean is distinct from false then
    raise exception 'Unexpected undo state';
  end if;
  begin
    perform public.controller_eta_record(gen_random_uuid(),j.id,j.updated_at,null,new_time,null,null,false);
  exception when raise_exception then
    conflict := sqlerrm like 'Estimate changed%';
  end;
  if not conflict then raise exception 'Concurrent write was not stopped'; end if;
  perform set_config('request.jwt.claims',json_build_object('sub',actor,'role','authenticated')::text,true);
  perform public.controller_eta_record(undo_id,j.id,j.updated_at,request_id,null,null,null,true);
  if (public.controller_eta_list(array[j.id])->0->>'reported_eta') is not null then raise exception 'Undo failed'; end if;
  reset role;
  select count(*) into counter from public.controller_eta_events where event_id in (undo_id,request_id);
  if counter<>2 then raise exception 'Unexpected event count'; end if;
  if not exists(select from public.jobs where id=j.id and updated_at=j.updated_at) then raise exception 'Booking mutated'; end if;
end $$;
select 'save, retry, second controller conflict, undo and booking preservation passed' as checks;
rollback;
