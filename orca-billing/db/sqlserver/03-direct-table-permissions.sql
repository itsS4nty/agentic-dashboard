/*
  Permissions if they read directly from your tables (instead of creating the views).

  Same idea as always: the agent can only SELECT, and only on the tables it needs.
  List them one by one. Do not use db_datareader: that gives it the whole database, payroll included.

  Run as an administrator, changing the password and the table names first.
*/

IF NOT EXISTS (SELECT 1 FROM sys.server_principals WHERE name = 'billing_agent')
    CREATE LOGIN billing_agent WITH PASSWORD = 'CHANGE-THIS-PASSWORD';
GO

IF NOT EXISTS (SELECT 1 FROM sys.database_principals WHERE name = 'billing_agent')
    CREATE USER billing_agent FOR LOGIN billing_agent;
GO

-- One line per table the agent needs to read. Nothing more.
GRANT SELECT ON dbo.YOUR_INVOICES           TO billing_agent;
GRANT SELECT ON dbo.YOUR_INVOICE_LINES      TO billing_agent;
GRANT SELECT ON dbo.YOUR_CONTRACTS          TO billing_agent;
GRANT SELECT ON dbo.YOUR_RATES              TO billing_agent;
GRANT SELECT ON dbo.YOUR_ACTIVE_SERVICES    TO billing_agent;
GRANT SELECT ON dbo.YOUR_PRODUCTS           TO billing_agent;
GRANT SELECT ON dbo.YOUR_CATEGORIES         TO billing_agent;
GRANT SELECT ON dbo.YOUR_CUSTOMERS          TO billing_agent;
GRANT SELECT ON dbo.YOUR_SITES              TO billing_agent;
GO

/*
  So that the agent can explore the schema and propose the table map to you, grant it this as well.
  It is only the list of tables and columns, not the data:

    GRANT VIEW DEFINITION ON SCHEMA::dbo TO billing_agent;

  If you do not want even that, fill in the map by hand and do not grant it.

  Check, with that user:
    SELECT COUNT(*) FROM dbo.YOUR_INVOICES;     -- returns a number
    SELECT TOP 1 * FROM dbo.PAYROLL;            -- must fail
    UPDATE dbo.YOUR_INVOICES SET total = 0;     -- must fail
*/
