/**
 * Layer 1 · deterministic checks. Pure functions: same invoice and contract,
 * same result, no AI and zero cost.
 *
 * Five detect specific errors. The sixth, `needs_judgement`, decides nothing: it flags what
 * a rule cannot judge (free text, odd concepts) so that the agent can review it.
 */
import type { Catalog, Contract, Invoice } from './types.ts';
import { computeTotals, eur, lineBase, productFor, round2, withVat } from './data.ts';

export type CheckId =
  | 'contract_price'
  | 'catalog_vat'
  | 'duplicate_line'
  | 'total_mismatch'
  | 'unbilled_service'
  | 'needs_judgement';

export interface CheckContext {
  contract: Contract | undefined;
  catalog: Catalog;
  /** Invoices of the batch under review (for checks that span several invoices). */
  batch: Invoice[];
}

export interface CheckHit {
  check: CheckId;
  invoiceId: string;
  /** Tells apart findings from the same check on the same invoice. */
  key: string;
  /** Affected line (0-based index), if any. */
  lineIndex?: number;
  title: string;
  detail: string;
  /** Euros including VAT, as an absolute value. */
  amountImpact: number;
}

export type InvoiceCheck = (invoice: Invoice, ctx: CheckContext) => CheckHit[];

const TOLERANCE = 0.009;

function vatForSku(sku: string, cat: Catalog): number | undefined {
  const product = productFor(sku, cat);
  if (!product) return undefined;
  return cat.categories.find((c) => c.id === product.category)?.vatRate;
}

/** contract_price — the unit price does not match the agreed rate. */
export const contractPrice: InvoiceCheck = (invoice, { contract }) => {
  if (!contract) return [];
  const hits: CheckHit[] = [];
  invoice.lines.forEach((line, index) => {
    const rate = contract.rates.find((r) => r.sku === line.sku);
    if (!rate || Math.abs(line.unitPrice - rate.unitPrice) <= TOLERANCE) return;
    const base = round2((line.unitPrice - rate.unitPrice) * line.qty);
    hits.push({
      check: 'contract_price',
      invoiceId: invoice.id,
      key: `l${index}`,
      title: `Price differs from the contract for ${line.sku}`,
      detail:
        `Line ${index + 1} "${line.description}": ${line.qty} × ${eur(line.unitPrice)}; ` +
        `contract ${contract.number} sets ${eur(rate.unitPrice)}. ` +
        `${base > 0 ? 'Overcharged by' : 'Undercharged by'} ${eur(withVat(base, line.vatRate))} including VAT.`,
      amountImpact: withVat(base, line.vatRate),
    });
  });
  return hits;
};

/** catalog_vat — the VAT rate is not that of the product's category in the catalogue. */
export const catalogVat: InvoiceCheck = (invoice, { catalog }) => {
  const hits: CheckHit[] = [];
  invoice.lines.forEach((line, index) => {
    const expected = vatForSku(line.sku, catalog);
    if (expected === undefined || line.vatRate === expected) return;
    const base = lineBase(line);
    const impact = round2(Math.abs((base * (expected - line.vatRate)) / 100));
    hits.push({
      check: 'catalog_vat',
      invoiceId: invoice.id,
      key: `l${index}`,
      title: `VAT at ${line.vatRate}% where the catalogue says ${expected}%`,
      detail:
        `Line ${index + 1} "${line.description}" (net ${eur(base)}) carries VAT at ${line.vatRate}%; ` +
        `its category in the catalogue is taxed at ${expected}%. Difference in VAT amount: ${eur(impact)}.`,
      amountImpact: impact,
    });
  });
  return hits;
};

/** duplicate_line — two identical lines (description, reference, quantity and price). */
export const duplicateLine: InvoiceCheck = (invoice) => {
  const hits: CheckHit[] = [];
  const seen = new Map<string, number>();
  invoice.lines.forEach((line, index) => {
    const signature = [line.sku, line.description.trim().toLowerCase(), line.qty, line.unitPrice].join('|');
    const first = seen.get(signature);
    if (first === undefined) {
      seen.set(signature, index);
      return;
    }
    const impact = withVat(lineBase(line), line.vatRate);
    hits.push({
      check: 'duplicate_line',
      invoiceId: invoice.id,
      key: `l${index}`,
      title: `Duplicate line: ${line.sku}`,
      detail:
        `Line ${index + 1} repeats line ${first + 1} ("${line.description}", ${line.qty} × ${eur(line.unitPrice)}). ` +
        `Amount charged twice: ${eur(impact)} including VAT.`,
      amountImpact: impact,
    });
  });
  return hits;
};

/** total_mismatch — the declared totals do not follow from quantity × price + VAT. */
export const totalMismatch: InvoiceCheck = (invoice) => {
  const computed = computeTotals(invoice.lines);
  const problems: string[] = [];
  invoice.lines.forEach((line, index) => {
    if (Math.abs(line.total - lineBase(line)) > TOLERANCE) {
      problems.push(`line ${index + 1}: declares ${eur(line.total)} and ${line.qty} × ${eur(line.unitPrice)} = ${eur(lineBase(line))}`);
    }
  });
  if (Math.abs(invoice.subtotal - computed.subtotal) > TOLERANCE) {
    problems.push(`net amount: declares ${eur(invoice.subtotal)} and adds up to ${eur(computed.subtotal)}`);
  }
  if (Math.abs(invoice.vatTotal - computed.vatTotal) > TOLERANCE) {
    problems.push(`VAT: declares ${eur(invoice.vatTotal)} and comes to ${eur(computed.vatTotal)}`);
  }
  if (Math.abs(invoice.total - computed.total) > TOLERANCE) {
    problems.push(`total: declares ${eur(invoice.total)} and should be ${eur(computed.total)}`);
  }
  if (problems.length === 0) return [];
  return [
    {
      check: 'total_mismatch',
      invoiceId: invoice.id,
      key: 'totals',
      title: 'The total does not match the lines',
      detail: `Mismatch in ${problems.join('; ')}.`,
      amountImpact: round2(Math.abs(invoice.total - computed.total)),
    },
  ];
};

/** unbilled_service — an active service at the shop does not appear on any invoice in the batch. */
export const unbilledService: InvoiceCheck = (invoice, { contract, catalog, batch }) => {
  if (!contract || !invoice.recurring) return [];
  const siteInvoices = batch.filter((i) => i.clientId === invoice.clientId && i.siteId === invoice.siteId);
  const billedSkus = new Set(siteInvoices.flatMap((i) => i.lines.map((l) => l.sku)));
  const hits: CheckHit[] = [];
  for (const service of contract.activeServices) {
    if (!service.sites.includes(invoice.siteId) || billedSkus.has(service.sku)) continue;
    const rate = contract.rates.find((r) => r.sku === service.sku);
    const product = productFor(service.sku, catalog);
    const vatRate = vatForSku(service.sku, catalog) ?? 21;
    const impact = rate ? withVat(rate.unitPrice, vatRate) : 0;
    hits.push({
      check: 'unbilled_service',
      invoiceId: invoice.id,
      key: service.sku,
      title: `Active service not billed: ${product?.name ?? service.sku}`,
      detail:
        `Contract ${contract.number} has "${product?.name ?? service.sku}" active at this shop ` +
        `(${rate ? eur(rate.unitPrice) : 'no rate'} + VAT per month) and it does not appear on any invoice in the batch. ` +
        `${eur(impact)} including VAT is going unbilled.`,
      amountImpact: impact,
    });
  }
  return hits;
};

/**
 * needs_judgement — flags what a rule cannot decide:
 * discounts not provided for (their justification is free text), descriptions that are not the
 * catalogue product's, and products with no agreed price.
 */
export const needsJudgement: InvoiceCheck = (invoice, { contract, catalog }) => {
  const hits: CheckHit[] = [];
  invoice.lines.forEach((line, index) => {
    const product = productFor(line.sku, catalog);
    let reason: string | undefined;
    if (line.unitPrice < 0) {
      reason =
        `Line ${index + 1} "${line.description}" is a discount of ${eur(Math.abs(lineBase(line)))} not provided for in the contract` +
        (invoice.notes ? '; the justification is free text in the notes.' : '.');
    } else if (!product) {
      reason = `Line ${index + 1} uses reference ${line.sku}, which does not exist in the catalogue.`;
    } else if (contract && !contract.rates.some((r) => r.sku === line.sku)) {
      reason = `Line ${index + 1} bills ${line.sku}, which has no agreed price in contract ${contract.number}.`;
    } else if (!line.description.toLowerCase().startsWith(product.name.toLowerCase())) {
      reason =
        `Line ${index + 1} bills ${line.sku} ("${product.name}") with the description "${line.description}": ` +
        `reference and price match, but the text is not that of the contracted service.`;
    }
    if (!reason) return;
    hits.push({
      check: 'needs_judgement',
      invoiceId: invoice.id,
      key: `l${index}`,
      lineIndex: index,
      title: 'Needs judgement',
      detail: reason,
      amountImpact: withVat(lineBase(line), line.vatRate),
    });
  });
  return hits;
};

/** The five checks that produce rule findings, in the order they are applied. */
export const DETERMINISTIC_CHECKS: { id: Exclude<CheckId, 'needs_judgement'>; label: string; run: InvoiceCheck }[] = [
  { id: 'contract_price', label: 'Price differs from the contract', run: contractPrice },
  { id: 'catalog_vat', label: 'VAT differs from the catalogue', run: catalogVat },
  { id: 'duplicate_line', label: 'Duplicate line', run: duplicateLine },
  { id: 'total_mismatch', label: 'Total does not add up', run: totalMismatch },
  { id: 'unbilled_service', label: 'Active service not billed', run: unbilledService },
];

/** Applies the five checks to an invoice. */
export function runDeterministicChecks(invoice: Invoice, ctx: CheckContext): CheckHit[] {
  return DETERMINISTIC_CHECKS.flatMap((c) => c.run(invoice, ctx));
}

/** Stable finding id: repeating the review does not duplicate findings. */
export function findingIdFor(hit: CheckHit): string {
  return `fnd-${hit.check}-${hit.invoiceId}-${hit.key}`;
}

export function checkLabel(id: string): string {
  if (id === 'needs_judgement') return 'Needs judgement';
  return DETERMINISTIC_CHECKS.find((c) => c.id === id)?.label ?? id;
}
