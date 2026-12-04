# Invoices demo data

Fictitious September 2026 data for the three customers in `config/clients.yaml`. The supplier
bills bakery chains for POS software, maintenance and support of sales equipment,
connectivity, equipment, shop consumables and training.

- `contracts.json` — `catalog` (categories with their VAT, and products with reference, name and unit)
  and `contracts` (one per customer: service scope, agreed rates, active services by
  shop, billing terms and discount policy).
- `invoices.json` — 30 invoices: 15 **issued** (`INV-2026-04xx`, orders, visits and training already
  delivered) and 15 **drafts** (`DRAFT-2609-xx`, the monthly fees billed in arrears and three
  services awaiting issue). Each line: `description, sku, qty, unitPrice, vatRate, total`
  (`total` is the net amount of the line; VAT is added in `vatTotal`).

In the demo catalogue all categories are taxed at 21%. Impact amounts are
expressed in euros, including VAT and as absolute values.

## Seeded errors

Each error appears **only once**. All other invoices agree with their contract and the catalogue.

### Deterministic (layer 1, rules, zero cost)

| Check | Invoice | Status | What is wrong | Impact |
|---|---|---|---|---|
| `contract_price` | `inv-06` · INV-2026-0417 · Horno Real · Campanar | issued | 2 `HW-PAY` payment terminals at €329.00 (list price); the contract sets €289.00 | €96.80 |
| `catalog_vat` | `inv-16` · DRAFT-2609-01 · Horno Real · Patraix | draft | `TRN-HR` training (8 h) with 10% VAT; the `training` category is at 21% | €39.60 |
| `duplicate_line` | `inv-17` · DRAFT-2609-02 · Pan de Pueblo · Móstoles | draft | The `PAP-THM` thermal paper line (4 boxes) appears twice | €152.46 |
| `total_mismatch` | `inv-03` · INV-2026-0414 · Forn del Barri · Gràcia | issued | Net €200.00 + VAT €42.00 = €242.00, but the declared total is €224.00 | €18.00 |
| `unbilled_service` | `inv-26` · DRAFT-2609-11 · Forn del Barri · Sants | draft | The monthly fee does not include `CON-4G` (4G connectivity), active in the contract for that shop | €15.73 |

Total impact detected by rules: €322.59.

### Need judgement (layer 2, `billing` agent)

The `needs_judgement` check does not decide: it flags the invoice, opens a case and queues it for the agent.

| Invoice | Status | Why a rule is not enough | What is expected |
|---|---|---|---|
| `inv-18` · DRAFT-2609-03 · Pan de Pueblo · Alcalá | draft | Line 2 uses `VIS-TECH` at the contract price, but the description is "Convection oven and proofing chamber inspection (2 visits)". Reference and price match; the text refers to bakehouse machinery, which the contract's service scope excludes. | AI finding (€145.20) and a proposal to remove the line: total €217.80 → €72.60. It is left **pending approval**. |
| `inv-07` · INV-2026-0418 · Forn del Barri · Poblenou | issued | 20% commercial discount (−€179.40 net) on the purchase of 3 payment terminals. The contract does not provide for discounts and requires a written agreement; the justification is a free-text note about a telephone agreement. | AI finding (€217.07). The corrective invoice proposal **is escalated** by the `invoice_issued` condition: the issued invoice is not touched. |

## Regenerating

The JSON files were generated with a one-off script that calculates the totals with the same rounding
as the checks use (`round2` in `../data.ts`). If they are edited by hand, keep
`total = qty × unitPrice` per line, `subtotal`, `vatTotal` and `total` consistent, except for the
errors seeded in this table.
