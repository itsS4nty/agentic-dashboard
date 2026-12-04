/**
 * Fixed mapping between domain states and their presentation (docs/DESIGN.md § 3).
 * Views use it so that the same state looks the same across the whole console.
 */
import type {
  Actor,
  ApprovalStatus,
  CaseStatus,
  PolicyDecision,
  RiskClass,
} from '../../../platform/contracts.ts';
import { decisionLabel, RISK_LABEL } from '../components/format.ts';
import type { DeviceStatus } from '../views/project/types.ts';
import type { BadgeVariant, Status } from './types.ts';

export interface StatusPresentation {
  status: Status;
  label: string;
}

export interface BadgePresentation {
  variant: BadgeVariant;
  label: string;
}

export const CASE_STATUS: Record<CaseStatus, StatusPresentation> = {
  resolved: { status: 'success', label: 'Resolved' },
  open: { status: 'neutral', label: 'Open' },
  running: { status: 'pending', label: 'In progress' },
  waiting_approval: { status: 'warning', label: 'Awaiting approval' },
  escalated: { status: 'danger', label: 'Escalated' },
  failed: { status: 'danger', label: 'Failed' },
};

export const DEVICE_STATUS: Record<DeviceStatus, StatusPresentation> = {
  ok: { status: 'success', label: 'Operational' },
  restarting: { status: 'pending', label: 'Restarting' },
  paper_out: { status: 'warning', label: 'Out of paper' },
  locked: { status: 'danger', label: 'Locked' },
  offline: { status: 'danger', label: 'Offline' },
};

export const APPROVAL_STATUS: Record<ApprovalStatus, StatusPresentation> = {
  pending: { status: 'warning', label: 'Pending' },
  approved: { status: 'success', label: 'Approved' },
  executed: { status: 'success', label: 'Approved and executed' },
  rejected: { status: 'neutral', label: 'Rejected' },
  failed: { status: 'danger', label: 'Failed' },
};

export const ACTOR_BADGE: Record<Actor, BadgePresentation> = {
  rule: { variant: 'neutral', label: 'Rule' },
  agent: { variant: 'inverted', label: 'AI' },
  human: { variant: 'outline', label: 'Person' },
};

export function decisionBadge(decision: PolicyDecision): BadgePresentation {
  const variant: BadgeVariant =
    decision === 'deny' || decision === 'escalate' ? 'danger' : decision === 'approve' ? 'warning' : 'neutral';
  return { variant, label: decisionLabel(decision) };
}

/** Risks highlighted as an outline `Badge`; the rest are shown as `--fg-muted` text. */
const RISK_HIGHLIGHT: ReadonlySet<RiskClass> = new Set(['financial', 'physical', 'code']);

export function riskPresentation(risk: RiskClass): { label: string; badge: boolean } {
  return { label: RISK_LABEL[risk], badge: RISK_HIGHLIGHT.has(risk) };
}
