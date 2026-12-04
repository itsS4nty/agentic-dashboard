# Connecting the agents to your SQL Server

This folder is what is needed for the agents to stop reading the sample database and read the
real billing data. It is three steps and none of them involves programming.

There are **two ways of doing it** and both are ready. Choose one:

| | Option A: with views | Option B: reading your tables |
|---|---|---|
| What you have to do | Create nine views | Fill in a file with the names of your tables |
| What the agent sees | Only what you expose | The tables you grant it permission on |
| If you change a table | You adjust the view, nothing else | The map has to be updated |
| Filters (void invoices, three months) | Enforced by the database | Depend on the agent applying them |
| Work for your DBA | A good hour | A few minutes |

**I recommend A** if this is going to stay in service: filters and permissions are enforced by the
database, not by the agent's good will. **B** is ideal for trying it out quickly and deciding later.

Both use the same read-only user and the same connector; the only difference is what you grant
permission on and whether you fill in the map.

---

# Option A: with views

The agents do not read your tables, they read nine views. You decide what sits behind each one.
If you change a table internally tomorrow, you change the view and the agents do not even notice.

## Step 1. Create the views

Open [`01-views.sql`](01-views.sql) and replace each `FROM dbo.YOUR_...` with your real
tables. **The names of the views and of their columns stay as they are**: they are what the agents expect.

The nine views and what each one must hold:

| View | What it contains | Detail that matters |
|---|---|---|
| `agent.invoices` | One row per invoice | `status` must say `issued` or `draft`. It is what decides between correcting and proposing a corrective invoice |
| `agent.invoice_lines` | One row per invoice line | `net_amount` is quantity × price, excluding VAT. `sku` may be empty: that is a finding, not a fault |
| `agent.contracts` | One contract per customer | `service_scope` and `discount_policy` are **free text**: the agent reads and quotes them |
| `agent.rates` | Agreed price per reference and contract | Excluding VAT |
| `agent.active_services` | Which services each shop has under contract | It is what makes it possible to detect monthly fees with something missing |
| `agent.catalog` | Reference, name and category | |
| `agent.categories` | Category and its VAT rate | The correct VAT rate comes from here, not from the invoice |
| `agent.customers` | Identifier and legal name | |
| `agent.sites` | Shop and the customer it belongs to | |

Two tips on the data window:

- `agent.invoices` has a three-month filter. Do not give it the whole history: it does not need it and
  you do not want it reading it.
- If you have void or test invoices, exclude them there. What is not in the view does not exist for
  the agent.

## Step 2. Create the user

Run [`02-read-only-user.sql`](02-read-only-user.sql), changing the password first. It creates a
user that **can only SELECT and only on the views**, and that is denied access to the
real tables.

This is the most important part of the whole set-up. An agent's instructions are a text file
that anyone can change; database permissions are not. Check them with that user:

```sql
SELECT COUNT(*) FROM agent.invoices;     -- returns a number
SELECT TOP 1 * FROM dbo.YOUR_INVOICES;   -- must fail
UPDATE agent.invoices SET total = 0;     -- must fail
```

If the last two do not fail, stop: something is wrong with the permissions.

## Step 3. Point the connector at your server

In [`dbhub.sqlserver.toml`](dbhub.sqlserver.toml) enter your server, database and the
password from step 2. Then, in `~/.codex/config.toml` on the machine where the agents run:

```toml
[mcp_servers.billing]
command = "npx"
args = ["-y", "@bytebase/dbhub@latest", "--config", "<path>/db/sqlserver/dbhub.sqlserver.toml"]
startup_timeout_sec = 60
tool_timeout_sec = 120
```

Check it is there with `codex mcp list` and try it with a one-off query:

```bash
codex "With the execute_sql tool of the billing connector, run: SELECT COUNT(*) FROM agent.invoices; and reply with the number only."
```

If it returns a number, you are done: the agents are reading your billing data.

---

# Option B: reading directly from your tables

If you would rather not create views, the agents can work against your tables. It is two steps.

## B1. Grant permission, table by table

Run [`03-direct-table-permissions.sql`](03-direct-table-permissions.sql), which creates the same
read-only user and grants it `SELECT` **only on the tables you list**.

Do not use `db_datareader`: that would give it the whole database, payroll included. One line per table,
and only the nine it needs.

## B2. Fill in the table map

Fill in [`table-map.md`](table-map.md): one line per concept, saying what it is called in
your database. **The agents read that file before querying anything** and use those names; there is
no need to touch their instructions.

To avoid typing it by hand, also grant it permission to see the schema
(`GRANT VIEW DEFINITION ON SCHEMA::dbo`) and ask the agent to explore and propose the map:

```bash
codex "With the search_objects tool of the billing connector, explore the schema and propose
the contents of db/sqlserver/table-map.md. Do not make things up: if you are torn between two tables, say so."
```

Review it yourselves before accepting it: it sees names, you know which table is the right one
when there are three that look alike.

The "House rules" section of the map holds the most important thing and the one nobody ever writes down:
which invoices to ignore, what time window to look at and whether any amount includes VAT.

## What you lose with this option

- **Filters become an instruction, not a lock.** Whether the agent looks only at the last
  three months and skips void invoices depends on it doing so; with views, the database shows it nothing else.
- **Every change to your schema means updating the map.** With views, you adjust the view.
- **The agent sees the real names of your tables.** Of no consequence if it is internal, something to
  think about if one day someone from outside operates that agent.

---

# A detail common to both options

By default the agents use the plain names `invoices`, `invoice_lines`, `contracts`… If your
views are in the `agent` schema (as in `01-views.sql`) or your tables have other names,
**fill in `table-map.md`**: for example `agent.invoices` instead of `invoices`. The agents
read it before querying and use whatever it says.

In other words: the map serves both options, and while it is in place, **there is no need to touch any
of the agents' files**.

## What has NOT been tested

This is written from the set-up that does work on PostgreSQL, and from the connection format
that the connector documents for SQL Server. **It has not been possible to test it against a real SQL
Server** because we have no access to one. The likely failures are one of these three things, all of
them configuration:

1. **Connection encryption.** Many SQL Servers require TLS: if the connection is refused, change
   `sslmode=disable` to `sslmode=true` in the dsn.
2. **Named instances.** If your server is `SERVER\SQLEXPRESS`, it goes as
   `&instanceName=SQLEXPRESS` at the end of the dsn, not with the backslash.
3. **Data types.** If any amount column is `money` or `decimal` with an unusual separator,
   check that the view returns it as a number and not as text.

Once you have it set up, tell me what failed and I will write it down here for next time.

## After this

With the views and the user created, the rest is already there: the four agents are text files and do
not change. What it is worth deciding before leaving it running on its own:

- **What it may do without asking.** For now, read and report. No writing to invoices.
- **Who approves** when the agent proposes correcting a draft.
- **Who finds out if one day it does not run.** No agent covers that: it takes an external watchdog,
  and it is explained in the main README.
