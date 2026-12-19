-- MOT Compliance V2: pin search_path on the two constant helpers (Supabase advisor
-- function_search_path_mutable). Behaviour is unchanged.
ALTER FUNCTION public.mot_blocking_reasons() SET search_path = pg_catalog;
ALTER FUNCTION public.mot_resolvable_reasons() SET search_path = pg_catalog;
