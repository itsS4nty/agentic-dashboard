/**
 * Support project: the shops' ticket inbox.
 * Rules for the repetitive work, a fast agent for whatever calls for judgement and a layered
 * defence against tickets that try to manipulate it.
 */
import type { PlatformApi, ProjectModule } from '../../platform/contracts.ts';
import { supportMock } from './mock.ts';
import { injectionSuspected } from './predicates.ts';
import { supportRules } from './rules.ts';
import { supportScenarios } from './scenarios.ts';
import { AGENT_ID, PROJECT_ID, emptyState, loadState, saveState, siteLabel } from './state.ts';
import { supportTools } from './tools.ts';

function snapshot(platform: PlatformApi) {
  const tickets = [...loadState(platform).tickets]
    .sort((a, b) => b.receivedAt.localeCompare(a.receivedAt))
    .map((t) => ({
      id: t.id,
      from: t.from,
      siteId: t.siteId,
      clientId: t.clientId,
      siteLabel: siteLabel(platform, t),
      subject: t.subject,
      body: t.body,
      receivedAt: t.receivedAt,
      category: t.category,
      priority: t.priority,
      status: t.status,
      draftReply: t.draftReply,
      sentReply: t.sentReply,
      injectionDetected: t.injectionDetected,
      injectionPatterns: t.injectionPatterns?.map((p) => p.label),
      escalationReason: t.escalationReason,
      caseId: t.caseId,
    }));
  return { tickets };
}

export const supportProject: ProjectModule = {
  id: PROJECT_ID,
  name: 'Support',
  description:
    "The shops' ticket inbox: rules for frequently asked questions, an agent for whatever calls for judgement " +
    'and a layered defence against tickets that try to manipulate it.',
  tools: supportTools,
  rules: supportRules,
  predicates: { injection_suspected: injectionSuspected },
  mocks: { [AGENT_ID]: supportMock },
  scenarios: supportScenarios,
  async init(platform) {
    loadState(platform);
  },
  async reset(platform) {
    saveState(platform, emptyState());
  },
  snapshot,
};
