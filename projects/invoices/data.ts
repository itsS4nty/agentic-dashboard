/**
 * Data for the invoices project: loading the JSON files, state in the store and money helpers.
 * The JSON files are the seed; the live state (corrected invoices, findings) lives in the store.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { PlatformApi } from '../../platform/contracts.ts';
import type {
  Catalog,
  CatalogProduct,
  Contract,
  ContractsFile,
  InvoicesState,
  Invoice,
  InvoiceLine,
  InvoicesFile,
} from './types.ts';

export const PROJECT_ID = 'invoices';
export const STATE_KEY = 'invoices';
export const AGENT_ID = 'billing';

function readJson<T>(file: string): T {
  const path = fileURLToPath(new URL(`./data/${file}`, import.meta.url));
  return JSON.parse(readFileSync(path, 'utf8')) as T;
}

let contractsCache: ContractsFile | undefined;

/** Contracts and catalogue: read-only reference data. `reload` reads the file again. */
export function contractsData(reload = false): ContractsFile {
  if (!contractsCache || reload) contractsCache = readJson<ContractsFile>('contracts.json');
  return contractsCache;
}

export function catalog(): Catalog {
  return contractsData().catalog;
}

export function contractFor(clientId: string): Contract | undefined {
  return contractsData().contracts.find((c) => c.clientId === clientId);
}

// ─────────────────────────────────────────────────────────────
// State in the store
// ─────────────────────────────────────────────────────────────

export function seedState(): InvoicesState {
  const { invoices } = readJson<InvoicesFile>('invoices.json');
  return { invoices, findings: [], checkedInvoiceIds: [] };
}

/** Current state; if there is none (first start-up or after `store.clear()`), seeds it from the JSON files. */
export function getState(platform: PlatformApi): InvoicesState {
  let state = platform.store.getValue<InvoicesState>(STATE_KEY);
  if (!state) {
    state = seedState();
    platform.store.setValue(STATE_KEY, state);
  }
  return state;
}

/** Saves after mutating and notifies the console. */
export function saveState(platform: PlatformApi, state: InvoicesState): void {
  platform.store.setValue(STATE_KEY, state);
  platform.projects.changed(PROJECT_ID);
}

/** Rebuilds the state from the JSON files (demo reset). */
export function resetState(platform: PlatformApi): InvoicesState {
  contractsData(true);
  const state = seedState();
  platform.store.setValue(STATE_KEY, state);
  return state;
}

export function findInvoice(platform: PlatformApi, invoiceId: string): Invoice | undefined {
  return getState(platform).invoices.find((i) => i.id === invoiceId);
}

// ─────────────────────────────────────────────────────────────
// Amounts
// ─────────────────────────────────────────────────────────────

export function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

const eurFormat = new Intl.NumberFormat('en-GB', { style: 'currency', currency: 'EUR' });

/** 96.8 → "€96.80" */
export function eur(n: number): string {
  return eurFormat.format(n);
}

export function lineBase(line: Pick<InvoiceLine, 'qty' | 'unitPrice'>): number {
  return round2(line.qty * line.unitPrice);
}

/** Totals calculated from quantity × price (not from the declared totals). */
export function computeTotals(lines: Pick<InvoiceLine, 'qty' | 'unitPrice' | 'vatRate'>[]): {
  subtotal: number;
  vatTotal: number;
  total: number;
} {
  const bases = lines.map((l) => ({ base: lineBase(l), vatRate: l.vatRate }));
  const subtotal = round2(bases.reduce((s, l) => s + l.base, 0));
  const vatTotal = round2(bases.reduce((s, l) => s + (l.base * l.vatRate) / 100, 0));
  return { subtotal, vatTotal, total: round2(subtotal + vatTotal) };
}

/** Amount of a line including VAT, as an absolute value. */
export function withVat(base: number, vatRate: number): number {
  return round2(Math.abs(base) * (1 + vatRate / 100));
}

// ─────────────────────────────────────────────────────────────
// Descriptions
// ─────────────────────────────────────────────────────────────

export function productFor(sku: string, cat: Catalog = catalog()): CatalogProduct | undefined {
  return cat.products.find((p) => p.sku === sku);
}

export function statusLabel(invoice: Pick<Invoice, 'status'>): string {
  return invoice.status === 'issued' ? 'issued' : 'draft';
}

/** "DRAFT-2609-03 · Pan de Pueblo · Alcalá" */
export function describeInvoice(platform: PlatformApi, invoice: Invoice): string {
  return `${invoice.number} · ${platform.directory.describeScope({ clientId: invoice.clientId, siteId: invoice.siteId })}`;
}
