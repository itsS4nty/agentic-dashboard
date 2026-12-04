/*
  Views the agents read, on SQL Server.

  The agents do NOT read your tables: they read these nine views. That way you can change whatever you
  like internally without touching the agents, and permission is granted on this alone.

  What you need to do: replace each FROM with your real tables and check that each column
  contains what the comment says. The names of the views and columns are NOT to be changed:
  they are the ones the agents' instructions expect.

  Run as an administrator on the billing database.
*/

IF SCHEMA_ID('agent') IS NULL EXEC('CREATE SCHEMA agent');
GO

-- ── Customers and shops ─────────────────────────────────────────────────────

CREATE OR ALTER VIEW agent.customers AS
SELECT
    c.code          AS id,        -- short, stable customer identifier
    c.legal_name    AS name
FROM dbo.YOUR_CUSTOMERS AS c;     -- ← your table
GO

CREATE OR ALTER VIEW agent.sites AS
SELECT
    s.code          AS id,
    s.customer_code AS customer_id,
    s.name          AS name
FROM dbo.YOUR_SITES AS s;         -- ← your table
GO

-- ── Catalogue ───────────────────────────────────────────────────────────────

CREATE OR ALTER VIEW agent.categories AS
SELECT
    cat.code        AS id,
    cat.name        AS name,
    cat.vat         AS vat_rate   -- percentage: 21 means 21%
FROM dbo.YOUR_CATEGORIES AS cat;
GO

CREATE OR ALTER VIEW agent.catalog AS
SELECT
    p.reference     AS sku,
    p.name          AS name,
    p.category      AS category_id,
    p.unit          AS unit
FROM dbo.YOUR_PRODUCTS AS p;
GO

-- ── Contracts ───────────────────────────────────────────────────────────────

CREATE OR ALTER VIEW agent.contracts AS
SELECT
    ct.id                  AS id,
    ct.customer_code       AS customer_id,
    ct.contract_number     AS number,
    ct.signature_date      AS signed_on,
    ct.end_date            AS valid_until,
    ct.invoicing_terms     AS billing_terms,
    ct.payment_method      AS payment_terms,
    ct.scope               AS service_scope,     -- TEXT: what it covers and what it excludes. The agent quotes it.
    ct.discounts_policy    AS discount_policy    -- TEXT: e.g. "requires a written agreement"
FROM dbo.YOUR_CONTRACTS AS ct;
GO

CREATE OR ALTER VIEW agent.rates AS
SELECT
    r.contract_id   AS contract_id,
    r.reference     AS sku,
    r.price         AS agreed_price     -- agreed unit price, excluding VAT
FROM dbo.YOUR_RATES AS r;
GO

CREATE OR ALTER VIEW agent.active_services AS
SELECT
    sa.contract_id  AS contract_id,
    sa.site_code    AS site_id,
    sa.reference    AS sku            -- service that shop has under contract and that must be billed
FROM dbo.YOUR_ACTIVE_SERVICES AS sa;
GO

-- ── Invoices ────────────────────────────────────────────────────────────────

CREATE OR ALTER VIEW agent.invoices AS
SELECT
    f.id                AS id,
    f.invoice_number    AS number,
    f.customer_code     AS customer_id,
    f.site_code         AS site_id,
    f.invoice_date      AS issue_date,
    f.payment_due_date  AS due_date,
    CASE WHEN f.is_issued = 1 THEN 'issued' ELSE 'draft' END AS status,
    CAST(f.is_monthly_fee AS bit) AS recurring,      -- 1 for the shop's monthly fees
    f.concept           AS concept,
    f.remarks           AS notes,                    -- free text: the agent uses it as a clue, not as the truth
    f.taxable_amount    AS subtotal,
    f.vat_amount        AS vat_total,
    f.total             AS total
FROM dbo.YOUR_INVOICES AS f
WHERE f.invoice_date >= DATEADD(month, -3, GETDATE())    -- window: no need to give it the whole history
  AND f.is_void = 0;
GO

CREATE OR ALTER VIEW agent.invoice_lines AS
SELECT
    l.invoice_id    AS invoice_id,
    l.line_number   AS line_no,
    l.line_text     AS description,
    l.reference     AS sku,          -- may be empty or hold a code that is not in the catalogue: that is a finding, not a view error
    l.qty           AS quantity,
    l.price         AS unit_price,
    l.vat           AS vat_rate,
    l.amount        AS net_amount    -- quantity × unit_price, excluding VAT
FROM dbo.YOUR_INVOICE_LINES AS l;
GO
