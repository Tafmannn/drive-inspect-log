-- Rollback of 20261218100200_restrict_api_role_table_ddl_privileges.
-- Restores exactly the grants recorded before the revoke (tables that still
-- exist), and the default privileges. The record table is kept as evidence.
DO $r$
DECLARE g record;
BEGIN
  FOR g IN
    SELECT r.table_name, r.grantee, r.privilege_type
      FROM axentra_private.revoked_api_table_grants_20261218 r
     WHERE to_regclass(format('public.%I', r.table_name)) IS NOT NULL
  LOOP
    EXECUTE format('GRANT %s ON TABLE public.%I TO %I', g.privilege_type, g.table_name, g.grantee);
  END LOOP;
END $r$;

ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
  GRANT TRUNCATE, TRIGGER, REFERENCES ON TABLES TO anon, authenticated;
