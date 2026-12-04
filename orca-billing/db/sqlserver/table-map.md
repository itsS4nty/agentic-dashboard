# Table map

Fill in this file **only if you would rather the agents read directly from your tables**, instead
of creating the views in `01-views.sql`.

If this file exists and is filled in, the agents read it before querying anything and use these
names. If it does not exist, they use the names of the views. There is no need to touch the agents'
instructions in either case.

> A trick for filling it in without typing it by hand: ask the agent to explore the database with the
> connector's `search_objects` tool and propose the map to you. Then you review it, since you are
> the ones who know which table is the right one when there are three that look alike.

## How to fill it in

One line per concept. On the left what the agent needs, on the right what it is called in
your database. If a column does not exist, write `does not exist` and say in the notes how it is derived.

## Invoices

| The agent needs | Your table and column |
|---|---|
| invoices table | `dbo.???` |
| identifier | `???` |
| invoice number | `???` |
| customer | `???` |
| shop | `???` |
| date | `???` |
| status (issued or draft) | `???` — say what each value means |
| is a monthly fee | `???` |
| concept | `???` |
| notes or remarks | `???` |
| net amount | `???` |
| VAT amount | `???` |
| total | `???` |

## Invoice lines

| The agent needs | Your table and column |
|---|---|
| lines table | `dbo.???` |
| invoice it belongs to | `???` |
| description | `???` |
| product reference or code | `???` |
| quantity | `???` |
| unit price | `???` |
| VAT percentage | `???` |
| amount excluding VAT | `???` |

## Contracts, rates and services

| The agent needs | Your table and column |
|---|---|
| contracts table | `dbo.???` |
| contract number | `???` |
| service scope text | `???` — the agent quotes it, so it has to be the real text |
| discount policy | `???` |
| agreed rates table | `dbo.???` (contract, reference, price) |
| active services per shop table | `dbo.???` (contract, shop, reference) |

## Catalogue, customers and shops

| The agent needs | Your table and column |
|---|---|
| product catalogue | `dbo.???` (reference, name, category) |
| categories with their VAT rate | `dbo.???` |
| customers | `dbo.???` |
| shops | `dbo.???` (with the customer each belongs to) |

## House rules

Write here what the agent cannot guess by looking at the database:

- **Which invoices to ignore:** void ones, test ones, corrective invoices already issued… and how to recognise them.
- **Time window:** for example, "only the last three months".
- **Amounts:** if one column includes VAT and another does not, say so here. It is the number one source of
  silly mistakes.
- **Anything odd** that you know and that is not written down anywhere.

## Notes

(Free space for whatever does not fit above.)
