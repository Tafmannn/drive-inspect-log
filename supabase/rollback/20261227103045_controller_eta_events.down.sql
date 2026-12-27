-- Hide the UI first. Keep history after first use.
do $$ begin
  if exists(select from public.controller_eta_events) then
    raise exception 'ETA history exists. Use a forward correction.';
  end if;
end $$;
drop function if exists public.controller_eta_record(uuid,uuid,timestamptz,uuid,timestamptz,uuid,integer,boolean);
drop function if exists public.controller_eta_list(uuid[]);
drop table if exists public.controller_eta_events;
