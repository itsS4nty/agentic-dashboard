-- The real control is not what the prompt says: it is the permission.
-- The agent logs in with this user and, whatever it is told, cannot write anything.

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'agent') THEN
    CREATE ROLE agent LOGIN PASSWORD 'agent';
  END IF;
END
$$;

GRANT CONNECT ON DATABASE billing TO agent;
GRANT USAGE ON SCHEMA public TO agent;
GRANT SELECT ON ALL TABLES IN SCHEMA public TO agent;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT ON TABLES TO agent;

-- Neither create tables nor touch the existing ones.
REVOKE CREATE ON SCHEMA public FROM agent;
