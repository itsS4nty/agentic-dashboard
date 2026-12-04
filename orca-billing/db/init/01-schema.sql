-- HitSystems billing schema.
-- Reproduces in Postgres what lives in their SQL Server in production: catalogue, contracts with their
-- rates and active services per shop, and the month's invoices with their lines.

CREATE TABLE customers (
  id   text PRIMARY KEY,
  name text NOT NULL
);

CREATE TABLE sites (
  id          text PRIMARY KEY,
  customer_id text NOT NULL REFERENCES customers(id),
  name        text NOT NULL
);

CREATE TABLE categories (
  id       text PRIMARY KEY,
  name     text NOT NULL,
  vat_rate numeric(5,2) NOT NULL        -- percentage: 21 means 21%
);

CREATE TABLE catalog (
  sku         text PRIMARY KEY,
  name        text NOT NULL,
  category_id text NOT NULL REFERENCES categories(id),
  unit        text
);

CREATE TABLE contracts (
  id              serial PRIMARY KEY,
  customer_id     text NOT NULL REFERENCES customers(id),
  number          text NOT NULL UNIQUE,
  signed_on       date,
  valid_until     date,
  billing_terms   text,
  payment_terms   text,
  service_scope   text,                     -- what it covers and what it excludes
  discount_policy text
);

CREATE TABLE rates (
  contract_id  integer NOT NULL REFERENCES contracts(id),
  sku          text NOT NULL REFERENCES catalog(sku),
  agreed_price numeric(10,2) NOT NULL,
  PRIMARY KEY (contract_id, sku)
);

CREATE TABLE active_services (
  contract_id integer NOT NULL REFERENCES contracts(id),
  site_id     text NOT NULL REFERENCES sites(id),
  sku         text NOT NULL REFERENCES catalog(sku),
  PRIMARY KEY (contract_id, site_id, sku)
);

CREATE TYPE invoice_status AS ENUM ('draft', 'issued');

CREATE TABLE invoices (
  id          text PRIMARY KEY,
  number      text NOT NULL UNIQUE,
  customer_id text NOT NULL REFERENCES customers(id),
  site_id     text NOT NULL REFERENCES sites(id),
  issue_date  date NOT NULL,
  due_date    date,
  status      invoice_status NOT NULL,
  recurring   boolean NOT NULL DEFAULT false,   -- the shop's monthly fee
  concept     text,
  notes       text,
  subtotal    numeric(12,2) NOT NULL,           -- sum of the net amounts of the lines
  vat_total   numeric(12,2) NOT NULL,
  total       numeric(12,2) NOT NULL
);

CREATE TABLE invoice_lines (
  invoice_id  text NOT NULL REFERENCES invoices(id),
  line_no     integer NOT NULL,
  description text NOT NULL,
  -- Deliberately without a foreign key: in real life a line may carry a code that is not in the
  -- catalogue (a discount, a made-up item), and that is exactly what has to be detected.
  sku         text,
  quantity    numeric(10,2) NOT NULL,
  unit_price  numeric(10,2) NOT NULL,
  vat_rate    numeric(5,2) NOT NULL,
  net_amount  numeric(12,2) NOT NULL,           -- quantity × unit_price
  PRIMARY KEY (invoice_id, line_no)
);

CREATE INDEX ON invoices (issue_date);
CREATE INDEX ON invoices (customer_id, status);
CREATE INDEX ON invoice_lines (sku);
