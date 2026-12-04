/*
  The agent's user: read-only, and only on the views.

  This is the real control. An agent's instructions are text and can be changed; this
  cannot. With this user, the agent cannot write even if asked to.

  Run as an administrator. Change the password first, and keep it wherever you keep the others.
*/

-- 1. Server login
IF NOT EXISTS (SELECT 1 FROM sys.server_principals WHERE name = 'billing_agent')
    CREATE LOGIN billing_agent WITH PASSWORD = 'CHANGE-THIS-PASSWORD';
GO

-- 2. User in the billing database
IF NOT EXISTS (SELECT 1 FROM sys.database_principals WHERE name = 'billing_agent')
    CREATE USER billing_agent FOR LOGIN billing_agent;
GO

-- 3. SELECT only, and only on the schema of the views
GRANT SELECT ON SCHEMA::agent TO billing_agent;

-- 4. Nothing on the real tables, in case someone widens permissions by mistake one day
DENY SELECT, INSERT, UPDATE, DELETE ON SCHEMA::dbo TO billing_agent;
GO

/*
  Check. With that user:
    SELECT COUNT(*) FROM agent.invoices;       -- must return a number
    SELECT TOP 1 * FROM dbo.YOUR_INVOICES;     -- must fail on permissions
    UPDATE agent.invoices SET total = 0;       -- must fail on permissions
*/
