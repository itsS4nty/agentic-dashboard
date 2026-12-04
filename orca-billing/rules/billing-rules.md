# Invoice review rules

Data: `data/invoices-2026-09.json` (30 invoices from September 2026, issued and drafts) and
`data/contracts-and-catalog.json` (product catalogue with its VAT rates and one contract per customer).

Amounts are expressed in euros including VAT and as absolute values. On each line,
`total` is the net amount (`qty × unitPrice`); VAT is added separately in `vatTotal`.

## Deterministic checks

These need no judgement: they are either met or not.

| Name | What it checks |
|---|---|
| `contract_price` | Each line is billed at the rate agreed in the customer's contract. If the contract sets no rate for that reference, the catalogue one applies. |
| `catalog_vat` | The VAT rate of the line is that of the product's category in the catalogue. |
| `duplicate_line` | The same reference, quantity and price do not appear twice on the same invoice. |
| `total_mismatch` | `subtotal` is the sum of the net amounts, `vatTotal` the corresponding VAT, and `total` the sum of both. |
| `unbilled_service` | The recurring monthly fees include all the active services of that shop according to the contract. |

## What needs judgement

These are not rules: they are signals for a person or an agent to decide on.

- **Items that do not fit the scope of the contract.** The reference and price may match
  and the text may still describe work that the contract excludes.
- **Unsupported discounts.** The contract requires a written agreement signed by both parties. A
  free-text note is not a written agreement.

## Business rule that overrides everything

An **issued** invoice is never corrected on its own: a corrective invoice is proposed and it is
escalated to Administration. Only **drafts** allow a direct correction to be proposed.
