/**
 * End-to-end check of the devices project, with no network or disk:
 *   npx tsx projects/devices/check.ts
 *
 * In-memory platform, fast mode and simulated provider; only devices is registered.
 */
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import type { DomainEvent, PlatformApi, PlatformEvent } from '../../platform/contracts.ts';
import { createPlatform } from '../../platform/index.ts';
import { devicesProject } from './index.ts';
import { simulator, type DevicesSnapshot } from './simulator.ts';
import type { SuspectedBugPayload } from './tools.ts';

// Always in local mode: a .env with GITHUB_TOKEN must not make this check call GitHub.
process.env.DEMO_GITHUB = 'off';

const rootDir = fileURLToPath(new URL('../..', import.meta.url));

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitFor<T>(label: string, probe: () => T | undefined | false | null, timeoutMs = 4000): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = probe();
    if (value) return value;
    if (Date.now() > deadline) throw new Error(`Timed out waiting for: ${label}`);
    await sleep(10);
  }
}

/** Lets simulator timers and agent runs finish. */
async function settle(platform: PlatformApi): Promise<void> {
  await sleep(40);
  await platform.runtime.idle();
}

function domainEvents(events: PlatformEvent[], name: string): DomainEvent[] {
  return events.flatMap((e) => (e.type === 'domain' && e.event.name === name ? [e.event] : []));
}

type Check = { name: string; run: (platform: PlatformApi, events: PlatformEvent[]) => Promise<void> };

const checks: Check[] = [
  {
    name: 'Initial snapshot: 12 shops × 3 devices, payment terminals on 2.14.2',
    async run(platform) {
      const snap = devicesProject.snapshot!(platform) as DevicesSnapshot;
      assert.equal(snap.sites.length, 12);
      assert.ok(snap.sites.every((s) => s.devices.length === 3));
      const terminals = snap.sites.flatMap((s) => s.devices).filter((d) => d.type === 'payment_terminal');
      assert.ok(terminals.every((d) => d.softwareVersion === '2.14.2' && d.status === 'ok' && d.restartsLastHour === 0));
      assert.equal(snap.clients.length, 3);
      assert.ok(platform.manifests.get('devices'), 'the manifest of the devices agent is missing');
      assert.deepEqual(platform.tools.toApiTools(platform.manifests.get('devices')!.tools).length, 7);
    },
  },
  {
    name: 'devices-simple-lock → resolved by rule, zero cost',
    async run(platform) {
      const res = await platform.projects.runScenario('devices-simple-lock');
      assert.equal(res.caseIds?.length, 1, res.message);
      const caseId = res.caseIds![0];
      const record = await waitFor('case resolved', () => {
        const c = platform.cases.get(caseId);
        return c?.status === 'resolved' ? c : undefined;
      });
      await settle(platform);
      assert.equal(record.resolvedBy, 'rule');
      assert.equal(record.costUsd, 0);
      assert.equal(record.timeline.filter((e) => e.kind === 'llm').length, 0);
      assert.ok(record.timeline.some((e) => e.kind === 'tool' && e.tool === 'devices_restart_device' && e.actor === 'rule'));
      assert.equal(simulator.device('hr-centro:PAY-01')?.status, 'ok');
      assert.equal(platform.approvals.list({ status: 'pending' }).length, 0);
    },
  },
  {
    name: 'devices-lock-approval → approval pending; restarts once approved',
    async run(platform) {
      const res = await platform.projects.runScenario('devices-lock-approval');
      const caseId = res.caseIds![0];
      assert.equal(platform.cases.get(caseId)?.status, 'waiting_approval', res.message);
      const pending = platform.approvals.list({ caseId, status: 'pending' });
      assert.equal(pending.length, 1);
      assert.equal(pending[0].tool, 'devices_restart_device');
      assert.equal(pending[0].summary, 'Restart payment terminal PAY-01 · Pan de Pueblo · Alcalá');
      assert.equal(simulator.device('pp-alcala:PAY-01')?.status, 'locked');

      const decided = await platform.approvals.decide(pending[0].id, 'approved', 'check');
      assert.equal(decided.status, 'executed');
      await waitFor('payment terminal operational after approval', () => simulator.device('pp-alcala:PAY-01')?.status === 'ok');
      await settle(platform);
      const record = platform.cases.get(caseId)!;
      assert.equal(record.status, 'resolved');
      assert.equal(record.resolvedBy, 'human');
    },
  },
  {
    name: 'devices-persistent-lock → 3 restarts, escalated to the agent once, visit pending approval',
    async run(platform, events) {
      const res = await platform.projects.runScenario('devices-persistent-lock');
      const caseId = res.caseIds![0];
      const approval = await waitFor('technician visit approval', () =>
        platform.approvals.list({ caseId, status: 'pending' }).find((a) => a.tool === 'devices_open_field_ticket'),
      );
      await settle(platform);
      await sleep(50);
      await platform.runtime.idle();

      const device = simulator.device('fb-gracia:PAY-01')!;
      const record = platform.cases.get(caseId)!;
      assert.equal(simulator.restartsLastHour(device), 3);
      assert.equal(device.status, 'locked');
      assert.equal(record.agentId, 'devices');
      assert.equal(record.status, 'waiting_approval');
      assert.equal(record.timeline.filter((e) => e.kind === 'tool' && e.tool === 'devices_restart_device').length, 3);
      assert.equal(record.timeline.filter((e) => e.kind === 'policy' && e.decision === 'escalate').length, 1);
      assert.ok(record.timeline.some((e) => e.kind === 'llm'));
      const runs = events.filter((e) => e.type === 'run.started' && e.run.caseId === caseId);
      assert.equal(runs.length, 1, 'the agent must be queued only once');
      assert.equal((approval.input as { deviceId?: string }).deviceId, device.id);
      assert.equal(platform.cases.list({ project: 'devices' }).filter((c) => c.data.kind === 'device').length, 1);
      assert.ok(record.summary?.includes('pending approval'), record.summary);

      await platform.approvals.decide(approval.id, 'approved', 'check');
      const snap = devicesProject.snapshot!(platform) as DevicesSnapshot;
      assert.equal(snap.fieldTickets.length, 1);
      assert.equal(snap.fieldTickets[0].deviceId, device.id);
    },
  },
  {
    name: 'devices-lock-wave → one wave case, code.suspected_bug with sourceCaseId, fix deployed',
    async run(platform, events) {
      const res = await platform.projects.runScenario('devices-lock-wave');
      await waitFor('suspected bug emitted', () => domainEvents(events, 'code.suspected_bug').length > 0);
      await settle(platform);
      await waitFor('payment terminals operational', () =>
        ['hr-ruzafa', 'hr-campanar', 'hr-benimaclet', 'fb-sants', 'fb-poblenou'].every(
          (s) => simulator.device(`${s}:PAY-01`)?.status === 'ok',
        ),
      );
      await settle(platform);

      const waves = platform.cases.list({ project: 'devices' }).filter((c) => c.data.kind === 'wave');
      assert.equal(waves.length, 1, res.message);
      const wave = waves[0];
      assert.equal(wave.severity, 'high');
      assert.equal((wave.data.devices as string[]).length, 5);
      assert.equal((wave.data.sites as string[]).length, 5);
      assert.equal(wave.data.softwareVersion, '2.14.2');
      assert.equal(wave.status, 'resolved');
      assert.equal(wave.resolvedBy, 'agent');

      const bugs = domainEvents(events, 'code.suspected_bug');
      assert.equal(bugs.length, 1);
      const bug = bugs[0].payload as SuspectedBugPayload;
      assert.equal(bug.component, 'payment-terminal');
      assert.equal(bug.sourceCaseId, wave.id);
      assert.equal(bug.softwareVersion, '2.14.2');
      assert.ok(bug.affectedSites.length >= 3);
      assert.ok(bug.evidence.some((e) => /[a-z]+-[a-z]+:PAY-01/.test(e)), 'the evidence must use real IDs');

      const deviceCases = platform.cases.list({ project: 'devices' }).filter((c) => c.data.kind === 'device');
      assert.equal(deviceCases.length, 5);
      assert.ok(deviceCases.every((c) => c.status === 'resolved' && c.resolvedBy === 'rule' && c.costUsd === 0));

      await platform.rules.emit('code.fix_merged', {
        component: 'payment-terminal',
        prId: 'PR-1',
        branch: 'fix/payment-timeout',
        newVersion: '2.14.3',
      });
      const terminals = simulator.devices().filter((d) => d.type === 'payment_terminal');
      assert.ok(terminals.every((d) => d.softwareVersion === '2.14.3' && !d.sticky));
      assert.ok(platform.notifications.list().some((n) => n.title.includes('2.14.3')));
      const again = await platform.projects.runScenario('devices-lock-wave');
      assert.match(again.message, /already have version/);
    },
  },
  {
    name: 'devices-printer-paper → shop notified and resolved by rule; the shop refills',
    async run(platform) {
      const res = await platform.projects.runScenario('devices-printer-paper');
      const record = platform.cases.get(res.caseIds![0])!;
      assert.equal(record.status, 'resolved', res.message);
      assert.equal(record.resolvedBy, 'rule');
      const snap = devicesProject.snapshot!(platform) as DevicesSnapshot;
      assert.equal(snap.storeNotices.length, 1);
      await waitFor('paper refilled', () => simulator.device('hr-centro:PRN-01')?.status === 'ok');
    },
  },
  {
    name: 'devices-ambient → minor incidents with no waves or approvals',
    async run(platform) {
      const on = await platform.projects.runScenario('devices-ambient');
      assert.match(on.message, /switched on/);
      await sleep(150);
      const off = await platform.projects.runScenario('devices-ambient');
      assert.match(off.message, /switched off/);
      await settle(platform);
      await sleep(30);
      assert.ok(platform.cases.list({ project: 'devices' }).length > 0, 'background activity should generate cases');
      assert.equal(platform.cases.list({ project: 'devices' }).filter((c) => c.data.kind === 'wave').length, 0);
      assert.equal(platform.approvals.list({ status: 'pending' }).length, 0);
    },
  },
];

async function main(): Promise<void> {
  const platform = await createPlatform({ rootDir, provider: 'mock', fast: true, inMemory: true });
  await platform.projects.register(devicesProject);
  const events: PlatformEvent[] = [];
  platform.events.on((e) => events.push(e));

  let failed = 0;
  for (const check of checks) {
    events.length = 0;
    try {
      await check.run(platform, events);
      console.log(`OK     ${check.name}`);
    } catch (err) {
      failed++;
      console.error(`FAIL   ${check.name}\n       ${err instanceof Error ? err.message : String(err)}`);
    }
    await settle(platform);
    await platform.reset();
  }

  await platform.shutdown();
  console.log(failed ? `\n${failed} checks failed` : `\nAll device checks pass (${checks.length}).`);
  process.exitCode = failed ? 1 : 0;
}

await main();
