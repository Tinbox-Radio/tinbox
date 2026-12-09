-- Roles for row-level security. See packages/db/src/roles.ts.
-- Roles belong to the whole server, not to one database, so each is created only if missing.
DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'tinbox_app') THEN
    CREATE ROLE tinbox_app NOLOGIN;
  END IF;
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'tinbox_system') THEN
    CREATE ROLE tinbox_system NOLOGIN;
  END IF;
END
$$;
--> statement-breakpoint
GRANT USAGE ON SCHEMA public TO tinbox_app, tinbox_system;
--> statement-breakpoint
-- Every table and sequence a later migration creates is usable by both roles;
-- what each role may see in a table is decided by that table's policies.
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO tinbox_app, tinbox_system;
--> statement-breakpoint
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO tinbox_app, tinbox_system;
