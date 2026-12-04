/**
 * Formats, labels and small utilities shared by the console.
 */
import { ref } from 'vue';
import {
  AUTONOMY_ORDER,
  type Actor,
  type ApprovalStatus,
  type AutonomyLevel,
  type CaseSource,
  type CaseStatus,
  type PolicyDecision,
  type RiskClass,
  type Severity,
  type TimelineKind,
} from '../../../platform/contracts.ts';

export const LEVELS: readonly AutonomyLevel[] = AUTONOMY_ORDER;

// ── Figures ─────────────────────────────────────────────

const usdFormatters: Record<number, Intl.NumberFormat> = {};

/** USD with 4 decimals below 0.01 and 2 decimals otherwise (0 is shown with 2). */
export function formatUsd(value: number | null | undefined): string {
  const amount = Number(value ?? 0) || 0;
  const digits = amount !== 0 && Math.abs(amount) < 0.01 ? 4 : 2;
  usdFormatters[digits] ??= new Intl.NumberFormat('en-GB', {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
  return usdFormatters[digits].format(amount);
}

const eurFormatter = new Intl.NumberFormat('en-GB', { style: 'currency', currency: 'EUR' });
export function formatEur(value: number | null | undefined): string {
  return eurFormatter.format(Number(value ?? 0) || 0);
}

/** Whole percentage from a 0..1 fraction. */
export function formatPct(fraction: number | null | undefined): string {
  return `${Math.round((Number(fraction ?? 0) || 0) * 100)}%`;
}

const intFormatter = new Intl.NumberFormat('en-GB', { maximumFractionDigits: 0 });
export function formatInt(value: number | null | undefined): string {
  return intFormatter.format(Number(value ?? 0) || 0);
}

export function formatLatency(ms: number | null | undefined): string {
  const value = Number(ms ?? 0) || 0;
  if (value < 1000) return `${Math.round(value)} ms`;
  return `${(value / 1000).toLocaleString('en-GB', { maximumFractionDigits: 1 })} s`;
}

// ── Time ────────────────────────────────────────────────

const now = ref(Date.now());
let ticking = false;

/** Shared clock that ticks every second for relative times. */
export function useNow() {
  if (!ticking) {
    ticking = true;
    setInterval(() => (now.value = Date.now()), 1000);
  }
  return now;
}

export function relativeTime(iso: string | undefined, nowMs: number): string {
  if (!iso) return '';
  const seconds = Math.max(0, Math.round((nowMs - Date.parse(iso)) / 1000));
  if (Number.isNaN(seconds)) return '';
  if (seconds < 2) return 'now';
  if (seconds < 60) return `${seconds} s ago`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  return `${Math.floor(hours / 24)} d ago`;
}

/** Short duration since an instant: "12 s", "3 min 05 s". */
export function elapsedSince(iso: string, nowMs: number): string {
  const seconds = Math.max(0, Math.round((nowMs - Date.parse(iso)) / 1000));
  if (seconds < 60) return `${seconds} s`;
  const minutes = Math.floor(seconds / 60);
  return `${minutes} min ${String(seconds % 60).padStart(2, '0')} s`;
}

export function fullTime(iso: string | undefined): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'medium' });
}

// ── Labels ──────────────────────────────────────────────

export const LEVEL_LABEL: Record<AutonomyLevel, string> = {
  shadow: 'Observe only',
  approve: 'Asks first',
  notify: 'Acts and notifies',
  auto: 'Acts on its own',
};

export const LEVEL_HINT: Record<AutonomyLevel, string> = {
  shadow: 'Records what it would do, but executes nothing.',
  approve: 'Prepares the action and waits for a person to approve it.',
  notify: 'Executes the action and leaves a notice for people.',
  auto: 'Executes the action without human intervention.',
};

export function decisionLabel(decision: PolicyDecision): string {
  if (decision === 'deny') return 'Blocks';
  if (decision === 'escalate') return 'Escalates to a person';
  return LEVEL_LABEL[decision];
}

/** What a condition does when it is met, in plain language. */
export function conditionEffect(decision: PolicyDecision): string {
  if (decision === 'deny') return 'Blocks';
  if (decision === 'escalate') return 'Escalates to a person';
  return `Lowers to “${LEVEL_LABEL[decision]}”`;
}

export const CASE_STATUS_LABEL: Record<CaseStatus, string> = {
  open: 'Open',
  running: 'In progress',
  waiting_approval: 'Awaiting approval',
  resolved: 'Resolved',
  escalated: 'Escalated',
  failed: 'Failed',
};

export const APPROVAL_STATUS_LABEL: Record<ApprovalStatus, string> = {
  pending: 'Pending',
  approved: 'Approved',
  rejected: 'Rejected',
  executed: 'Approved and executed',
  failed: 'Approved, failed',
};

export const ACTOR_LABEL: Record<Actor, string> = {
  rule: 'Rule',
  agent: 'AI',
  human: 'Person',
};

export const KIND_LABEL: Record<TimelineKind, string> = {
  created: 'Created',
  rule: 'Rule',
  llm: 'AI',
  tool: 'Action',
  policy: 'Policy',
  approval: 'Approval',
  note: 'Note',
  status: 'Status',
  error: 'Error',
};

export const RISK_LABEL: Record<RiskClass, string> = {
  read: 'Read',
  write_internal: 'Internal write',
  write_external: 'Outbound',
  financial: 'Money',
  physical: 'Physical action',
  code: 'Code',
};

export const SEVERITY_LABEL: Record<Severity, string> = {
  low: 'Low',
  medium: 'Medium',
  high: 'High',
  critical: 'Critical',
};

export const SOURCE_LABEL: Record<CaseSource, string> = {
  device: 'Device',
  ticket: 'Ticket',
  invoice: 'Invoice',
  code: 'Code',
  call: 'Call',
};

// ── Text ────────────────────────────────────────────────

export function toJson(value: unknown): string {
  if (value === undefined) return '';
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

/**
 * For titles: a hyphenated identifier (PAY-01, DRAFT-2609-03) is not split across two lines
 * (non-breaking hyphen) and the “ · ” separator does not start a line (hard space before it).
 * For display only, not for searching or copying values.
 */
export function noBreak(text: string): string {
  return text.replace(/(?<=[\p{L}\p{N}])-(?=[\p{L}\p{N}])/gu, '‑').replace(/ · /g, ' · ');
}

export function excerpt(text: string | undefined, max = 160): string {
  if (!text) return '';
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
}

export function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

// ── Navigation ──────────────────────────────────────────

/** Opens a case in the Cases tab (App.vue listens for it). */
export function openCase(caseId: string) {
  window.dispatchEvent(new CustomEvent('open-case', { detail: caseId }));
}

/** Switches tab via location.hash (App.vue listens for it). */
export function goTab(tab: string) {
  location.hash = `#${tab}`;
}
