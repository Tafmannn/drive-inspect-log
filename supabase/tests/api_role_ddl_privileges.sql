-- B6: API roles hold no TRUNCATE/TRIGGER/REFERENCES on public tables; the
-- rollback restores exactly the recorded grants; re-apply removes them again.
-- Disposable database only; runs in one transaction and is rolled back.
\set ON_ERROR_STOP on
BEGIN;
CREATE TEMP TABLE probe AS SELECT 1;
DO $$ BEGIN
  ASSERT (SELECT count(*) FROM information_schema.role_table_grants WHERE table_schema = 'public'
            AND grantee IN ('anon','authenticated') AND privilege_type IN ('TRUNCATE','TRIGGER','REFERENCES')) = 0,
         'no DDL-type privileges for API roles';
  ASSERT (SELECT count(*) FROM axentra_private.revoked_api_table_grants_20261218) > 0, 'revoked grants recorded';
  ASSERT has_table_privilege('authenticated', 'public.jobs', 'SELECT'), 'RLS-governed DML privileges untouched';
END $$;
-- A table created later by a migration does not regain them.
CREATE TABLE public.zz_b6_probe (id int);
DO $$ BEGIN
  ASSERT NOT has_table_privilege('anon', 'public.zz_b6_probe', 'TRUNCATE'), 'default privileges revoked';
END $$;
DROP TABLE public.zz_b6_probe;
SET LOCAL ROLE authenticated;
DO $$ BEGIN
  BEGIN EXECUTE 'TRUNCATE public.jobs'; RAISE EXCEPTION 'TRUNCATE succeeded';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
CREATE TEMP TABLE before_down AS SELECT count(*) n FROM axentra_private.revoked_api_table_grants_20261218 r
  WHERE to_regclass(format('public.%I', r.table_name)) IS NOT NULL;
\ir ../rollback/20261218100200_restrict_api_role_table_ddl_privileges.down.sql
DO $$ BEGIN
  ASSERT (SELECT count(*) FROM information_schema.role_table_grants WHERE table_schema = 'public'
            AND grantee IN ('anon','authenticated') AND privilege_type IN ('TRUNCATE','TRIGGER','REFERENCES'))
         = (SELECT n FROM before_down), 'rollback restored exactly the recorded grants';
END $$;
\ir ../migrations/20261218100200_restrict_api_role_table_ddl_privileges.sql
DO $$ BEGIN
  ASSERT (SELECT count(*) FROM information_schema.role_table_grants WHERE table_schema = 'public'
            AND grantee IN ('anon','authenticated') AND privilege_type IN ('TRUNCATE','TRIGGER','REFERENCES')) = 0,
         're-apply removes them again';
END $$;
\echo PASS: API ROLE DDL PRIVILEGES (B6)
ROLLBACK;
