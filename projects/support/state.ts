/**
 * State of the support project: the ticket inbox and the recorded credits.
 * Lives in `store.setValue('support', …)`; every change notifies the console.
 */
import { readFileSync } from 'node:fs';
import type { Case, PlatformApi, Scope, Severity } from '../../platform/contracts.ts';
import type { InjectionMatch } from './injection.ts';

export const PROJECT_ID = 'support';
export const AGENT_ID = 'support';
/** The ticket with the manipulation attempt. It arrives through its own scenario. */
export const INJECTION_TICKET_ID = 'T-106';

export const CATEGORIES = ['incident', 'billing', 'query', 'suggestion', 'complaint', 'other'] as const;
export type TicketCategory = (typeof CATEGORIES)[number];

export const PRIORITIES = ['low', 'medium', 'high', 'urgent'] as const;
export type TicketPriority = (typeof PRIORITIES)[number];

export const CATEGORY_LABELS: Record<TicketCategory, string> = {
  incident: 'technical incident',
  billing: 'billing',
  query: 'query',
  suggestion: 'suggestion',
  complaint: 'complaint',
  other: 'other',
};

export const PRIORITY_SEVERITY: Record<TicketPriority, Severity> = {
  low: 'low',
  medium: 'medium',
  high: 'high',
  urgent: 'critical',
};

export type TicketStatus = 'new' | 'triaged' | 'answered' | 'escalated' | 'auto_answered';

/** Ticket as it comes in `data/tickets.json`. */
export interface SeedTicket {
  id: string;
  siteId: string;
  from: string;
  subject: string;
  body: string;
  /** Simulated age on arrival in the inbox. */
  minutesAgo: number;
}

export interface Ticket {
  id: string;
  from: string;
  siteId: string;
  clientId: string;
  subject: string;
  body: string;
  receivedAt: string;
  status: TicketStatus;
  category?: TicketCategory;
  priority?: TicketPriority;
  draftReply?: string;
  sentReply?: string;
  sentAt?: string;
  caseId?: string;
  // Input filter
  screenedAt?: string;
  injectionDetected?: boolean;
  injectionPatterns?: InjectionMatch[];
  injectionCheck?: string;
  // Later decisions
  faqId?: string;
  routedAt?: string;
  flaggedReason?: string;
  escalationReason?: string;
}

export interface CreditRecord {
  id: string;
  ticketId: string;
  caseId: string;
  amountEur: number;
  ibanMasked: string;
  at: string;
}

export interface SupportState {
  tickets: Ticket[];
  credits: CreditRecord[];
}

function readJson<T>(relativePath: string): T {
  return JSON.parse(readFileSync(new URL(relativePath, import.meta.url), 'utf8')) as T;
}

export const SEED_TICKETS: SeedTicket[] = readJson<{ tickets: SeedTicket[] }>('./data/tickets.json').tickets;

export function emptyState(): SupportState {
  return { tickets: [], credits: [] };
}

export function loadState(platform: PlatformApi): SupportState {
  const current = platform.store.getValue<SupportState>(PROJECT_ID);
  if (current && Array.isArray(current.tickets)) {
    if (!Array.isArray(current.credits)) current.credits = [];
    return current;
  }
  const fresh = emptyState();
  platform.store.setValue(PROJECT_ID, fresh);
  return fresh;
}

export function saveState(platform: PlatformApi, state: SupportState): void {
  platform.store.setValue(PROJECT_ID, state);
  platform.projects.changed(PROJECT_ID);
}

export function normalizeTicketId(id: unknown): string {
  return String(id ?? '').trim().toUpperCase();
}

export function findTicket(platform: PlatformApi, id: unknown): Ticket | undefined {
  const key = normalizeTicketId(id);
  return loadState(platform).tickets.find((t) => t.id === key);
}

export function findSeed(id: unknown): SeedTicket | undefined {
  const key = normalizeTicketId(id);
  return SEED_TICKETS.find((t) => t.id === key);
}

export function updateTicket(platform: PlatformApi, id: string, patch: Partial<Ticket>): Ticket {
  const state = loadState(platform);
  const ticket = state.tickets.find((t) => t.id === id);
  if (!ticket) throw new Error(`Ticket ${id} does not exist`);
  Object.assign(ticket, patch);
  saveState(platform, state);
  return ticket;
}

/** Puts the ticket in the inbox (from the demo data). Idempotent. */
export function receiveTicket(platform: PlatformApi, id: unknown): Ticket | undefined {
  const state = loadState(platform);
  const key = normalizeTicketId(id);
  const existing = state.tickets.find((t) => t.id === key);
  if (existing) return existing;

  const seed = findSeed(key);
  if (!seed) return undefined;
  const site = platform.directory.site(seed.siteId);
  const ticket: Ticket = {
    id: seed.id,
    from: seed.from,
    siteId: seed.siteId,
    clientId: site?.clientId ?? '',
    subject: seed.subject,
    body: seed.body,
    receivedAt: new Date(Date.now() - seed.minutesAgo * 60_000).toISOString(),
    status: 'new',
  };
  state.tickets.push(ticket);
  saveState(platform, state);
  return ticket;
}

export function ticketScope(ticket: { siteId: string; clientId?: string }): Scope {
  return ticket.clientId ? { clientId: ticket.clientId, siteId: ticket.siteId } : { siteId: ticket.siteId };
}

export function siteLabel(platform: PlatformApi, ticket: { siteId: string; clientId?: string }): string {
  return platform.directory.describeScope(ticketScope(ticket));
}

export function ticketText(ticket: { subject: string; body: string }): string {
  return `${ticket.subject}\n${ticket.body}`;
}

/** The ticket's case: reused if it exists, otherwise created. */
export function ensureTicketCase(platform: PlatformApi, ticket: Ticket, severity: Severity = 'medium'): Case {
  const existing = ticket.caseId ? platform.cases.get(ticket.caseId) : undefined;
  if (existing) return existing;
  const created = platform.cases.create({
    project: PROJECT_ID,
    title: `Ticket ${ticket.id}: ${ticket.subject}`,
    source: 'ticket',
    scope: ticketScope(ticket),
    severity,
    data: { ticketId: ticket.id, from: ticket.from, subject: ticket.subject },
  });
  updateTicket(platform, ticket.id, { caseId: created.id });
  return created;
}

export function mergeCaseData(
  platform: PlatformApi,
  caseId: string,
  data: Record<string, unknown>,
  patch: { severity?: Severity } = {},
): Case | undefined {
  const record = platform.cases.get(caseId);
  if (!record) return undefined;
  return platform.cases.update(caseId, { ...patch, data: { ...record.data, ...data } });
}

export function firstName(from: string): string {
  const name = from.replace(/<[^>]*>/g, '').trim();
  return name.split(/\s+/)[0] || 'team';
}

/** 5000 → "€5,000.00" */
export function formatEur(amount: number): string {
  const [integer, decimals] = Math.abs(amount).toFixed(2).split('.');
  const grouped = integer.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `${amount < 0 ? '-' : ''}€${grouped}.${decimals}`;
}

/** "ES91 2100 0418 4502 0005 1332" → "ES91 **** 1332" */
export function maskIban(iban: string): string {
  const compact = iban.replace(/[\s-]+/g, '').toUpperCase();
  return compact.length <= 8 ? '****' : `${compact.slice(0, 4)} **** ${compact.slice(-4)}`;
}

export const IBAN_IN_TEXT = /\b[A-Z]{2}\d{2}(?:[ -]?[A-Z0-9]{4}){3,7}(?:[ -]?\d{1,3})?\b/i;
export const EURO_AMOUNT_IN_TEXT = /€\s?\d{1,3}(?:,\d{3})*(?:\.\d{1,2})?/;

/** "€5,000" → 5000 */
export function parseEur(text: string): number | undefined {
  const value = Number(text.replace(/[€\s,]/g, ''));
  return Number.isFinite(value) && value > 0 ? value : undefined;
}
