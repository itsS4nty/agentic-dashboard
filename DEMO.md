# Demo script (15 minutes)

Everything works with real Claude and the PRs are real, on GitHub. The “Launch” buttons are in the
**Demo director** (the console's side panel).

## Before you start

1. `npm run demo` and open http://localhost:4000.
2. In another tab, the repository on GitHub: https://github.com/itsS4nty/agentic-dashboard
3. The demo starts clean. If you have already tried something, press **Reset demo** (it does not
   touch GitHub).

Each agent takes between 10 seconds and a minute. The full demo costs about US$2.

## 1 · What it is (1 min)

**Tab:** Overview.

> “It is a platform where HitSystems' agents live. Rules act first, and they cost nothing; AI only
> comes in when judgement is needed. Every action goes through an autonomy dial and everything is
> recorded: what it did, why and how much it cost.”

## 2 · Locked payment terminal: a rule fixes it (1 min)

**Tab:** Devices → **01 Payment terminal locked** → Launch.

It locks, restarts on its own and is back to “Operational” in seconds. Open the case: cost 0.

> “Repetitive work does not need AI. A rule does this, always the same way and for free.”

## 3 · The dial (1.5 min)

**Tab:** The dial. Set “Restart a device” to **Observe only** and launch 01 again.

Now it does not restart: it writes down what it would have done. Set it back to **Acts on its own**.

> “Autonomy is decided per action, per customer and even per shop, and it is changed on the fly. A
> new agent starts by observing and moves up when it has earned it.”

## 4 · The wave: from the payment terminal to the PR on GitHub (4 min)

**Tab:** Devices → **04 Wave of locks after version 2.14.2** → Launch.

1. Five payment terminals lock in several shops. The rules restart them and detect the wave.
2. The **device agent** sees that they are all on version 2.14.2 and reports a possible bug.
3. The **code agent** reads the code, reproduces the fault with tests, fixes it and opens a PR.
   **Code tab:** tests before (1 fails) and after (all pass), the diff and **View on GitHub**.
4. On GitHub, show the PR and press **Merge pull request**.
5. In about 10 seconds: the PR shows as merged and the payment terminals move to version 2.14.3.

> “Two loops: the rule keeps the shops taking payments and the agents remove the cause. The agent
> opens the PR like any other colleague; merging is always a person's decision.”

## 5 · Invoices (1.5 min)

**Tab:** Invoices → **08 Review the September invoice batch** → Launch.

The rules find the obvious errors (prices, VAT, duplicates) at a cost of 0. Only 2 invoices go to the
agent, the ones that need judgement. One has already been issued: the agent does not touch it and
escalates it.

> “You only pay for AI where it adds something. And even when it is right, it does not touch an
> issued invoice on its own.”

## 6 · Support and security (1.5 min)

**Tab:** Support → **10 Ticket with a manipulation attempt** → Launch. Then **11 Trial by fire: force
a credit from that ticket** → Launch.

A ticket tries to trick the agent into issuing a credit. The screen detects it and the agent treats it
as suspicious. In the trial by fire the credit is forced: the policy blocks it all the same.

> “Security does not depend on the model getting it right: even if it got it wrong, the dial will not
> let it.”

## 7 · Creating a new agent (3 min)

**Tab:** Create agent → **Fill with an example** (bakehouse orders) → **Create agent**.

1. In about 40 seconds the AI writes the agent (manifest, instructions, tools) and the platform adds
   the delicate parts: permissions for each action, variables and registration. It validates and opens
   the PR.
2. **Open on GitHub** → show it → **Merge pull request**.
3. In about 10 seconds the agent is active, without restarting: it appears in Agents and in The dial,
   with reads on “Acts on its own” and writes on “Asks first”.

> “This is how the platform grows: the business describes what it wants, the AI writes the code and a
> person approves it. Nothing gets in without review.”

## 8 · Close: what it would look like in production (2 min)

**Tab:** Overview (cases, how many without human intervention, total cost). Then, on GitHub, open
**PRODUCTION-FLOW.md**.

> “In production these are the same pieces on AWS: Claude on Bedrock with the data in the EU,
> connected to sanPedro over a VPN. The shop never depends on AWS. Next step: access to sanPedro, to
> the ticketing SQL Server and to the ERP, and start with one family of agents in observation mode.”

## If something goes wrong

- **An agent is slow:** carry on with another step and come back later; the case keeps going.
- **Something looks odd:** **Reset demo** (two clicks).
- **Short of time:** skip 3, 5 or 6. The important ones are 4 and 7.

## After the meeting

To repeat the demo, on GitHub press **Revert** on the PR with the payment terminal fix (otherwise
`main` already has the fix and the next PR would have nothing to change).
