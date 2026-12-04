/**
 * "Code" project: an agent that investigates suspected bugs in payment-terminal on a real git
 * repository, fixes them on a branch and opens a PR. The agent does not merge: a person merges the
 * PR by hand on GitHub and polling does the close-out (new version on the payment terminals).
 */
import type { Case, PlatformApi, ProjectModule, Rule, Scenario } from '../../platform/contracts.ts';
import { linkFor, REMOTE_DIR, stopAllLinks } from './github.ts';
import { bugsMock } from './mock.ts';
import { displayPath, repoFor, type TerminalRepo } from './repo.ts';
import { AGENT_ID, COMPONENT, PROJECT_ID, getState, hasState, saveState } from './state.ts';
import { syncGitHub } from './sync.ts';
import { bugsTools } from './tools.ts';

/** Payload of `code.suspected_bug` (§ 5 of the brief). */
export interface SuspectedBugPayload {
  component: string;
  symptom: string;
  evidence: string[];
  affectedSites: string[];
  softwareVersion: string;
  sourceCaseId?: string;
}

const RULE_ID = 'bugs.suspected_bug';

const AGENT_TASK =
  'Operations suspects there is a bug in payment-terminal; the evidence is in the case data. ' +
  'Reproduce the problem with the tests, find the root cause and, if it is a bug in this code, propose the ' +
  'minimal fix on a fix/… branch, check that the tests pass and open a PR. Do not merge: a person reviews ' +
  'and merges the PR by hand on GitHub. If the evidence points outside the code, explain it and change nothing.';

function findOpenCodeCase(platform: PlatformApi, component: string): Case | undefined {
  return platform.cases.findOpen(
    (c) => c.project === PROJECT_ID && c.source === 'code' && c.data.component === component,
  );
}

const strings = (value: unknown): string[] => (Array.isArray(value) ? value.map(String) : []);
const union = (a: string[], b: string[]) => [...new Set([...a, ...b])];

const suspectedBugRule: Rule<SuspectedBugPayload> = {
  id: RULE_ID,
  project: PROJECT_ID,
  description:
    'On receiving a suspected bug in payment-terminal, opens a code case with the evidence (unless one is already ' +
    'open for the component) and queues the code agent.',
  on: 'code.suspected_bug',
  async handle(event, platform) {
    const payload = event.payload ?? ({} as Partial<SuspectedBugPayload>);
    const component = payload.component || COMPONENT;
    const evidence = strings(payload.evidence);
    const affectedSites = strings(payload.affectedSites);
    const detail = evidence.map((line) => `- ${line}`).join('\n') || undefined;

    const existing = findOpenCodeCase(platform, component);
    if (existing) {
      platform.cases.update(existing.id, {
        data: {
          ...existing.data,
          evidence: union(strings(existing.data.evidence), evidence),
          affectedSites: union(strings(existing.data.affectedSites), affectedSites),
        },
      });
      platform.cases.addTimeline(existing.id, {
        kind: 'rule',
        actor: 'rule',
        title: 'New suspicion of the same bug: evidence added to the open case',
        detail,
        data: { rule: RULE_ID },
      });
      return;
    }

    const version = payload.softwareVersion ? ` ${payload.softwareVersion}` : '';
    const created = platform.cases.create({
      project: PROJECT_ID,
      title: `Possible bug in ${component}${version}`,
      source: 'code',
      severity: 'high',
      scope: {},
      summary: payload.symptom,
      data: {
        component,
        symptom: payload.symptom,
        evidence,
        affectedSites,
        softwareVersion: payload.softwareVersion,
        sourceCaseId: payload.sourceCaseId,
      },
    });
    platform.cases.addTimeline(created.id, {
      kind: 'rule',
      actor: 'rule',
      title: 'Suspected bug received: code case opened and code agent queued',
      detail,
      data: { rule: RULE_ID, affectedSites },
    });
    platform.runtime.enqueue({ agentId: AGENT_ID, caseId: created.id, task: AGENT_TASK });
  },
};

const EXAMPLE_SUSPICION: SuspectedBugPayload = {
  component: COMPONENT,
  symptom: 'Payment terminals locked ("Terminal busy") right after a payment that times out',
  evidence: [
    'The 5 affected payment terminals run payment-terminal 2.14.2',
    'Each lock appears immediately after a payment that ends in a timeout with the card reader',
    'After the lock, any new payment answers "Terminal busy"',
    'Restarting the payment terminal fixes it, but it locks again on the next timeout',
    'Shops of two different customers affected in under 2 minutes: it is not a problem with one particular network',
  ],
  affectedSites: ['hr-centro', 'hr-ruzafa', 'hr-campanar', 'fb-gracia', 'fb-sants'],
  softwareVersion: '2.14.2',
};

const analyzeScenario: Scenario = {
  id: 'bugs-analyse',
  project: PROJECT_ID,
  title: 'Investigate the root cause of the locks',
  description:
    'Sends the code agent a suspected bug with evidence from the devices. It reproduces the failure with real tests, ' +
    'fixes it on a branch and opens a PR; a person reviews it and merges it by hand on GitHub.',
  order: 60,
  async run(platform) {
    const previous = findOpenCodeCase(platform, COMPONENT);
    await platform.rules.emit('code.suspected_bug', EXAMPLE_SUSPICION);
    if (previous) {
      return {
        message: `There was already an open code case for ${COMPONENT} (${previous.id}); the evidence has been added to it.`,
        caseIds: [previous.id],
      };
    }
    const created = findOpenCodeCase(platform, COMPONENT);
    if (!created) return { message: 'Suspected bug sent, but no code case was opened.' };
    return {
      message: `Suspected bug sent. The code agent is investigating ${COMPONENT} in case ${created.id}.`,
      caseIds: [created.id],
    };
  },
};

async function saveRepoState(platform: PlatformApi, repo: TerminalRepo, patch: Parameters<typeof saveState>[1] = {}) {
  saveState(platform, { ...patch, version: await repo.readVersion(), branches: await repo.branches() });
}

/**
 * Gets the local repository ready. With `keepExisting` it keeps earlier work if the state is still there
 * and is of the same mode (same GitHub repository, or local).
 *
 * The local repository never has a remote and this never touches GitHub: with GitHub configured it only
 * validates the token against the repository (read). "Reset demo" recreates the local repository from
 * the template and leaves whatever is on GitHub (open PRs included).
 */
async function prepareRepo(platform: PlatformApi, keepExisting: boolean): Promise<void> {
  const repo = repoFor(platform);
  const link = linkFor(platform);
  link.stopPolling();
  link.setTicker(() => syncGitHub(platform));

  await repo.exclusive(async () => {
    const settings = await link.connect();
    if (settings) link.activate();
    // What the state was bound to: the platform repository and the product folder.
    const binding = settings ? `${settings.repo}/${REMOTE_DIR}` : undefined;
    const previous = keepExisting && hasState(platform) && (await repo.isReady()) ? getState(platform) : undefined;

    // Same mode and same repository; or GitHub configured but unusable (work is not thrown away).
    const keep = previous && (previous.boundRepo === binding || (!settings && link.configured));
    if (keep) {
      await repo.removeRemote(); // leftovers from earlier versions of the demo: the repository is local only
      await repo.checkoutMain();
      await saveRepoState(platform, repo);
    } else {
      await repo.recreate();
      await saveRepoState(platform, repo, { prs: [], boundRepo: binding });
    }
    link.announceWarning();
  });

  if (link.mode === 'github') {
    console.log(`[bugs] GitHub connected: PRs are opened in ${link.settings?.repo} (${REMOTE_DIR}/) and merged by hand.`);
    link.schedule(1_000);
  }
}

export const bugsProject: ProjectModule = {
  id: PROJECT_ID,
  name: 'Code',
  description:
    'An agent investigates the bugs operations suspects in payment-terminal: it reproduces with real tests, fixes on a branch and opens a PR that a person merges by hand on GitHub.',
  tools: bugsTools,
  rules: [suspectedBugRule],
  mocks: { [AGENT_ID]: bugsMock },
  scenarios: [analyzeScenario],

  async init(platform) {
    await prepareRepo(platform, true);
  },

  async reset(platform) {
    await prepareRepo(platform, false);
  },

  snapshot(platform) {
    const state = getState(platform);
    const link = linkFor(platform);
    return {
      repoPath: displayPath(platform),
      version: state.version,
      branches: state.branches,
      prs: [...state.prs].sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
      mode: link.mode,
      ...(link.remote ? { remote: link.remote } : {}),
      ...(link.warning ? { warning: link.warning } : {}),
    };
  },

  stop() {
    stopAllLinks();
  },
};
