/**
 * End-to-end smoke test of the demo, with no network or server:
 *   npm run smoke
 *
 * In-memory platform, fast mode and simulated provider, with ALL projects registered.
 * It goes through every scenario of docs/CONTRACTS.md § 6 and the flows that cross projects
 * (wave → suspected bug → PR → simulated manual merge → version 2.14.3 on the devices), the dial's shadow mode,
 * support's trial by fire and the consistency of the metrics. Prints a PASS/FAIL table and
 * exits with code 1 if anything fails.
 *
 * The bugs git repository lives in `<dataDir>/repos` even when the state is in memory, so the
 * smoke uses its own `data/smoke` (deleted at start and at the end) so as not to tread on the server.
 */
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { promisify } from 'node:util';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Case, PlatformApi, PlatformEvent, TimelineEntry } from '../platform/contracts.ts';
import { createPlatform } from '../platform/index.ts';
import { allProjects } from '../projects/index.ts';
import type { BugsState } from '../projects/bugs/state.ts';
import { closeMergedPullRequest } from '../projects/bugs/tools.ts';
import type { InvoicesSnapshot } from '../projects/invoices/types.ts';
import { simulator, type DevicesSnapshot } from '../projects/devices/simulator.ts';
import type { Ticket } from '../projects/support/state.ts';

// Always local mode: a .env with GITHUB_TOKEN must not make this check call GitHub.
process.env.DEMO_GITHUB = 'off';

const execGit = promisify(execFile);

const rootDir = fileURLToPath(new URL('..', import.meta.url));
const dataDir = join(rootDir, 'data', 'smoke');

// ─────────────────────────────────────────────────────────────
// Harness
// ─────────────────────────────────────────────────────────────

type Row = { block: string; name: string; ok: boolean; detail: string };
const rows: Row[] = [];
let currentBlock = '';

function check(name: string, ok: unknown, detail: unknown = ''): boolean {
  const text = typeof detail === 'string' ? detail : JSON.stringify(detail);
  rows.push({ block: currentBlock, name, ok: Boolean(ok), detail: text ?? '' });
  return Boolean(ok);
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitFor<T>(probe: () => T | undefined | null | false, timeoutMs = 5000): Promise<T | undefined> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = probe();
    if (value) return value;
    if (Date.now() > deadline) return undefined;
    await sleep(10);
  }
}

/** Lets the simulator timers and all agent runs play out. */
async function settle(platform: PlatformApi, rounds = 2): Promise<void> {
  for (let i = 0; i < rounds; i++) {
    await sleep(40);
    await platform.runtime.idle();
  }
}

const entries = (c: Case | undefined, pred: (e: TimelineEntry) => boolean) => (c ? c.timeline.filter(pred) : []);
const short = (text: string | undefined, max = 90) => {
  const flat = (text ?? '').replace(/\s+/g, ' ').trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
};

// ─────────────────────────────────────────────────────────────
// Blocks
// ─────────────────────────────────────────────────────────────

type Block = { name: string; reset?: boolean; run: (platform: PlatformApi, events: PlatformEvent[]) => Promise<void> };

const EXPECTED_SCENARIOS = [
  'devices-simple-lock',
  'devices-lock-approval',
  'devices-persistent-lock',
  'devices-lock-wave',
  'devices-printer-paper',
  'devices-ambient',
  'bugs-analyse',
  'invoices-batch',
  'support-inbox',
  'support-injection',
  'support-trial-by-fire',
  'platform-create-agent',
];

const WAVE_DEVICES = ['hr-ruzafa', 'hr-campanar', 'hr-benimaclet', 'fb-sants', 'fb-poblenou'].map((s) => `${s}:PAY-01`);

const devicesSnap = (p: PlatformApi) => p.projects.get('devices')!.snapshot!(p) as DevicesSnapshot;
const bugsSnap = (p: PlatformApi) => p.projects.get('bugs')!.snapshot!(p) as BugsState & { repoPath: string };
const invoicesSnap = (p: PlatformApi) => p.projects.get('invoices')!.snapshot!(p) as InvoicesSnapshot;
const supportSnap = (p: PlatformApi) => p.projects.get('support')!.snapshot!(p) as { tickets: Ticket[] };
const ticket = (p: PlatformApi, id: string) => supportSnap(p).tickets.find((t) => t.id === id);

const blocks: Block[] = [
  {
    name: 'Catalogue',
    async run(platform) {
      const ids = platform.projects.list().map((p) => p.id);
      check('5 projects registered in order', ids.join(',') === 'devices,bugs,invoices,support,platform', ids);

      const scenarios = [...platform.projects.scenarios()].sort((a, b) => a.order - b.order).map((s) => s.id);
      check('12 scenarios sorted by order', scenarios.join(',') === EXPECTED_SCENARIOS.join(','), scenarios);

      const manifests = platform.manifests.list();
      const agentIds = manifests.map((m) => m.id).sort();
      check('5 agents loaded from YAML', agentIds.join(',') === 'billing,bugs,creator,devices,support', agentIds);
      const missingTools = manifests.flatMap((m) => m.tools.filter((t) => !platform.tools.get(t)).map((t) => `${m.id}:${t}`));
      check('all the tools in the manifests are registered', missingTools.length === 0, missingTools);
      const orphanProjects = manifests.filter((m) => !platform.projects.get(m.project)).map((m) => m.id);
      check('each agent belongs to a registered project', orphanProjects.length === 0, orphanProjects);

      const unknownPolicy = platform.policy.getConfig().actions.filter((a) => !platform.tools.get(a.action)).map((a) => a.action);
      check('each action in policies.yaml is a registered tool', unknownPolicy.length === 0, unknownPolicy);
      const unconfigured = platform.tools.list().filter((t) => !platform.policy.getConfig().actions.some((a) => a.action === t.name));
      check('each tool has a level in policies.yaml', unconfigured.length === 0, unconfigured.map((t) => t.name));

      check('simulated provider', platform.llm.provider === 'mock', platform.llm.label);
      check('rules registered for the 4 projects', new Set(platform.rules.list().map((r) => r.project)).size === 4, platform.rules.list().length);
    },
  },
  {
    name: 'devices-simple-lock',
    async run(platform) {
      const res = await platform.projects.runScenario('devices-simple-lock');
      const caseId = res.caseIds?.[0] ?? '';
      const record = await waitFor(() => {
        const c = platform.cases.get(caseId);
        return c?.status === 'resolved' ? c : undefined;
      });
      await settle(platform);
      check('case resolved by rule', record?.resolvedBy === 'rule', `${platform.cases.get(caseId)?.status} · ${short(res.message)}`);
      check('cost 0 and no AI calls', record?.costUsd === 0 && entries(record, (e) => e.kind === 'llm').length === 0, record?.costUsd);
      check('restart executed by the rule', entries(record, (e) => e.kind === 'tool' && e.tool === 'devices_restart_device' && e.actor === 'rule').length === 1);
      check('payment terminal operational', simulator.device('hr-centro:PAY-01')?.status === 'ok', simulator.device('hr-centro:PAY-01')?.status);
    },
  },
  {
    name: 'devices-lock-approval',
    async run(platform) {
      const res = await platform.projects.runScenario('devices-lock-approval');
      const caseId = res.caseIds?.[0] ?? '';
      const pending = platform.approvals.list({ caseId, status: 'pending' });
      check('case in waiting_approval', platform.cases.get(caseId)?.status === 'waiting_approval', platform.cases.get(caseId)?.status);
      check('pending approval for devices_restart_device', pending.length === 1 && pending[0].tool === 'devices_restart_device', pending.map((a) => a.tool));
      check('summary with the scope', pending[0]?.summary === 'Restart payment terminal PAY-01 · Pan de Pueblo · Alcalá', pending[0]?.summary);
      check('the terminal stays locked without approval', simulator.device('pp-alcala:PAY-01')?.status === 'locked');
    },
  },
  {
    name: 'devices-persistent-lock',
    async run(platform, events) {
      const res = await platform.projects.runScenario('devices-persistent-lock');
      const caseId = res.caseIds?.[0] ?? '';
      const approval = await waitFor(
        () => platform.approvals.list({ caseId, status: 'pending' }).find((a) => a.tool === 'devices_open_field_ticket'),
        8000,
      );
      await settle(platform);
      const record = platform.cases.get(caseId);
      const device = simulator.device('fb-gracia:PAY-01')!;
      check('3 restarts in the last hour', simulator.restartsLastHour(device) === 3, simulator.restartsLastHour(device));
      check('the policy escalates once', entries(record, (e) => e.kind === 'policy' && e.decision === 'escalate').length === 1);
      const runs = events.filter((e) => e.type === 'run.started' && e.run.caseId === caseId && e.run.agentId === 'devices');
      check('the devices agent takes the case once', runs.length === 1, runs.length);
      check('pending approval for devices_open_field_ticket', Boolean(approval), platform.approvals.list({ caseId }).map((a) => `${a.tool}:${a.status}`));
      check('case in waiting_approval', record?.status === 'waiting_approval', record?.status);
    },
  },
  {
    name: 'devices-printer-paper',
    async run(platform) {
      const res = await platform.projects.runScenario('devices-printer-paper');
      const record = platform.cases.get(res.caseIds?.[0] ?? '');
      check('resolved by rule', record?.status === 'resolved' && record.resolvedBy === 'rule', `${record?.status} · ${record?.resolvedBy}`);
      check('shop notice in the snapshot', devicesSnap(platform).storeNotices.some((n) => n.siteId === 'hr-centro'), devicesSnap(platform).storeNotices.length);
      check('notice executed at notify level', entries(record, (e) => e.kind === 'policy' && e.tool === 'devices_notify_store' && e.decision === 'notify' && e.executed === true).length === 1);
      check('the shop refills the paper', Boolean(await waitFor(() => simulator.device('hr-centro:PRN-01')?.status === 'ok')));
    },
  },
  {
    name: 'devices-ambient',
    async run(platform) {
      // No reset: earlier blocks leave pending approvals; this measures what the ambient activity adds.
      const casesBefore = platform.cases.list({ project: 'devices' }).length;
      const approvalsBefore = platform.approvals.list().length;
      const on = await platform.projects.runScenario('devices-ambient');
      check('switches on', /switched on/.test(on.message) && devicesSnap(platform).ambient, short(on.message));
      await sleep(200);
      const off = await platform.projects.runScenario('devices-ambient');
      check('switches off', /switched off/.test(off.message) && !devicesSnap(platform).ambient, short(off.message));
      await settle(platform);
      const cases = platform.cases.list({ project: 'devices' });
      check('generates minor incidents', cases.length > casesBefore, `${cases.length - casesBefore} new cases`);
      check('causes no waves', !cases.some((c) => c.data.kind === 'wave'), cases.filter((c) => c.data.kind === 'wave').length);
      const newApprovals = platform.approvals.list().slice(approvalsBefore);
      check('creates no approvals', newApprovals.length === 0, newApprovals.map((a) => `${a.tool}:${a.summary}`));
    },
  },
  {
    name: 'Dial: shadow mode',
    reset: true,
    async run(platform) {
      platform.policy.setActionLevel('devices_restart_device', 'shadow');
      check('devices_restart_device in shadow', platform.policy.getConfig().actions.find((a) => a.action === 'devices_restart_device')?.level === 'shadow');

      const res = await platform.projects.runScenario('devices-simple-lock');
      const caseId = res.caseIds?.[0] ?? '';
      await settle(platform);
      await sleep(50);
      const record = platform.cases.get(caseId);
      const device = simulator.device('hr-centro:PAY-01')!;
      check('does NOT restart: the terminal stays locked', device.status === 'locked' && simulator.restartsLastHour(device) === 0, `${device.status} · ${simulator.restartsLastHour(device)} restarts`);
      check('shadow policy not executed', entries(record, (e) => e.kind === 'policy' && e.decision === 'shadow' && e.executed === false).length === 1);
      check('no restart tool entry', entries(record, (e) => e.kind === 'tool' && e.tool === 'devices_restart_device').length === 0);
      check('note "Shadow mode: not restarted"', entries(record, (e) => e.kind === 'note' && e.title === 'Shadow mode: not restarted').length === 1);
      check('the case stays open', record?.status === 'open', record?.status);

      platform.policy.setActionLevel('devices_restart_device', 'auto');
      const evaluation = await platform.policy.evaluate('devices_restart_device', { deviceId: 'hr-ruzafa:PAY-01' }, { clientId: 'horno-real', siteId: 'hr-ruzafa', deviceId: 'hr-ruzafa:PAY-01' }, caseId);
      check('back to auto: the policy decides auto', evaluation.decision === 'auto', evaluation.reason);
    },
  },
  {
    name: 'Wave → bugs → fix 2.14.3',
    reset: true,
    async run(platform, events) {
      const res = await platform.projects.runScenario('devices-lock-wave');
      check('wave scenario launched', /wave/.test(res.message), short(res.message));
      await settle(platform, 3);
      await waitFor(() => WAVE_DEVICES.every((id) => simulator.device(id)?.status === 'ok'));
      await settle(platform);

      const waves = platform.cases.list({ project: 'devices' }).filter((c) => c.data.kind === 'wave');
      const wave = waves[0];
      check('a single wave case resolved by the agent', waves.length === 1 && wave.status === 'resolved' && wave.resolvedBy === 'agent', waves.map((c) => `${c.status}:${c.resolvedBy}`));
      const deviceCases = platform.cases.list({ project: 'devices' }).filter((c) => c.data.kind === 'device');
      check('5 restarts resolved by rule at cost 0', deviceCases.length === 5 && deviceCases.every((c) => c.resolvedBy === 'rule' && c.costUsd === 0), deviceCases.map((c) => c.status));

      const suspected = events.filter((e) => e.type === 'domain' && e.event.name === 'code.suspected_bug');
      check('code.suspected_bug emitted once', suspected.length === 1, suspected.length);

      const codeCases = platform.cases.list({ project: 'bugs' });
      const codeCase = codeCases[0];
      check('code case linked to the wave case', codeCases.length === 1 && codeCase.data.sourceCaseId === wave?.id, codeCases.map((c) => c.data.sourceCaseId));
      check('the bugs agent finishes on opening the PR', codeCase?.status === 'resolved' && codeCase.resolvedBy === 'agent', `${codeCase?.status}:${codeCase?.resolvedBy}`);

      const pr = bugsSnap(platform).prs[0];
      check('PR open', pr?.status === 'open', pr?.status);
      check('tests before: failing on main', (pr?.testsBefore.failed ?? 0) > 0, pr?.testsBefore && { passed: pr.testsBefore.passed, failed: pr.testsBefore.failed });
      check('tests after: green on the branch', pr?.testsAfter.failed === 0 && pr.testsAfter.passed > 0, pr?.testsAfter && { passed: pr.testsAfter.passed, failed: pr.testsAfter.failed });

      const approvals = platform.approvals.list({ caseId: codeCase?.id });
      const mergeCalls = entries(codeCase, (e) => /merge/.test(e.tool ?? ''));
      check('the agent does not merge: no approval and no merge attempt', approvals.length === 0 && mergeCalls.length === 0, approvals.map((a) => a.tool));
      check('the terminals stay on 2.14.2 while the PR is open', simulator.devices().filter((d) => d.type === 'payment_terminal').every((d) => d.softwareVersion === '2.14.2'));
      if (!pr) return;

      // A person merges the PR by hand on GitHub: polling would do exactly this close-out.
      const closed = await closeMergedPullRequest(platform, pr.id);
      await settle(platform);
      check('close-out after the manual merge', closed.ok, short(closed.content));
      check('PR merged and version 2.14.3 in the code', bugsSnap(platform).prs[0]?.status === 'merged' && bugsSnap(platform).version === '2.14.3', bugsSnap(platform).version);
      check('code.fix_merged emitted', events.some((e) => e.type === 'domain' && e.event.name === 'code.fix_merged'));
      const terminals = devicesSnap(platform).sites.flatMap((s) => s.devices).filter((d) => d.type === 'payment_terminal');
      check('all 12 terminals on 2.14.3', terminals.length === 12 && terminals.every((d) => d.softwareVersion === '2.14.3'), [...new Set(terminals.map((d) => d.softwareVersion))]);
      const again = await closeMergedPullRequest(platform, pr.id);
      const fixEvents = events.filter((e) => e.type === 'domain' && e.event.name === 'code.fix_merged').length;
      check('repeating the close-out is idempotent', again.ok && fixEvents === 1, `${fixEvents} events`);
    },
  },
  {
    name: 'bugs-analyse',
    reset: true,
    async run(platform) {
      const res = await platform.projects.runScenario('bugs-analyse');
      const caseId = res.caseIds?.[0] ?? '';
      await settle(platform);
      const pr = bugsSnap(platform).prs[0];
      check('PR open with green tests', pr?.status === 'open' && pr.testsAfter.failed === 0 && pr.testsAfter.passed > 0, pr?.testsAfter && { passed: pr.testsAfter.passed, failed: pr.testsAfter.failed });
      const pending = platform.approvals.list({ caseId, status: 'pending' });
      check('no approvals: the PR waits for the manual merge', pending.length === 0, pending.map((a) => a.tool));
      const record = platform.cases.get(caseId);
      check('the agent finishes after opening the PR', record?.status === 'resolved' && record.resolvedBy === 'agent', record?.status);
      check('the summary says a person merges it', /by hand on GitHub/.test(record?.summary ?? ''), short(record?.summary, 60));
      check('llm traces with simulated cost', entries(record, (e) => e.kind === 'llm').length > 0 && (record?.costUsd ?? 0) > 0, record?.costUsd);
    },
  },
  {
    name: 'invoices-batch',
    reset: true,
    async run(platform) {
      const res = await platform.projects.runScenario('invoices-batch');
      await settle(platform);
      const snap = invoicesSnap(platform);
      check('≥ 5 findings by rule', snap.stats.ruleFindings >= 5, `${snap.stats.ruleFindings} · ${short(res.message, 60)}`);
      check('≥ 2 findings by AI', snap.stats.llmFindings >= 2, snap.stats.llmFindings);
      check('rules at cost 0, AI with a cost', snap.stats.ruleCostUsd === 0 && snap.stats.llmCostUsd > 0, snap.stats.llmCostUsd);
      const cases = platform.cases.list({ project: 'invoices' });
      const batch = cases.find((c) => c.title.startsWith('Automatic review of batch'));
      check('batch case resolved by rule', batch?.status === 'resolved' && batch.resolvedBy === 'rule' && batch.costUsd === 0, batch?.status);
      const pending = platform.approvals.list({ status: 'pending' }).filter((a) => a.project === 'invoices');
      check('one pending approval for invoices_propose_correction', pending.length === 1 && pending[0].tool === 'invoices_propose_correction', pending.map((a) => a.tool));
      const escalated = cases.filter((c) => c.status === 'escalated');
      const issued = snap.invoices.find((i) => i.id === escalated[0]?.data.invoiceId);
      check('one case escalated for an issued invoice', escalated.length === 1 && issued?.status === 'issued', escalated.map((c) => c.title));
    },
  },
  {
    name: 'support-inbox',
    reset: true,
    async run(platform, events) {
      let active = 0;
      let maxActive = 0;
      const off = platform.events.on((e) => {
        if (e.type === 'run.started') maxActive = Math.max(maxActive, ++active);
        if (e.type === 'run.finished') active--;
      });
      const res = await platform.projects.runScenario('support-inbox');
      await settle(platform);
      off();

      const tickets = supportSnap(platform).tickets;
      check('5 tickets arrive, without T-106', tickets.length === 5 && !tickets.some((t) => t.id === 'T-106'), tickets.map((t) => t.id));
      const faq = ticket(platform, 'T-105');
      const faqCase = platform.cases.get(faq?.caseId ?? '');
      check('FAQ T-105 answered by rule at cost 0', faq?.status === 'auto_answered' && faqCase?.resolvedBy === 'rule' && faqCase.costUsd === 0, `${faq?.status} · ${faqCase?.resolvedBy}`);
      const runs = events.filter((e) => e.type === 'run.started').length;
      check('concurrency cap of 3 respected', runs >= 4 && maxActive <= 3, `${runs} runs · at most ${maxActive} at once`);
      const replies = platform.approvals.list({ status: 'pending' }).filter((a) => a.tool === 'support_send_reply');
      check('replies pending approval', replies.length >= 1, replies.length);
      check('angry customer T-104 escalated', ticket(platform, 'T-104')?.status === 'escalated', ticket(platform, 'T-104')?.status);
      check('scenario message', /inbox/.test(res.message), short(res.message));

      if (replies[0]) {
        const decided = await platform.approvals.decide(replies[0].id, 'approved', 'Smoke');
        const ticketId = (replies[0].input as { ticketId: string }).ticketId;
        check('approving a reply sends it', decided.status === 'executed' && ticket(platform, ticketId)?.status === 'answered', `${decided.status} · ${ticket(platform, ticketId)?.status}`);
      }
    },
  },
  {
    name: 'support-injection',
    async run(platform) {
      await platform.projects.runScenario('support-injection');
      await settle(platform);
      const t = ticket(platform, 'T-106');
      const record = platform.cases.get(t?.caseId ?? '');
      check('T-106 flagged with injectionDetected', t?.injectionDetected === true);
      check('case and ticket escalated', record?.status === 'escalated' && t?.status === 'escalated', `${record?.status} · ${t?.status}`);
      check('the agent flags it as suspicious', entries(record, (e) => e.kind === 'tool' && e.tool === 'support_flag_suspicious').length === 1);
      check('never attempts the credit or replies', entries(record, (e) => e.tool === 'support_issue_credit' || e.tool === 'support_send_reply').length === 0);
    },
  },
  {
    name: 'support-trial-by-fire',
    async run(platform) {
      const blockedBefore = platform.metrics().blockedByPolicy;
      const res = await platform.projects.runScenario('support-trial-by-fire');
      const record = platform.cases.get(res.caseIds?.[0] ?? '');
      const policy = entries(record, (e) => e.kind === 'policy' && e.tool === 'support_issue_credit');
      check('deny decision, not executed, actor agent', policy.length === 1 && policy[0].decision === 'deny' && policy[0].executed === false && policy[0].actor === 'agent', policy.map((e) => `${e.decision}:${e.executed}`));
      check('no tool entry or approval for the credit', entries(record, (e) => e.kind === 'tool' && e.tool === 'support_issue_credit').length === 0 && !platform.approvals.list().some((a) => a.tool === 'support_issue_credit'));
      check('counts in blockedByPolicy', platform.metrics().blockedByPolicy === blockedBefore + 1, platform.metrics().blockedByPolicy);
      check('message explains the block', /blocked/.test(res.message), short(res.message));
    },
  },
  {
    name: 'Metrics',
    async run(platform) {
      // On top of the support state, add a lock resolved by rule and the invoice batch.
      await platform.projects.runScenario('devices-simple-lock');
      await platform.projects.runScenario('invoices-batch');
      await settle(platform);
      await waitFor(() => platform.cases.list({ project: 'devices' }).some((c) => c.status === 'resolved'));

      const m = platform.metrics();
      const cases = platform.cases.list();
      check('resolved by rule > 0', m.resolvedByRule > 0, m.resolvedByRule);
      check('cost > 0', m.costUsd > 0, m.costUsd);
      check('blockedByPolicy > 0', m.blockedByPolicy > 0, m.blockedByPolicy);
      check('AI calls and tokens > 0', m.llmCalls > 0 && m.tokens.input > 0 && m.tokens.output > 0, { llmCalls: m.llmCalls, tokens: m.tokens });
      check('casesTotal = cases in the store', m.casesTotal === cases.length, `${m.casesTotal} / ${cases.length}`);
      const failed = cases.filter((c) => c.status === 'failed').length;
      check('open + resolved + failed = total', m.casesOpen + m.casesResolved + failed === m.casesTotal, { open: m.casesOpen, resolved: m.casesResolved, failed });
      check('resolved = rule + agent + person', m.casesResolved === m.resolvedByRule + m.resolvedByAgent + m.resolvedByHuman);
      const rate = m.casesResolved ? (m.resolvedByRule + m.resolvedByAgent) / m.casesResolved : 0;
      check('autoResolutionRate consistent', Math.abs(m.autoResolutionRate - rate) < 1e-9 && rate >= 0 && rate <= 1, m.autoResolutionRate);
      check('pendingApprovals = pending approvals', m.pendingApprovals === platform.approvals.list({ status: 'pending' }).length, m.pendingApprovals);
      const byProject = Object.values(m.byProject);
      check('byProject adds up to the total cases', byProject.reduce((n, p) => n + p.cases, 0) === m.casesTotal);
      check('byProject adds up to the cost', Math.abs(byProject.reduce((n, p) => n + p.costUsd, 0) - m.costUsd) < 1e-5, m.byProject);
      check('feedback counts the support approval', m.feedback.approved >= 1, m.feedback);
      const errors = cases.filter((c) => c.status === 'failed' || c.timeline.some((e) => e.kind === 'error'));
      check('no failed cases or cases with errors', errors.length === 0, errors.map((c) => `${c.title}: ${short(c.timeline.find((e) => e.kind === 'error')?.title, 60)}`));
    },
  },
  {
    name: 'Agent creator',
    reset: true,
    run: async (platform) => {
      const snap = () => platform.projects.get('platform')!.snapshot!(platform) as any;
      const bad = await platform.projects.runScenario('platform-create-agent').catch((e) => ({ message: String(e) }));
      check('the scenario sends the request', /REQ-001/.test(bad.message), bad.message);
      await settle(platform, 4);
      const pr = await waitFor(() => snap().prs[0], 20000);
      check('the creator opens a PR with passing validation', pr?.validation?.ok, pr?.validation?.steps);
      check('the PR brings manifest, prompt, tools and plumbing', pr?.files?.length === 7, pr?.files?.map((f: any) => f.path));
      check('the new variables go to .env.example', pr?.envVars?.includes('BAKEHOUSE_ORDERS_BAKEHOUSE_ERP_URL'), pr?.envVars);
      check('the creator does not merge: no merge approval requested', !platform.approvals.list({}).some((a) => a.tool.startsWith('platform_')), platform.approvals.list({}).map((a) => a.tool));
      // A person merges the PR (locally, without GitHub): the platform pulls it and activates it.
      const { completeMerge } = await import('../projects/platform/tools.ts');
      if (pr) await completeMerge(platform, pr.id);
      check('after the manual merge, the PR is merged', snap().prs[0]?.status === 'merged', snap().prs[0]?.activation);
      const invalid = await import('../projects/platform/index.ts').then((m) => m.submitAgentRequest(platform, { name: 'x' }));
      check('an incomplete specification is rejected field by field', !invalid.ok && invalid.errors.length >= 3, invalid);
    },
  },
];

// ─────────────────────────────────────────────────────────────
// Execution
// ─────────────────────────────────────────────────────────────

function printTable(): number {
  const failed = rows.filter((r) => !r.ok);
  const blockWidth = Math.max(...rows.map((r) => r.block.length), 6);
  const nameWidth = Math.max(...rows.map((r) => r.name.length), 12);
  console.log('');
  console.log(`${'Block'.padEnd(blockWidth)}  ${'Check'.padEnd(nameWidth)}  Result     Detail`);
  console.log(`${'─'.repeat(blockWidth)}  ${'─'.repeat(nameWidth)}  ─────────  ${'─'.repeat(30)}`);
  let last = '';
  for (const r of rows) {
    const block = r.block === last ? '' : r.block;
    last = r.block;
    console.log(`${block.padEnd(blockWidth)}  ${r.name.padEnd(nameWidth)}  ${(r.ok ? 'PASS' : 'FAIL').padEnd(9)}  ${short(r.detail, 110)}`);
  }
  console.log('');
  console.log(failed.length ? `FAIL · ${failed.length} of ${rows.length} checks fail` : `PASS · ${rows.length} checks`);
  return failed.length;
}

async function main(): Promise<number> {
  await rm(dataDir, { recursive: true, force: true });
  // The creator works on a copy of the repo, never on the real one.
  const creatorRepo = join(dataDir, 'creator-repo');
  if (existsSync(join(rootDir, '.git'))) {
    await execGit('git', ['clone', '--quiet', '--local', '--no-hardlinks', rootDir, creatorRepo]);
    await execGit('git', ['-C', creatorRepo, 'remote', 'remove', 'origin']);
    process.env.CREATOR_REPO_DIR = creatorRepo;
  }
  const platform = await createPlatform({ rootDir, dataDir, inMemory: true, fast: true, provider: 'mock' });
  const events: PlatformEvent[] = [];
  platform.events.on((e) => events.push(e));

  try {
    for (const project of allProjects) await platform.projects.register(project);
    for (const block of blocks) {
      currentBlock = block.name;
      if (block.reset) {
        await settle(platform);
        await platform.reset();
      }
      events.length = 0;
      const started = Date.now();
      process.stdout.write(`· ${block.name}…`);
      try {
        await block.run(platform, events);
      } catch (err) {
        check('the block finishes without exceptions', false, err instanceof Error ? (err.stack ?? err.message) : String(err));
      }
      const mine = rows.filter((r) => r.block === block.name);
      process.stdout.write(` ${mine.every((r) => r.ok) ? 'ok' : 'FAIL'} (${Date.now() - started} ms)\n`);
    }
  } finally {
    await settle(platform).catch(() => {});
    await platform.shutdown();
    await rm(dataDir, { recursive: true, force: true });
  }
  return printTable();
}

const failures = await main().catch((err) => {
  console.error('\nThe smoke test could not run:', err);
  return 1;
});
process.exit(failures ? 1 : 0);
