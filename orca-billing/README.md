# Invoice review agents

Four agents that share out the review of the month's invoices, with a person deciding before
anything is written to a customer. There is no program to maintain: **each agent is a text file**.

```
Coordinator
    │
    ├──▶ Detector ──▶ Analyst ──▶ [ a person approves ] ──▶ Writer
         rules        judgement                             notices
```

- **Detector.** Applies the deterministic checks: contract price, VAT, duplicate lines,
  total mismatches and active services left unbilled. Cheap and always the same. Whatever no rule
  covers is marked as doubtful.
- **Analyst.** Confirms or dismisses each finding by quoting the contract, resolves the doubtful ones and
  applies the business rule: an invoice already issued is never corrected on its own, a corrective invoice is proposed.
- **Writer.** Writes one notice per customer, and only after a person approves.
- **Coordinator.** Shares out the work, waits for each one, asks the person and closes. It is what
  avoids having to write a program: coordination is instructions too.

It relies on [Orca](https://www.onorca.dev), which is where the agents live, and on Codex, which does
the reasoning. With the subscription you already have, without paying for tokens separately.

## What is in this folder

| Folder | What it is |
|---|---|
| `agents/` | The four agents, in plain text. This is what really matters. |
| `rules/` | The billing checks, also as text. |
| `db/` | The sample database: `docker compose up -d` and inside are the schema, the data and the read-only user. |
| `db/sqlserver/` | What has to be configured to read from a SQL Server: views or direct reading of your tables, read-only user and connector, with its own README. |
| `data/` | The same data in JSON, in case you do not want to start the database. |
| `output/` | Where the agents write when they run. |
| `example-run/` | The result of a real run, so you can see it without launching anything. |
| `setup-machine.sh` | Gets the machine ready and tells you what is missing. Optional. |
| `launch.sh` | For running it with nobody there. Optional. |

## Getting it running on a new machine

```bash
./setup-machine.sh
```

It installs whatever is missing (Node, Orca, Codex), registers this folder in Orca and tells you what you
have to do yourself. By hand, these are the steps:

| Step | How | Person? |
|---|---|---|
| 1. Node 22 or later | `brew install node` | No |
| 2. Orca | `brew install --cask stablyai/orca/orca` | No |
| 3. Open Orca for the first time | Choose Codex as the default agent | Yes, two clicks |
| 4. Codex | `npm install -g @openai/codex` | No |
| 5. Sign in | `codex login`, which opens the browser | Yes, it is their account |
| 6. Codex argument in Orca | Settings → Agents → Codex: `--dangerously-bypass-approvals-and-sandbox` | Yes, one click |
| 7. Register this folder | `orca repo add --path <path to this folder>` | No |
| 8. Database | `cd db && docker compose up -d` | No |
| 9. Database connector | The `[mcp_servers.billing]` block in `~/.codex/config.toml` | No |

About step 6: inside its sandbox, Codex cannot reach Orca (verified:
`runtimeReachable: false`) and cannot report that it has finished. That is why Orca ships with
that mode switched on out of the box. Only accept it on a dedicated machine with restricted access.

One detail that is confusing the first time: **Codex and Claude show welcome screens** that leave
the tab waiting without it being obvious. You answer them once per machine and they do not come back.

## The database

The agents read from a Postgres, just as they will read from the SQL database on your server:

```bash
cd db && docker compose up -d
```

It starts a Postgres 17 on port 5434 and loads everything on start-up: the schema
(`db/init/01-schema.sql`), the September data (`02-data.sql`) and an `agent` user that
**can only SELECT** (`03-read-only-user.sql`). There are nine tables: invoices and their lines,
contracts with their agreed rates and active services per shop, the catalogue with the VAT rate of each
category, and customers and shops.

The agent gets there with an MCP connector, [DBHub](https://github.com/bytebase/dbhub), which is also
declared read-only. Two locks: even if someone changes the agent's instructions, it still
cannot write. To register it in Codex, add this to `~/.codex/config.toml` with the path to your
folder:

```toml
[mcp_servers.billing]
command = "npx"
args = ["-y", "@bytebase/dbhub@latest", "--config", "<path>/db/dbhub.toml"]
startup_timeout_sec = 60
tool_timeout_sec = 120
```

Check it with `codex mcp list`. For Claude Code the folder's `.mcp.json` is already there, pointing
to the same connection file.

If you do not start the database, the agents make do with the JSON files in `data/`: they say so in their
report and carry on. That way the demo is never left stranded.

## Running it

In Orca, open an agent tab with Codex and paste in the contents of `agents/00-coordinator.md`.
That is it. It sets up the run, chains the three tasks, puts in the decision gate, launches each
agent when its turn comes, asks you before drafting and closes. You answer `approve`,
`drafts only` or `cancel`.

From the terminal, if you would rather not touch the window:

```bash
codex "$(cat agents/00-coordinator.md)"
```

It takes about ten minutes. When it finishes, `output/` holds the findings, the assessment, the notices per
customer and an internal summary.

### With nobody there

- `./launch.sh` acts as coordinator from the terminal, with the same orchestration. With
  `AUTO_ANSWER="approve"` it runs from start to finish on its own.

If it is going to run on its own every morning, it is better for the agents only to read and report: with
nobody to approve, the decision gate is pointless and writes should wait until someone looks at them.

## Using it with real data

Today the agents read from the Postgres in `db/`. To read from your SQL Server everything is prepared in
**[`db/sqlserver/`](db/sqlserver/README.md)**, with **two routes to choose from**:

- **With views.** You create nine views that point at your tables. The agent sees only that, and the
  filters (recent months, no void invoices) are enforced by the database. It is the most solid option if
  this is going to stay in service.
- **Reading your tables.** No views: you grant read-only permission table by table and fill in
  `table-map.md`, a file where you note down what everything is called in your database. The agents
  read it before querying, so their instructions need no changes. It is set up in minutes, but
  the filters then depend on the agent and every schema change means updating the map.

And if you do not even want to fill in the map? That works too: with permission to see the schema, the agent
explores the database and finds the tables on its own. It will record it in its report. It is slower and it may
hesitate between two similar tables, so for something that runs every day the map is better.

The same connector serves both engines; only the connection string changes.

The schema in `db/init/01-schema.sql` also works as a script for the conversation with them: it is what
the agent needs to know about their billing, and you can see at a glance whether anything is missing from their database.

The rules in `rules/billing-rules.md` are edited in the same way: they are text, maintained by whoever knows
billing, not by whoever knows programming.

## What Orca does here and what it does not

**What it brings:** each agent in its own tab, all visible at once; tasks with dependencies, decision
gates for approvals and messaging between agents; and a command line with which an
agent can run the whole thing, which is what allows the coordinator to be another agent.

**What does not work** (Orca 1.4.209, 23/09/2026):

- **With Claude**, `orca orchestration worker-start` always fails: the agent starts fine, but Orca
  does not detect that it is ready and the wait times out. Orca waits for the screen to go still
  (`tui-idle`) and with a freshly started Claude that never happens; with Claude already running, the same
  wait is satisfied in 2 seconds. It is open as
  [#22040](https://github.com/stablyai/orca/issues/22040): the same task starts in half a
  minute with Codex, and with Claude it sits for seven minutes doing nothing. Codex, Cursor and Copilot are
  pre-trusted in its code; Claude is not ([#21867](https://github.com/stablyai/orca/issues/21867)).
- `orca orchestration ask`, the blocking question, requires a supervised task, so it does not work
  with Claude either. With Claude you would have to coordinate from outside and approve through a file.
- Answers to a question do not come back to the inbox of the agent that asked it.

**With Codex it does work**: `worker-start` starts the agent, hands it the task and receives its completion
notice. That is why the main route uses Codex.
