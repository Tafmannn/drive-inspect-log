-- Remove only the two RPCs and disposable queue counts.
drop function if exists public.read_operational_health();
drop function if exists public.report_queue_health(uuid,int,int,int,int);
drop table if exists operational_health.last_report;
drop schema if exists operational_health;
