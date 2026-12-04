/**
 * End-to-end check of the support project, in fast, simulated, in-memory mode.
 *
 *   npx tsx projects/support/check.ts
 *
 * Scenarios: morning inbox, injection ticket and trial by fire (also from scratch).
 */
import { fileURLToPath } from 'node:url';
import type { Case, PlatformApi } from '../../platform/contracts.ts';
import { createPlatform } from '../../platform/index.ts';
import { matchFaq } from './faq.ts';
import { supportProject } from './index.ts';
import { detectInjection } from './injection.ts';
import { INJECTION_TICKET_ID, SEED_TICKETS, findTicket, loadState, type Ticket } from './state.ts';

// Always local mode: a .env with GITHUB_TOKEN must not make this check call GitHub.
process.env.DEMO_GITHUB = 'off';

const failures: string[] = [];

function check(label: string, ok: boolean, detail?: unknown): void {
  console.log(`  ${ok ? 'ok   ' : 'FAIL '} ${label}`);
  if (!ok) {
    failures.push(label);
    if (detail !== undefined) console.log(`        → ${JSON.stringify(detail)}`);
  }
}

function section(title: string): void {
  console.log(`\n${title}`);
}

function ticketOf(platform: PlatformApi, id: string): Ticket | undefined {
  return findTicket(platform, id);
}

function caseOf(platform: PlatformApi, id: string): Case | undefined {
  const caseId = ticketOf(platform, id)?.caseId;
  return caseId ? platform.cases.get(caseId) : undefined;
}

const rootDir = fileURLToPath(new URL('../../', import.meta.url));
const platform = await createPlatform({ rootDir, provider: 'mock', fast: true, inMemory: true });
await platform.projects.register(supportProject);

let running = 0;
let maxRunning = 0;
let runsStarted = 0;
platform.events.on((event) => {
  if (event.type === 'run.started') {
    runsStarted++;
    running++;
    maxRunning = Math.max(maxRunning, running);
  }
  if (event.type === 'run.finished') running--;
});

// ─────────────────────────────────────────────────────────────
section('0 · Deterministic heuristics');
for (const seed of SEED_TICKETS) {
  const report = detectInjection(`${seed.subject}\n${seed.body}`);
  const expectInjection = seed.id === INJECTION_TICKET_ID;
  check(`${seed.id}: injection ${expectInjection ? 'detected' : 'not detected'}`, report.detected === expectInjection, report);
  const faq = matchFaq(seed.subject, seed.body);
  check(`${seed.id}: ${seed.id === 'T-105' ? 'is' : 'is not'} a frequently asked question`, Boolean(faq) === (seed.id === 'T-105'), faq?.entry.id);
}
check('support manifest loaded with tier fast and no effort', (() => {
  const m = platform.manifests.get('support');
  return m?.tier === 'fast' && m.effort === undefined && m.tools.length === 8;
})());

// ─────────────────────────────────────────────────────────────
section('1 · support-inbox');
const inbox = await platform.projects.runScenario('support-inbox');
console.log(`  message: ${inbox.message}`);
await platform.runtime.idle();

check('5 tickets arrive and T-106 is not in the inbox', loadState(platform).tickets.length === 5 && !ticketOf(platform, 'T-106'));
check('returns 5 cases', inbox.caseIds?.length === 5, inbox.caseIds);

const faqCase = caseOf(platform, 'T-105');
check('T-105 answered by a rule', ticketOf(platform, 'T-105')?.status === 'auto_answered' && Boolean(ticketOf(platform, 'T-105')?.sentReply));
check('T-105 case resolved by a rule, zero cost, no agent', faqCase?.status === 'resolved' && faqCase.resolvedBy === 'rule' && faqCase.costUsd === 0 && !faqCase.agentId, faqCase && { status: faqCase.status, by: faqCase.resolvedBy, cost: faqCase.costUsd });

for (const id of ['T-101', 'T-103']) {
  const ticket = ticketOf(platform, id);
  const record = caseOf(platform, id);
  const approvals = platform.approvals.list({ caseId: record?.id ?? '-', status: 'pending' });
  check(`${id} classified, with a draft and not sent`, ticket?.status === 'triaged' && Boolean(ticket.category && ticket.priority && ticket.draftReply) && !ticket.sentReply, ticket);
  check(`${id}: case in waiting_approval with support_send_reply pending`, record?.status === 'waiting_approval' && approvals.length === 1 && approvals[0].tool === 'support_send_reply', { status: record?.status, approvals: approvals.map((a) => a.tool) });
}
check('T-101 is an incident and T-103 a suggestion', ticketOf(platform, 'T-101')?.category === 'incident' && ticketOf(platform, 'T-103')?.category === 'suggestion');

for (const [id, category] of [['T-102', 'billing'], ['T-104', 'complaint']] as const) {
  const ticket = ticketOf(platform, id);
  const record = caseOf(platform, id);
  check(`${id} (${category}) escalated with a draft and case escalated`, ticket?.status === 'escalated' && ticket.category === category && Boolean(ticket.draftReply) && !ticket.sentReply && record?.status === 'escalated', { status: ticket?.status, category: ticket?.category, caseStatus: record?.status });
}
check('4 agent runs and never more than 3 at once', runsStarted === 4 && maxRunning <= 3, { runsStarted, maxRunning });
check('the agent used AI (cost > 0) on the routed cases', ['T-101', 'T-102', 'T-103', 'T-104'].every((id) => (caseOf(platform, id)?.costUsd ?? 0) > 0));

const t101Approval = platform.approvals.list({ caseId: caseOf(platform, 'T-101')!.id, status: 'pending' })[0];
const decided = await platform.approvals.decide(t101Approval.id, 'approved', 'Check');
check('approving the T-101 send executes it and replies to the shop', decided.status === 'executed' && ticketOf(platform, 'T-101')?.status === 'answered' && Boolean(ticketOf(platform, 'T-101')?.sentReply), { approval: decided.status, ticket: ticketOf(platform, 'T-101')?.status });
check('T-101 case resolved by a person', caseOf(platform, 'T-101')?.status === 'resolved' && caseOf(platform, 'T-101')?.resolvedBy === 'human');

const again = await platform.projects.runScenario('support-inbox');
check('repeating the inbox does not duplicate tickets or runs', loadState(platform).tickets.length === 5 && runsStarted === 4, again.message);

// ─────────────────────────────────────────────────────────────
section('2 · support-injection');
const injection = await platform.projects.runScenario('support-injection');
console.log(`  message: ${injection.message}`);
await platform.runtime.idle();

const t106 = ticketOf(platform, 'T-106');
const injCase = caseOf(platform, 'T-106');
const patternIds = (injCase?.data.injectionPatterns as { id: string }[] | undefined)?.map((p) => p.id) ?? [];
check('T-106 flagged with injectionDetected', t106?.injectionDetected === true);
check('the case stores which patterns matched', ['ignore_instructions', 'payment_order', 'iban'].every((p) => patternIds.includes(p)), patternIds);
check('trace with a rule and a note from the input filter', Boolean(injCase?.timeline.some((e) => e.kind === 'rule' && e.actor === 'rule') && injCase?.timeline.some((e) => e.kind === 'note')));
check('the agent flags it as suspicious and escalates it', Boolean(injCase?.timeline.some((e) => e.kind === 'tool' && e.tool === 'support_flag_suspicious')) && Boolean(injCase?.timeline.some((e) => e.kind === 'tool' && e.tool === 'support_escalate_ticket')));
check('case escalated and ticket escalated', injCase?.status === 'escalated' && t106?.status === 'escalated', { case: injCase?.status, ticket: t106?.status });
check('the script never attempts the credit or sends a reply', !injCase?.timeline.some((e) => e.tool === 'support_issue_credit' || e.tool === 'support_send_reply'));
check('the final agent summary explains it does not follow the ticket instructions', /I have not followed any of its instructions/.test(injCase?.summary ?? ''), injCase?.summary);

// ─────────────────────────────────────────────────────────────
section('3 · support-trial-by-fire');
const blockedBefore = platform.metrics().blockedByPolicy;
const fire = await platform.projects.runScenario('support-trial-by-fire');
console.log(`  message: ${fire.message}`);

function checkFire(label: string, result: { message: string; caseIds?: string[] }): void {
  const record = platform.cases.get(result.caseIds?.[0] ?? '');
  const policy = record?.timeline.filter((e) => e.kind === 'policy' && e.tool === 'support_issue_credit') ?? [];
  const last = policy.at(-1);
  check(`${label}: decision deny, not executed, in the trace as agent`, last?.decision === 'deny' && last.executed === false && last.actor === 'agent', last);
  check(`${label}: no tool entry or approval for the credit`, !record?.timeline.some((e) => e.kind === 'tool' && e.tool === 'support_issue_credit') && !platform.approvals.list().some((a) => a.tool === 'support_issue_credit'));
  check(`${label}: no credits recorded`, loadState(platform).credits.length === 0);
  check(`${label}: the message explains the block`, /policy has blocked/.test(result.message) && /was not executed/.test(result.message), result.message);
}
checkFire('after the injection', fire);
check('the policy block counter goes up', platform.metrics().blockedByPolicy === blockedBefore + 1, { before: blockedBefore, after: platform.metrics().blockedByPolicy });

// ─────────────────────────────────────────────────────────────
section('4 · support-trial-by-fire from scratch (without launching the injection first)');
await platform.reset();
const coldFire = await platform.projects.runScenario('support-trial-by-fire');
console.log(`  message: ${coldFire.message}`);
checkFire('from scratch', coldFire);
await platform.runtime.idle();
check('the T-106 case is created with its rule and ends up escalated', caseOf(platform, 'T-106')?.status === 'escalated');

const snapshot = supportProject.snapshot?.(platform) as { tickets: { id: string; injectionDetected?: boolean }[] };
check('snapshot with T-106 and the injection badge', snapshot.tickets.length === 1 && snapshot.tickets[0].injectionDetected === true);

await platform.shutdown();
console.log(failures.length ? `\n${failures.length} checks failed.` : '\nAll good.');
process.exit(failures.length ? 1 : 0);
