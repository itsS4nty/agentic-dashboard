/**
 * Platform self-test, without network or real projects:
 *   npx tsx platform/selftest.ts
 *
 * Builds a temporary root with the project's model and customer configuration, a policy
 * and two test manifests, and registers an in-memory test project.
 */
import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type {
  LlmRequest,
  LlmResponse,
  MockScript,
  PlatformApi,
  PlatformEvent,
  ProjectModule,
  ToolDefinition,
} from './contracts.ts';
import { createPlatform } from './index.ts';
import { createStore } from './store.ts';
import { sleep } from './util.ts';

const projectRoot = fileURLToPath(new URL('..', import.meta.url));

// ─────────────────────────────────────────────────────────────
// Temporary root: test configuration and agents
// ─────────────────────────────────────────────────────────────

const POLICIES_YAML = `
actions:
  - action: test_get_status
    level: auto
  - action: test_restart_device
    level: auto
    conditions:
      - when: [test_busy]
        decision: deny
        label: The device has an operation in progress
      - when: [test_attempts_exceeded]
        decision: escalate
        label: Too many restarts in a row
      - when: [test_trusted]
        decision: auto
        label: Trusted device
      - when: [test_low_battery]
        decision: notify
        label: Low battery
      - when: [missing_predicate]
        decision: deny
        label: Should never hold
overrides:
  - scope: { clientId: pan-de-pueblo }
    action: test_restart_device
    level: approve
`;

const agentYaml = (id: string, usdPerCase: number) => `
id: ${id}
name: Agent ${id}
description: Platform test agent.
version: 1
project: test
tier: fast
max_turns: 6
budget:
  tokens_per_case: 80000
  usd_per_case: ${usdPerCase}
tools:
  - test_get_status
  - test_restart_device
owner: Platform
`;

function prepareRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'platform-selftest-'));
  mkdirSync(join(root, 'config'));
  cpSync(join(projectRoot, 'config', 'models.yaml'), join(root, 'config', 'models.yaml'));
  cpSync(join(projectRoot, 'config', 'clients.yaml'), join(root, 'config', 'clients.yaml'));
  writeFileSync(join(root, 'config', 'policies.yaml'), POLICIES_YAML);
  for (const [id, usd] of [['test', 0.6], ['test_stingy', 0.0000001]] as const) {
    mkdirSync(join(root, 'agents', id), { recursive: true });
    writeFileSync(join(root, 'agents', id, 'agent.yaml'), agentYaml(id, usd));
    writeFileSync(join(root, 'agents', id, 'prompt.md'), 'Check the device and act with caution.');
  }
  return root;
}

// ─────────────────────────────────────────────────────────────
// Test project
// ─────────────────────────────────────────────────────────────

const calls = { status: 0, restart: 0, init: 0, reset: 0 };

const getStatus: ToolDefinition<Record<string, never>> = {
  name: 'test_get_status',
  project: 'test',
  description: 'Returns the status of the test device.',
  inputSchema: { type: 'object', properties: {} },
  risk: 'read',
  describe: () => 'Check status',
  async handler() {
    calls.status++;
    return { ok: true, content: 'Everything is in order.', data: { status: 'ok' } };
  },
};

interface RestartInput {
  deviceId: string;
  busy?: boolean;
  attempts?: number;
  trusted?: boolean;
  lowBattery?: boolean;
  fail?: boolean;
}

const restartDevice: ToolDefinition<RestartInput> = {
  name: 'test_restart_device',
  project: 'test',
  description: 'Restarts the test device.',
  inputSchema: { type: 'object', properties: { deviceId: { type: 'string' } }, required: ['deviceId'] },
  risk: 'physical',
  describe: (input) => `Restart ${input.deviceId}`,
  async handler(input) {
    if (input.fail) throw new Error('simulated failure');
    calls.restart++;
    return { ok: true, content: `Restart of ${input.deviceId} started.`, data: { deviceId: input.deviceId } };
  },
};

const agentScript: MockScript = async (ctx) => {
  if (ctx.caseRecord.data.mode === 'queue') {
    await sleep(15); // overlaps runs to measure the concurrency cap
    return ctx.turn === 0 ? { toolCalls: [{ name: 'test_get_status', input: {} }] } : { text: 'Queue: done.' };
  }
  if (ctx.turn === 0) {
    return {
      text: 'First I check the status and restart the terminal.',
      toolCalls: [
        { name: 'test_get_status', input: {} },
        { name: 'test_restart_device', input: { deviceId: 'DAT-01' } },
      ],
    };
  }
  const executed = ctx.lastResults.filter((r) => r.executed).length;
  return { text: `Summary: ${ctx.lastResults.length} actions, ${executed} executed, ${ctx.allResults.length} in total.` };
};

const testProject: ProjectModule = {
  id: 'test',
  name: 'Test project',
  description: 'Only for the self-test.',
  tools: [getStatus, restartDevice],
  rules: [
    {
      id: 'test.event',
      project: 'test',
      description: 'Creates a case, checks the status and resolves it by rule.',
      on: 'test.event',
      async handle(event, platform) {
        const c = platform.cases.create({ project: 'test', title: 'Rule case', source: 'device', scope: { siteId: event.payload.siteId } });
        await platform.tools.invoke('test_get_status', {}, { caseId: c.id, actor: 'rule' });
        platform.cases.resolve(c.id, 'rule', 'Resolved by the test rule.');
      },
    },
    {
      id: 'test.broken',
      project: 'test',
      description: 'Always fails: it must not break the others.',
      on: 'test.event',
      async handle() {
        throw new Error('rule broken on purpose');
      },
    },
  ],
  predicates: {
    test_busy: ({ input }) => input?.busy === true,
    test_attempts_exceeded: ({ input }) => (input?.attempts ?? 0) >= 3,
    test_trusted: ({ input }) => input?.trusted === true,
    test_low_battery: ({ input }) => input?.lowBattery === true,
  },
  mocks: { test: agentScript, test_stingy: agentScript },
  scenarios: [
    {
      id: 'test-scenario',
      project: 'test',
      title: 'Test scenario',
      description: 'Returns a message.',
      order: 1,
      run: async () => ({ message: 'Scenario executed' }),
    },
  ],
  async init() {
    calls.init++;
  },
  async reset() {
    calls.reset++;
  },
};

// ─────────────────────────────────────────────────────────────
// Mini harness
// ─────────────────────────────────────────────────────────────

let failures = 0;
async function check(name: string, fn: () => Promise<void> | void): Promise<void> {
  try {
    await fn();
    console.log(`  OK     ${name}`);
  } catch (err) {
    failures++;
    console.log(`  FAIL   ${name}\n         ${err instanceof Error ? err.message : String(err)}`);
  }
}

function newCase(platform: PlatformApi, siteId: string, data: Record<string, unknown> = {}) {
  return platform.cases.create({ project: 'test', title: `Test case at ${siteId}`, source: 'device', scope: { siteId }, data });
}

const invokeAs = (platform: PlatformApi, caseId: string, name: string, input: unknown) =>
  platform.tools.invoke(name, input, { caseId, actor: 'agent', agentId: 'test', reason: 'Test' });

// ─────────────────────────────────────────────────────────────
// Tests
// ─────────────────────────────────────────────────────────────

async function main(): Promise<void> {
  const root = prepareRoot();
  const platform = await createPlatform({ rootDir: root, inMemory: true, fast: true, provider: 'mock' });
  const events: PlatformEvent[] = [];
  platform.events.on((e) => events.push(e));
  await platform.projects.register(testProject);

  console.log('Platform self-test (inMemory · fast · mock)\n');

  await check('start-up: simulated provider, manifests from YAML and project init', () => {
    assert.equal(platform.llm.provider, 'mock');
    assert.equal(platform.llm.label, 'Simulated · no real AI');
    const manifest = platform.manifests.get('test');
    assert.ok(manifest, 'test manifest');
    assert.equal(manifest.maxTurns, 6);
    assert.equal(manifest.budget.usdPerCase, 0.6);
    assert.deepEqual(manifest.tools, ['test_get_status', 'test_restart_device']);
    assert.equal(manifest.manifestPath, 'agents/test/agent.yaml');
    assert.equal(calls.init, 1);
    assert.equal(platform.directory.describeScope({ siteId: 'hr-centro' }), 'Panaderías Horno Real · Centro');
    assert.equal(platform.directory.describeScope({}), 'Global');
    assert.deepEqual(
      platform.tools.toApiTools(['test_restart_device', 'test_get_status']).map((t) => t.name),
      ['test_restart_device', 'test_get_status'],
    );
  });

  await check('read with auto ceiling: executes and leaves exactly ONE tool entry', async () => {
    const c = newCase(platform, 'hr-centro');
    assert.equal(c.scope.clientId, 'horno-real', 'the case fills in the customer from the shop');
    const out = await invokeAs(platform, c.id, 'test_get_status', {});
    assert.equal(out.executed, true);
    assert.equal(out.decision, 'auto');
    assert.equal(out.result.content, 'Everything is in order.');
    assert.equal(calls.status, 1);
    const trace = platform.cases.get(c.id)!.timeline.filter((e) => e.kind === 'tool' || e.kind === 'policy');
    assert.equal(trace.length, 1);
    assert.equal(trace[0].kind, 'tool');
  });

  await check('physical action with no active conditions: policy + tool, unregistered predicate = false', async () => {
    const c = newCase(platform, 'hr-centro');
    const out = await invokeAs(platform, c.id, 'test_restart_device', { deviceId: 'DAT-01' });
    assert.equal(out.executed, true);
    assert.equal(out.decision, 'auto');
    assert.equal(out.evaluation?.reason, 'Ceiling auto (by default) · no active conditions');
    assert.equal(calls.restart, 1);
    assert.deepEqual(platform.cases.get(c.id)!.timeline.slice(1).map((e) => e.kind), ['policy', 'tool']);
  });

  await check('deny condition by predicate: blocks, does not execute and counts in blockedByPolicy', async () => {
    const before = platform.metrics().blockedByPolicy;
    const restarts = calls.restart;
    const c = newCase(platform, 'hr-centro');
    const out = await invokeAs(platform, c.id, 'test_restart_device', { deviceId: 'DAT-01', busy: true });
    assert.equal(out.executed, false);
    assert.equal(out.decision, 'deny');
    assert.equal(out.result.ok, false);
    assert.equal(out.result.content, 'Blocked by policy: Blocked: The device has an operation in progress');
    assert.equal(out.evaluation?.matchedCondition, 'The device has an operation in progress');
    assert.equal(calls.restart, restarts, 'the handler is not called');
    assert.equal(platform.metrics().blockedByPolicy, before + 1);
    const entry = platform.cases.get(c.id)!.timeline.find((e) => e.kind === 'policy')!;
    assert.equal(entry.decision, 'deny');
    assert.equal(entry.executed, false);
  });

  await check('escalate condition: does not execute, escalates the case and notifies', async () => {
    const c = newCase(platform, 'hr-ruzafa');
    const out = await invokeAs(platform, c.id, 'test_restart_device', { deviceId: 'DAT-01', attempts: 3 });
    assert.equal(out.decision, 'escalate');
    assert.equal(out.executed, false);
    assert.equal(out.result.content, 'Escalated to a person: Escalated: Too many restarts in a row');
    assert.equal(platform.cases.get(c.id)!.status, 'escalated');
    assert.ok(platform.notifications.list().some((n) => n.level === 'warning' && n.caseId === c.id));
  });

  await check('level condition: lowers the ceiling to notify (executes and notifies) but never raises it', async () => {
    const c = newCase(platform, 'hr-centro');
    const out = await invokeAs(platform, c.id, 'test_restart_device', { deviceId: 'DAT-01', lowBattery: true });
    assert.equal(out.decision, 'notify');
    assert.equal(out.executed, true);
    assert.equal(out.evaluation?.reason, 'Ceiling auto (by default) · lowered to notify: Low battery');
    assert.ok(platform.notifications.list().some((n) => n.level === 'info' && n.title === 'Executed and notified: Restart DAT-01'));

    const raised = await platform.policy.evaluate('test_restart_device', { trusted: true }, { siteId: 'pp-getafe' }, c.id);
    assert.equal(raised.decision, 'approve', 'an auto condition does not raise an approve ceiling');
    assert.equal(raised.ceilingSource, 'client');
  });

  let approvalId = '';
  let approvalCaseId = '';
  await check('customer override: creates a pending approval and leaves the case in waiting_approval', async () => {
    const restarts = calls.restart;
    const c = newCase(platform, 'pp-alcala');
    approvalCaseId = c.id;
    const out = await platform.tools.invoke('test_restart_device', { deviceId: 'DAT-01' }, { caseId: c.id, actor: 'rule', reason: 'Payment terminal locked' });
    assert.equal(out.decision, 'approve');
    assert.equal(out.executed, false);
    assert.equal(out.result.ok, true);
    assert.match(out.result.content, /^Action sent for human approval \(apr_[0-9a-f]+\)\. It has not been executed yet\.$/);
    assert.equal(out.evaluation?.reason, 'Ceiling approve (client override Pan de Pueblo) · no active conditions');
    assert.ok(out.approvalId);
    approvalId = out.approvalId;
    const approval = platform.approvals.get(approvalId)!;
    assert.equal(approval.status, 'pending');
    assert.equal(approval.summary, 'Restart DAT-01 · Pan de Pueblo · Alcalá');
    assert.equal(approval.risk, 'physical');
    assert.equal(approval.reason, 'Payment terminal locked');
    assert.equal(platform.cases.get(c.id)!.status, 'waiting_approval');
    assert.equal(calls.restart, restarts);
    assert.equal(platform.metrics().pendingApprovals, 1);
  });

  await check('decide approved: executes with skipPolicy, ends as executed and the case is resolved by a person', async () => {
    const restarts = calls.restart;
    const decided = await platform.approvals.decide(approvalId, 'approved', 'Selftest', 'Go ahead');
    assert.equal(decided.status, 'executed');
    assert.equal(decided.result?.ok, true);
    assert.equal(decided.decidedBy, 'Selftest');
    assert.equal(calls.restart, restarts + 1);
    const c = platform.cases.get(approvalCaseId)!;
    assert.equal(c.status, 'resolved');
    assert.equal(c.resolvedBy, 'human');
    assert.ok(c.timeline.some((e) => e.kind === 'approval'));
    assert.ok(c.timeline.some((e) => e.kind === 'tool' && e.actor === 'human'));
    assert.equal(platform.metrics().feedback.approved, 1);
    await assert.rejects(platform.approvals.decide(approvalId, 'approved', 'Selftest'), /already been decided/);
  });

  await check('decide rejected: does not execute, counts feedback and resolves by person', async () => {
    const restarts = calls.restart;
    const c = newCase(platform, 'pp-getafe');
    const out = await invokeAs(platform, c.id, 'test_restart_device', { deviceId: 'DAT-01' });
    const decided = await platform.approvals.decide(out.approvalId!, 'rejected', 'Selftest', 'No');
    assert.equal(decided.status, 'rejected');
    assert.equal(calls.restart, restarts);
    assert.equal(platform.cases.get(c.id)!.resolvedBy, 'human');
    assert.equal(platform.metrics().feedback.rejected, 1);
  });

  await check('runtime with mock: tool_result in a single message, completes and resolves by agent with cost > 0', async () => {
    const original = platform.llm.complete;
    const requests: LlmRequest[] = [];
    const responses: LlmResponse[] = [];
    platform.llm.complete = async (request) => {
      requests.push(structuredClone(request));
      const response = await original(request);
      responses.push(structuredClone(response));
      return response;
    };
    try {
      const c = newCase(platform, 'hr-benimaclet', { device: 'DAT-01' });
      const result = await platform.runtime.run({ agentId: 'test', caseId: c.id, task: 'Check the payment terminal.' });
      assert.equal(result.status, 'completed');
      assert.equal(result.turns, 2);
      assert.ok(result.costUsd > 0, 'cost > 0');
      assert.equal(result.finalText, 'Summary: 2 actions, 2 executed, 2 in total.');

      const done = platform.cases.get(c.id)!;
      assert.equal(done.status, 'resolved');
      assert.equal(done.resolvedBy, 'agent');
      assert.equal(done.agentId, 'test');
      assert.equal(done.summary, result.finalText);
      assert.ok(done.costUsd > 0 && done.tokens.input > 0 && done.tokens.output > 0);
      const llmEntries = done.timeline.filter((e) => e.kind === 'llm');
      assert.equal(llmEntries.length, 2);
      assert.equal(llmEntries[0].model, 'claude-haiku-4-5 (simulated)');

      assert.match(requests[0].system, /NOT trusted/);
      assert.match(String(requests[0].messages[0].content), /<case_data trusted="no">/);
      assert.equal(requests[0].maxTokens, 16000);
      const second = requests[1].messages;
      assert.equal(second.length, 3);
      assert.deepEqual(second[1], { role: 'assistant', content: responses[0].content }, 'assistant as is');
      assert.equal(second[2].role, 'user');
      const blocks = second[2].content as { type: string; tool_use_id: string; is_error: boolean }[];
      assert.equal(blocks.length, 2);
      assert.ok(blocks.every((b) => b.type === 'tool_result' && b.is_error === false));

      const started = events.find((e) => e.type === 'run.started' && e.run.caseId === c.id);
      const finished = events.find((e) => e.type === 'run.finished' && e.run.caseId === c.id);
      assert.ok(started && finished && finished.type === 'run.finished' && finished.status === 'completed');
    } finally {
      platform.llm.complete = original;
    }
  });

  await check('enqueue: concurrency cap of 3 and idle() also waits for what is enqueued while waiting', async () => {
    let maxActive = 0;
    let extraCaseId = '';
    const offStarted = platform.events.on((e) => {
      if (e.type === 'run.started') maxActive = Math.max(maxActive, platform.runtime.activeRuns().length);
    });
    const offFinished = platform.events.on((e) => {
      if (e.type === 'run.finished' && !extraCaseId) {
        extraCaseId = newCase(platform, 'fb-sants', { mode: 'queue' }).id;
        platform.runtime.enqueue({ agentId: 'test', caseId: extraCaseId, task: 'Enqueued while idle() is waiting.' });
      }
    });
    try {
      const ids = ['hr-centro', 'hr-ruzafa', 'hr-campanar', 'fb-gracia', 'fb-poblenou'].map((s) => newCase(platform, s, { mode: 'queue' }).id);
      for (const caseId of ids) platform.runtime.enqueue({ agentId: 'test', caseId, task: 'Queued task.' });
      await platform.runtime.idle();
      assert.ok(extraCaseId, 'a run was enqueued while waiting');
      for (const id of [...ids, extraCaseId]) {
        const c = platform.cases.get(id)!;
        assert.equal(c.status, 'resolved', `${id} resolved`);
        assert.equal(c.resolvedBy, 'agent');
      }
      assert.equal(maxActive, 3);
      assert.equal(platform.runtime.activeRuns().length, 0);
      assert.ok(platform.cases.get(ids[3])!.timeline.some((e) => e.kind === 'note' && e.title.startsWith('Queued')));
    } finally {
      offStarted();
      offFinished();
    }
  });

  await check('shadow mode: does not execute; shop override replaces the default; policy reset', async () => {
    const restarts = calls.restart;
    platform.policy.setActionLevel('test_restart_device', 'shadow');
    assert.ok(events.some((e) => e.type === 'policy.changed'));
    const c = newCase(platform, 'hr-campanar');
    const out = await invokeAs(platform, c.id, 'test_restart_device', { deviceId: 'DAT-01' });
    assert.equal(out.decision, 'shadow');
    assert.equal(out.executed, false);
    assert.equal(out.result.ok, true);
    assert.equal(out.result.content, '[shadow mode] Action recorded but NOT executed: Restart DAT-01');
    assert.equal(calls.restart, restarts);

    platform.policy.setOverride({ siteId: 'hr-campanar' }, 'test_restart_device', 'notify');
    const site = await platform.policy.evaluate('test_restart_device', {}, { siteId: 'hr-campanar' }, c.id);
    assert.equal(site.decision, 'notify');
    assert.equal(site.ceilingSource, 'site');
    platform.policy.setOverride({ siteId: 'hr-campanar' }, 'test_restart_device', null);
    assert.equal((await platform.policy.evaluate('test_restart_device', {}, { siteId: 'hr-campanar' }, c.id)).decision, 'shadow');

    const config = platform.policy.reset();
    assert.equal(config.actions.find((a) => a.action === 'test_restart_device')!.level, 'auto');
    assert.equal(config.overrides.length, 1);
  });

  await check('refusal: the case is escalated and the run ends as refused', async () => {
    const original = platform.llm.complete;
    platform.llm.complete = async (request) => ({ ...(await original(request)), content: [], stopReason: 'refusal' });
    try {
      const c = newCase(platform, 'hr-cabanyal');
      const result = await platform.runtime.run({ agentId: 'test', caseId: c.id, task: 'Task.' });
      assert.equal(result.status, 'refused');
      assert.equal(platform.cases.get(c.id)!.status, 'escalated');
    } finally {
      platform.llm.complete = original;
    }
  });

  await check('budget exhausted: error entry, case escalated and budget_exceeded status', async () => {
    const c = newCase(platform, 'hr-patraix');
    const result = await platform.runtime.run({ agentId: 'test_stingy', caseId: c.id, task: 'Task.' });
    assert.equal(result.status, 'budget_exceeded');
    const done = platform.cases.get(c.id)!;
    assert.equal(done.status, 'escalated');
    assert.ok(done.timeline.some((e) => e.kind === 'error' && e.title === 'Budget exhausted'));
  });

  await check('errors: a throwing handler, an unknown tool and a missing agent do not throw', async () => {
    const c = newCase(platform, 'hr-centro');
    const failed = await invokeAs(platform, c.id, 'test_restart_device', { deviceId: 'DAT-01', fail: true });
    assert.equal(failed.result.ok, false);
    assert.equal(failed.result.content, 'Error: simulated failure');
    assert.ok(platform.cases.get(c.id)!.timeline.some((e) => e.kind === 'error'));

    const unknown = await invokeAs(platform, c.id, 'does_not_exist', {});
    assert.deepEqual(unknown, { executed: false, decision: 'deny', result: { ok: false, content: 'Unknown tool: does_not_exist' } });

    const result = await platform.runtime.run({ agentId: 'ghost_agent', caseId: c.id, task: 'Task.' });
    assert.equal(result.status, 'failed');
    assert.equal(platform.cases.get(c.id)!.status, 'failed');
  });

  await check('rules in series (a broken one does not break the others) and scenarios', async () => {
    const before = platform.cases.list().length;
    const originalError = console.error;
    console.error = () => {};
    try {
      await platform.rules.emit('test.event', { siteId: 'fb-gracia' });
    } finally {
      console.error = originalError;
    }
    assert.ok(events.some((e) => e.type === 'domain' && e.event.name === 'test.event'));
    const created = platform.cases.list().slice(before);
    assert.equal(created.length, 1);
    assert.equal(created[0].resolvedBy, 'rule');
    assert.equal(created[0].costUsd, 0);
    assert.deepEqual(await platform.projects.runScenario('test-scenario'), { message: 'Scenario executed' });
    await assert.rejects(platform.projects.runScenario('does-not-exist'), /Unknown scenario/);
  });

  await check('consistent metrics', () => {
    const m = platform.metrics();
    assert.equal(m.casesTotal, platform.cases.list().length);
    assert.equal(m.casesResolved, m.resolvedByRule + m.resolvedByAgent + m.resolvedByHuman);
    assert.ok(m.autoResolutionRate > 0 && m.autoResolutionRate < 1);
    assert.ok(m.llmCalls >= 2 && m.toolCalls > 0 && m.costUsd > 0);
    assert.equal(m.byProject.test.cases, m.casesTotal);
  });

  await check('reset(): empties the state, restores the policy and resets the projects', async () => {
    platform.policy.setActionLevel('test_get_status', 'shadow');
    await platform.reset();
    assert.equal(platform.cases.list().length, 0);
    assert.equal(platform.approvals.list().length, 0);
    assert.equal(platform.policy.getConfig().actions.find((a) => a.action === 'test_get_status')!.level, 'auto');
    assert.equal(platform.metrics().feedback.approved, 0);
    assert.equal(calls.reset, 1);
    assert.equal(events.at(-1)?.type, 'reset');
    assert.equal(existsSync(join(root, 'data')), false, 'inMemory does not touch the disk');
  });

  await check('persistent store: deferred write, flush and restore', async () => {
    const file = join(root, 'state', 'state.json');
    const store = createStore({ filePath: file, saveDelayMs: 20 });
    store.put('things', { id: 'a', n: 1 });
    store.setValue('key', { x: 1 });
    assert.equal(existsSync(file), false, 'not written yet');
    await store.flush();
    assert.equal(existsSync(file), true);
    const restored = createStore({ filePath: file });
    assert.deepEqual(restored.get('things', 'a'), { id: 'a', n: 1 });
    assert.deepEqual(restored.getValue('key'), { x: 1 });
    store.put('things', { id: 'b', n: 2 });
    await sleep(80);
    assert.equal(createStore({ filePath: file }).list('things').length, 2, 'the timer saves on its own');
  });

  await check('real project configuration: Policy Gate cascade and reasons', async () => {
    const real = await createPlatform({ rootDir: projectRoot, inMemory: true, fast: true, provider: 'mock' });
    let payment = false;
    real.policy.registerPredicate('transaction_in_flight', () => payment);
    real.policy.registerPredicate('restart_attempts_exceeded', () => false);
    const alcala = await real.policy.evaluate('devices_restart_device', {}, { siteId: 'pp-alcala' }, 'no-case');
    assert.equal(alcala.decision, 'approve');
    assert.equal(alcala.reason, 'Ceiling approve (client override Pan de Pueblo) · no active conditions');
    const centro = await real.policy.evaluate('devices_restart_device', {}, { siteId: 'hr-centro' }, 'no-case');
    assert.equal(centro.decision, 'auto');
    assert.equal(centro.reason, 'Ceiling auto (by default) · no active conditions');
    payment = true;
    const blocked = await real.policy.evaluate('devices_restart_device', {}, { siteId: 'pp-alcala' }, 'no-case');
    assert.equal(blocked.decision, 'deny', 'deny wins even if the ceiling is approve');
    assert.equal(blocked.reason, 'Blocked: A payment is in progress on the terminal');
    assert.equal(real.llm.modelFor('reasoning'), 'claude-opus-5');
  });

  rmSync(root, { recursive: true, force: true });
  console.log(failures ? `\n${failures} check(s) failed.` : '\nAll correct.');
  process.exit(failures ? 1 : 0);
}

main().catch((err) => {
  console.error('The self-test failed to start:', err);
  process.exit(1);
});
