-- After applying the reconciliation migration, run with ON_ERROR_STOP.
begin;
set local plpgsql.check_asserts=on;
do $$ declare j public.jobs; a jsonb:='{"photo_hashes":[{"id":"a","hash":"x"}],"work_date":"2026-12-24"}'; begin
  j.job_date:='2026-12-01'; j.completed_at:='2026-12-24T11:00:00Z';
  assert driver_pay.service_day(j)='2026-12-24'::date;
  assert driver_pay.additions_only(a,jsonb_set(a,'{photo_hashes,1}','{"id":"b","hash":"z"}'));
  assert not driver_pay.additions_only(a,jsonb_set(a,'{photo_hashes,0,hash}','"changed"'));
  assert not driver_pay.additions_only(a,a||'{"work_date":"2026-12-26"}');
  assert not has_function_privilege('anon','public.driver_pay_job_costs(uuid[])','execute');
  assert not has_function_privilege('authenticated','driver_pay.scoped_lines(uuid,date,date,uuid[])','execute');
  assert not exists(select from pg_proc where pronamespace in ('driver_pay'::regnamespace,'public'::regnamespace) and prosrc like '%driver_pay.settlement_cutoffs%' and proname<>'driver_pay_set_pilot_cutoff');
end $$;
select count(*) tested_lines from driver_pay.scoped_lines(gen_random_uuid(),current_date,current_date,null);
rollback;
