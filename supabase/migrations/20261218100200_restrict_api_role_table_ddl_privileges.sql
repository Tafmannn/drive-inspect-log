-- =====================================================================
-- Batch 00B (B6): API roles held TRUNCATE / TRIGGER / REFERENCES on most
-- public tables (Supabase default grants). None is used by the app or by
-- PostgREST, and TRUNCATE is not governed by RLS. Verified 18 Dec 2026
-- (read-only): production anon 28-33 / authenticated 33-40 tables per
-- privilege; staging similar. SELECT/INSERT/UPDATE/DELETE (RLS-governed)
-- are NOT touched.
--
-- Every revoked grant is recorded first in axentra_private (postgres-only),
-- so the rollback restores exactly what existed.
-- Rollback: supabase/rollback/20261218100200_restrict_api_role_table_ddl_privileges.down.sql
-- =====================================================================

CREATE SCHEMA IF NOT EXISTS axentra_private;
REVOKE ALL ON SCHEMA axentra_private FROM PUBLIC;

CREATE TABLE IF NOT EXISTS axentra_private.revoked_api_table_grants_20261218 (
  table_name     text NOT NULL,
  grantee        text NOT NULL,
  privilege_type text NOT NULL,
  revoked_at     timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (table_name, grantee, privilege_type)
);
REVOKE ALL ON TABLE axentra_private.revoked_api_table_grants_20261218 FROM PUBLIC;

INSERT INTO axentra_private.revoked_api_table_grants_20261218 (table_name, grantee, privilege_type)
SELECT g.table_name, g.grantee, g.privilege_type
  FROM information_schema.role_table_grants g
 WHERE g.table_schema = 'public'
   AND g.grantee IN ('anon', 'authenticated')
   AND g.privilege_type IN ('TRUNCATE', 'TRIGGER', 'REFERENCES')
ON CONFLICT DO NOTHING;

DO $r$
DECLARE t record;
BEGIN
  FOR t IN
    SELECT c.relname
      FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p', 'v', 'm', 'f')
  LOOP
    EXECUTE format('REVOKE TRUNCATE, TRIGGER, REFERENCES ON TABLE public.%I FROM anon, authenticated', t.relname);
  END LOOP;
END $r$;

-- Future tables created by migrations (run as postgres) do not regain them.
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
  REVOKE TRUNCATE, TRIGGER, REFERENCES ON TABLES FROM anon, authenticated;
