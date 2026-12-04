/**
 * Platform project: the agent creator. A person describes the agent in the console
 * (POST /api/agent-requests); the `creator` agent writes its files and opens a PR in this repo.
 */
import type { MockScript, PlatformApi, ProjectModule, Scenario } from '../../platform/contracts.ts';
import { draftManifest, draftPrompt, draftTools, plan } from './generate.ts';
import { validateSpec } from './spec.ts';
import type { AgentSpec, SpecError } from './spec.ts';
import { AGENT_ID, PROJECT_ID, getState, requestForCase, resetState, saveState } from './state.ts';
import { baseBranch, platformTools, repoDir, syncAgentPrs } from './tools.ts';
import { githubTarget } from './git.ts';

/** Ids a new agent cannot use: agents, projects and requests in progress. */
export function reservedIds(platform: PlatformApi): string[] {
  const state = getState(platform);
  return [
    ...platform.manifests.list().map((m) => m.id),
    ...platform.projects.list().map((p) => p.id),
    ...state.requests.filter((r) => r.status !== 'failed' && r.status !== 'closed').map((r) => r.agentId),
  ];
}

export function submitAgentRequest(
  platform: PlatformApi,
  input: unknown,
): { ok: true; requestId: string; caseId: string; message: string } | { ok: false; errors: SpecError[] } {
  const checked = validateSpec(input);
  if (!checked.ok) return checked;
  const spec = checked.spec;
  const reserved = reservedIds(platform);
  if (reserved.includes(spec.id!) || reserved.includes(spec.id!.replace(/-/g, '_'))) {
    return { ok: false, errors: [{ field: 'id', message: `An agent or project "${spec.id}" already exists. Change the name or the identifier.` }] };
  }
  const state = getState(platform);
  state.seq += 1;
  const requestId = `REQ-${String(state.seq).padStart(3, '0')}`;
  const record = platform.cases.create({
    project: PROJECT_ID,
    title: `Create agent: ${spec.name}`,
    source: 'code',
    scope: {},
    severity: 'low',
    agentId: AGENT_ID,
    data: { requestId, agentId: spec.id },
  });
  state.specs[requestId] = spec;
  state.requests.unshift({ id: requestId, caseId: record.id, name: spec.name, agentId: spec.id!, createdAt: new Date().toISOString(), status: 'queued' });
  saveState(platform, state);
  platform.runtime.enqueue({
    agentId: AGENT_ID,
    caseId: record.id,
    task:
      `New request ${requestId}: create the agent "${spec.name}" (${spec.id}). ` +
      'Read the request, write the three files, validate until it passes and open the PR. A person does the merge.',
  });
  return { ok: true, requestId, caseId: record.id, message: `Request ${requestId} sent to the agent creator.` };
}

/** Simulated mode script: the same steps as the AI, with deterministically generated files. */
const creatorMock: MockScript = (ctx) => {
  const request = requestForCase(ctx.platform, ctx.caseRecord.id);
  if (!request) return { text: 'I cannot find the request for this case.' };
  const spec = getState(ctx.platform).specs[request.id];
  const p = plan(spec);
  const last = ctx.lastResults[0];
  if (ctx.turn === 0) return { text: 'Reading the request.', toolCalls: [{ name: 'platform_get_request', input: {} }] };
  if (last?.name === 'platform_get_request') {
    return {
      text: 'Writing the manifest, prompt and tools.',
      toolCalls: [
        { name: 'platform_write_file', input: { path: p.files.manifest, content: draftManifest(spec, p) } },
        { name: 'platform_write_file', input: { path: p.files.prompt, content: draftPrompt(spec, p) } },
        { name: 'platform_write_file', input: { path: p.files.tools, content: draftTools(spec, p) } },
      ],
    };
  }
  if (last?.name === 'platform_write_file') return { text: 'Validating the branch.', toolCalls: [{ name: 'platform_validate', input: {} }] };
  if (last?.name === 'platform_validate') {
    if (!last.ok) return { text: `Validation fails, so I am not opening the PR.\n${last.content}` };
    return {
      text: 'Validation passed. Opening the PR.',
      toolCalls: [
        {
          name: 'platform_open_pr',
          input: {
            title: `New agent: ${spec.name}`,
            body: `${spec.purpose}\n\nTools: ${p.tools.map((t) => `${t.name} (${t.level})`).join(', ')}.`,
          },
        },
      ],
    };
  }
  const pr = getState(ctx.platform).prs.find((x) => x.requestId === request.id);
  return {
    text:
      `I have created the agent ${spec.name} (${p.agentId}) with ${p.tools.length} tools and opened PR ${pr?.id ?? ''}. ` +
      'Pending: a person has to review and merge it; the platform will activate the agent when it detects the merge.' +
      (p.envVars.length ? ` Before using it, fill in these in .env: ${p.envVars.join(', ')}.` : ''),
  };
};

export const EXAMPLE_SPEC: AgentSpec = {
  name: 'Bakehouse orders',
  purpose:
    'Every morning, reviews the orders the shops have sent to the central bakehouse, spots unusual quantities compared with the average ' +
    'of recent weeks and alerts the production manager before 6:00. If a shop\'s order is missing, chases it.',
  trigger: 'manual',
  connections: [
    {
      name: 'Bakehouse ERP',
      kind: 'http',
      description: 'REST API of the central bakehouse ERP.',
      operations: [
        { name: 'List daily orders', description: 'Orders from every shop for a given date.', access: 'read', method: 'GET', path: '/orders' },
        { name: 'Shop order history', description: 'A shop\'s orders from recent weeks.', access: 'read', method: 'GET', path: '/sites/{siteId}/orders' },
        { name: 'Adjust order quantity', description: 'Corrects the quantity of an order line.', access: 'write', method: 'PATCH', path: '/orders/{orderId}' },
      ],
    },
    {
      name: 'Production Slack',
      kind: 'webhook',
      description: 'The bakehouse #production channel.',
      operations: [{ name: 'Alert production', description: 'Posts a notice in the production channel.', access: 'write' }],
    },
  ],
  context: 'A 365 shop orders 120 loaves a day on average; on Saturdays, 40% more. A variation of more than 50% is unusual.',
  tier: 'fast',
  budgetUsd: 0.3,
  maxTurns: 8,
  owner: 'Production',
};

const createScenario: Scenario = {
  id: 'platform-create-agent',
  project: PROJECT_ID,
  title: 'Create an example agent',
  description: 'Sends the agent creator an example request (bakehouse orders) so that it writes the agent and opens the PR.',
  order: 100,
  run: async (platform) => {
    const spec = { ...EXAMPLE_SPEC };
    const taken = reservedIds(platform);
    let id = 'bakehouse-orders';
    for (let n = 2; taken.includes(id) || taken.includes(id.replace(/-/g, '_')); n++) id = `bakehouse-orders-${n}`;
    const result = submitAgentRequest(platform, { ...spec, id });
    if (!result.ok) return { message: `Could not create the request: ${result.errors.map((e) => e.message).join(' ')}` };
    return { message: result.message, caseIds: [result.caseId] };
  },
};

const POLL_MS = 10_000;
let poller: ReturnType<typeof setInterval> | undefined;
let polling = false;

let cachedMode: { mode: 'local' | 'github'; remote?: { repo: string; url: string }; base: string } | null = null;

async function refreshMode(platform: PlatformApi) {
  const target = await githubTarget(repoDir(platform)).catch(() => null);
  cachedMode = {
    mode: target ? 'github' : 'local',
    remote: target ? { repo: `${target.owner}/${target.repo}`, url: `https://github.com/${target.owner}/${target.repo}` } : undefined,
    base: await baseBranch(platform).catch(() => 'main'),
  };
}

export const platformProject: ProjectModule = {
  id: PROJECT_ID,
  name: 'Platform',
  description: 'The agent creator: from a description to a PR with the new agent in this repository.',
  tools: platformTools,
  rules: [],
  mocks: { [AGENT_ID]: creatorMock },
  scenarios: [createScenario],
  init: async (platform) => {
    getState(platform);
    await refreshMode(platform);
    // Polling the PRs on GitHub: when a person merges, the code is pulled and the agent activated.
    if (!platform.fast && cachedMode?.mode === 'github') {
      poller = setInterval(() => {
        if (polling) return;
        polling = true;
        syncAgentPrs(platform)
          .catch((err) => console.warn('[platform] PR polling:', err))
          .finally(() => (polling = false));
      }, POLL_MS);
      poller.unref?.();
    }
  },
  stop: () => {
    if (poller) clearInterval(poller);
    poller = undefined;
  },
  reset: async (platform) => {
    resetState(platform);
  },
  snapshot: (platform) => {
    const state = getState(platform);
    return {
      mode: cachedMode?.mode ?? 'local',
      remote: cachedMode?.remote,
      baseBranch: cachedMode?.base ?? 'main',
      requests: state.requests,
      prs: state.prs.map(({ requestId: _r, ...pr }) => pr),
    };
  },
};
