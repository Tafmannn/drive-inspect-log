-- Rollback of 20261219120100_mot_compliance_v2_search_path.sql.
ALTER FUNCTION public.mot_blocking_reasons() RESET search_path;
ALTER FUNCTION public.mot_resolvable_reasons() RESET search_path;
