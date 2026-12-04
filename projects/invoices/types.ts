/**
 * Types for the invoices project. They mirror the shape of data/contracts.json and invoices.json
 * and the state kept in the store under the `invoices` key.
 */

export type InvoiceStatus = 'draft' | 'issued';

export interface InvoiceLine {
  description: string;
  sku: string;
  qty: number;
  unitPrice: number;
  /** Percentage: 21 means 21%. */
  vatRate: number;
  /** Net amount of the line: qty × unitPrice. */
  total: number;
}

export interface InvoiceCorrection {
  at: string;
  caseId: string;
  by: string;
  description: string;
  previousTotal: number;
  newTotal: number;
}

export interface Invoice {
  id: string;
  number: string;
  clientId: string;
  siteId: string;
  date: string;
  dueDate: string;
  status: InvoiceStatus;
  /** Monthly fee for a shop (active services are checked against it). */
  recurring: boolean;
  concept: string;
  lines: InvoiceLine[];
  subtotal: number;
  vatTotal: number;
  total: number;
  /** Free text written by a person. Untrusted data. */
  notes?: string;
  corrections?: InvoiceCorrection[];
}

export interface CatalogCategory {
  id: string;
  name: string;
  vatRate: number;
}

export interface CatalogProduct {
  sku: string;
  name: string;
  category: string;
  unit: string;
}

export interface Catalog {
  categories: CatalogCategory[];
  products: CatalogProduct[];
}

export interface ContractRate {
  sku: string;
  unitPrice: number;
}

export interface ActiveService {
  sku: string;
  sites: string[];
}

export interface Contract {
  clientId: string;
  number: string;
  signedAt: string;
  validUntil: string;
  billing: string;
  paymentTerms: string;
  serviceScope: string;
  discountPolicy: string;
  rates: ContractRate[];
  activeServices: ActiveService[];
}

export interface ContractsFile {
  catalog: Catalog;
  contracts: Contract[];
}

export interface InvoicesFile {
  period: string;
  invoices: Invoice[];
}

export type FindingLayer = 'rule' | 'llm';
export type FindingStatus = 'open' | 'corrected' | 'dismissed';

export interface Finding {
  id: string;
  invoiceId: string;
  invoiceNumber: string;
  layer: FindingLayer;
  /** Id of the deterministic check, or `ai_review` for the AI ones. */
  check: string;
  title: string;
  detail: string;
  /** Euros including VAT, as an absolute value. */
  amountImpact: number;
  status: FindingStatus;
  caseId?: string;
  createdAt: string;
}

export interface BatchResult {
  batchId: string;
  receivedAt: string;
  caseId: string;
  invoiceIds: string[];
  ruleFindingIds: string[];
  judgmentCaseIds: string[];
}

export interface InvoicesState {
  invoices: Invoice[];
  findings: Finding[];
  checkedInvoiceIds: string[];
  lastBatch?: BatchResult;
}

export interface InvoiceBatchPayload {
  batchId: string;
  invoiceIds: string[];
}

export interface InvoicesSnapshot {
  invoices: {
    id: string;
    number: string;
    clientId: string;
    clientName: string;
    siteId: string;
    siteName: string;
    date: string;
    status: InvoiceStatus;
    total: number;
    findings: number;
  }[];
  findings: {
    id: string;
    invoiceId: string;
    invoiceNumber: string;
    layer: FindingLayer;
    check: string;
    title: string;
    detail: string;
    amountImpact: number;
    status: FindingStatus;
    caseId?: string;
  }[];
  stats: {
    invoicesChecked: number;
    ruleFindings: number;
    llmFindings: number;
    ruleCostUsd: 0;
    llmCostUsd: number;
    ruleImpactEur: number;
    llmImpactEur: number;
  };
}
