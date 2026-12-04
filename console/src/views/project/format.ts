/**
 * Number and date formatting, and utilities shared by the project views.
 */
import type { Approval, Case, CaseStatus } from '../../../../platform/contracts.ts';
import { live } from '../../live.ts';

const eur = new Intl.NumberFormat('en-GB', { style: 'currency', currency: 'EUR' });
const eurSigned = new Intl.NumberFormat('en-GB', {
  style: 'currency',
  currency: 'EUR',
  signDisplay: 'exceptZero',
});

export const fmtEur = (n: number): string => eur.format(n);
export const fmtEurSigned = (n: number): string => eurSigned.format(n);

/** Dollars with just enough decimals so that a small AI cost does not read as 0. */
export function fmtUsd(n: number): string {
  const digits = n === 0 ? 2 : Math.abs(n) < 0.01 ? 4 : Math.abs(n) < 1 ? 3 : 2;
  return new Intl.NumberFormat('en-GB', {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  }).format(n);
}

function parse(iso: string | undefined): Date | undefined {
  if (!iso) return undefined;
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? undefined : d;
}

/** "09:41:07" */
export function fmtTime(iso?: string): string {
  const d = parse(iso);
  return d ? d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', second: '2-digit' }) : '—';
}

/** "15 Sept, 09:41" */
export function fmtDateTime(iso?: string): string {
  const d = parse(iso);
  return d
    ? d.toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
    : '—';
}

/** "03/09/2026". Dates without a time are read as is, with no time-zone shift. */
export function fmtDate(value?: string): string {
  if (!value) return '—';
  const plain = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (plain) return `${plain[3]}/${plain[2]}/${plain[1]}`;
  const d = parse(value);
  return d ? d.toLocaleDateString('en-GB') : value;
}

export function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

/** Opens a case in the Cases tab (App.vue listens for this event). */
export function openCase(caseId: string): void {
  window.dispatchEvent(new CustomEvent('open-case', { detail: caseId }));
}

const CLOSED: CaseStatus[] = ['resolved', 'failed'];

/** A project's cases that are not closed, newest first. */
export function openCasesOf(project: string): Case[] {
  return Object.values(live.cases)
    .filter((c) => c.project === project && !CLOSED.includes(c.status))
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

/** Pending approvals of a tool whose input matches the filter. */
export function pendingApprovalsFor(tool: string, match: (input: Record<string, unknown>) => boolean): Approval[] {
  return Object.values(live.approvals).filter(
    (a) =>
      a.status === 'pending' &&
      a.tool === tool &&
      typeof a.input === 'object' &&
      a.input !== null &&
      match(a.input as Record<string, unknown>),
  );
}

export const CASE_STATUS_LABEL: Record<CaseStatus, string> = {
  open: 'open',
  running: 'in progress',
  waiting_approval: 'awaiting approval',
  resolved: 'resolved',
  escalated: 'escalated',
  failed: 'failed',
};
