-- Remove only the on-request job list. The System health counts are unaffected.
drop function if exists public.health_evidence_jobs();
