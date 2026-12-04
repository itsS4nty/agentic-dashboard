/**
 * Presentation of agent proposals: request and PR states, files and the approval waiting for
 * the merge. Same colour mapping as docs/DESIGN.md § 3.
 */
import type { Approval } from '../../../../platform/contracts.ts';
import { live } from '../../live.ts';
import type { StatusPresentation } from '../../ui/index.ts';
import type { AgentPr, AgentPrFile, AgentRequest, AgentRequestStatus } from '../project/types.ts';

export const PLATFORM_PROJECT = 'platform';

export const REQUEST_STATUS: Record<AgentRequestStatus, StatusPresentation> = {
  queued: { status: 'neutral', label: 'Queued' },
  working: { status: 'pending', label: 'Working' },
  pr_open: { status: 'warning', label: 'PR open' },
  merged: { status: 'success', label: 'Merged' },
  active: { status: 'success', label: 'Active' },
  closed: { status: 'neutral', label: 'Closed' },
  failed: { status: 'danger', label: 'Failed' },
};

export const FILE_STATUS: Record<AgentPrFile['status'], string> = {
  added: 'Added',
  modified: 'Modified',
};

/** A request with its PR, if there is one yet. */
export interface Proposal {
  request: AgentRequest;
  pr?: AgentPr;
}

/** Equivalent request status for a PR that matches no request. */
function statusFromPr(pr: AgentPr): AgentRequestStatus {
  if (pr.status === 'open') return 'pr_open';
  if (pr.status === 'closed') return 'closed';
  return pr.activation?.state === 'active' ? 'active' : 'merged';
}

/** Requests with their PR, newest first. A PR without a request is listed too. */
export function proposalsOf(requests: AgentRequest[], prs: AgentPr[]): Proposal[] {
  const used = new Set<string>();
  const out: Proposal[] = requests.map((request) => {
    const pr =
      (request.prId ? prs.find((p) => p.id === request.prId) : undefined) ??
      prs.find((p) => !used.has(p.id) && p.caseId === request.caseId);
    if (pr) used.add(pr.id);
    return { request, pr };
  });
  for (const pr of prs) {
    if (used.has(pr.id)) continue;
    out.push({
      pr,
      request: {
        id: pr.id,
        caseId: pr.caseId,
        name: pr.title,
        agentId: pr.agentId,
        createdAt: pr.createdAt,
        status: statusFromPr(pr),
        prId: pr.id,
      },
    });
  }
  return out.sort((a, b) => b.request.createdAt.localeCompare(a.request.createdAt));
}

/** Pending approval waiting for the merge of a proposal's PR. */
export function pendingMerge(proposal: Proposal): Approval | undefined {
  const { request, pr } = proposal;
  if (pr && pr.status !== 'open') return undefined;
  return Object.values(live.approvals)
    .filter(
      (a) =>
        a.status === 'pending' &&
        (a.project === PLATFORM_PROJECT || a.tool.startsWith(`${PLATFORM_PROJECT}_`)) &&
        ((pr && (a.input as { prId?: unknown } | null)?.prId === pr.id) || a.caseId === request.caseId),
    )
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
}
