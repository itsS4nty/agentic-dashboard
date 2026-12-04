/** Deterministic rules and policy predicates of the devices project (docs/CONTRACTS.md § 6.1). */
import type {
  Case,
  CaseStatus,
  PlatformApi,
  PolicyPredicate,
  PredicateArgs,
  Rule,
} from '../../platform/contracts.ts';
import {
  CAUSE_LABEL,
  MAX_RESTARTS_PER_HOUR,
  PROJECT_ID,
  WAVE_WINDOW_MS,
  deviceName,
  deviceWhere,
  isStoreOpen,
  simulator,
  unique,
  type Device,
  type DeviceStatusChanged,
  type LockCause,
} from './simulator.ts';

export const DEVICE_AGENT = 'devices';

/** Payload of `code.fix_merged` (docs/CONTRACTS.md § 5). */
export interface FixMergedPayload {
  component: 'payment-terminal';
  prId: string;
  branch: string;
  newVersion: string;
}

const CASE_STATUS_TEXT: Record<CaseStatus, string> = {
  open: 'open',
  running: 'with the agent',
  waiting_approval: 'pending approval',
  resolved: 'resolved',
  escalated: 'escalated',
  failed: 'failed',
};

// ── Project cases ──────────────────────────────────────────

/** Unclosed case of a specific device. */
export function findOpenDeviceCase(platform: PlatformApi, deviceId: string): Case | undefined {
  return platform.cases.findOpen(
    (c) => c.project === PROJECT_ID && c.data.kind === 'device' && c.data.deviceId === deviceId,
  );
}

/** Unclosed wave case. */
export function findOpenWaveCase(platform: PlatformApi): Case | undefined {
  return platform.cases.findOpen((c) => c.project === PROJECT_ID && c.data.kind === 'wave');
}

/** Most recent case (in any status) that matches the filter. */
export function latestDevicesCase(platform: PlatformApi, predicate: (c: Case) => boolean): Case | undefined {
  return platform.cases.list({ project: PROJECT_ID }).filter(predicate).at(-1);
}

function mergeCaseData(platform: PlatformApi, caseId: string, patch: Record<string, unknown>): void {
  const current = platform.cases.get(caseId);
  if (current) platform.cases.update(caseId, { data: { ...current.data, ...patch } });
}

function symptomOf(d: Device): string {
  return d.lockCause ? CAUSE_LABEL[d.lockCause] : 'Lock with no recorded symptom';
}

// ── devices.terminal_locked ──────────────────────────────────────

async function onTerminalLocked(p: DeviceStatusChanged, platform: PlatformApi): Promise<void> {
  const device = simulator.device(p.deviceId);
  if (!device) return;
  const symptom = symptomOf(device);
  const restartsBefore = simulator.restartsLastHour(device);

  let record = findOpenDeviceCase(platform, device.id);
  if (!record) {
    record = platform.cases.create({
      project: PROJECT_ID,
      title: `Payment terminal locked · ${deviceWhere(platform, device)}`,
      source: 'device',
      scope: { clientId: device.clientId, siteId: device.siteId, deviceId: device.id },
      severity: 'medium',
      data: {
        kind: 'device',
        deviceId: device.id,
        deviceType: device.type,
        softwareVersion: device.softwareVersion,
        symptom,
      },
    });
    platform.cases.addTimeline(record.id, {
      kind: 'rule',
      actor: 'rule',
      title: 'Rule devices.terminal_locked: payment terminal locked, attempting a remote restart',
      detail: symptom,
      data: { ruleId: 'devices.terminal_locked', deviceId: device.id },
    });
  } else if (record.status !== 'open') {
    // The agent, a person or an approval already has it: the rule stays out.
    platform.cases.addTimeline(record.id, {
      kind: 'note',
      actor: 'rule',
      title: `New lock recorded; the case is still ${CASE_STATUS_TEXT[record.status]}`,
      detail: symptom,
    });
    return;
  } else {
    platform.cases.addTimeline(record.id, {
      kind: 'rule',
      actor: 'rule',
      title: `Rule devices.terminal_locked: locked again after the restart (${restartsBefore} in the last hour)`,
      detail: symptom,
      data: { ruleId: 'devices.terminal_locked', deviceId: device.id, restartsLastHour: restartsBefore },
    });
  }

  const caseId = record.id;
  const outcome = await platform.tools.invoke(
    'devices_restart_device',
    { deviceId: device.id, reason: `Lock detected: ${symptom}` },
    { caseId, actor: 'rule', reason: 'Rule devices.terminal_locked: a locked payment terminal is restarted remotely' },
  );

  switch (outcome.decision) {
    case 'auto':
    case 'notify':
      // If it started, the simulator will emit the next status change and onRestartFinished picks it up.
      if (!outcome.result.ok) {
        platform.cases.addTimeline(caseId, {
          kind: 'note',
          actor: 'rule',
          title: 'The restart could not be started; the case stays open',
          detail: outcome.result.content,
        });
      }
      break;

    case 'approve':
      // The platform has already created the approval and the case is waiting for a person.
      break;

    case 'shadow':
      platform.cases.addTimeline(caseId, {
        kind: 'note',
        actor: 'rule',
        title: 'Shadow mode: not restarted',
        detail: 'The rule would have restarted the payment terminal. The case stays open.',
      });
      break;

    case 'deny':
      platform.cases.addTimeline(caseId, {
        kind: 'note',
        actor: 'rule',
        title: 'Not restarted: blocked by the policy',
        detail: `${outcome.evaluation?.reason ?? outcome.result.content}. The case stays open.`,
      });
      break;

    case 'escalate': {
      if (platform.cases.get(caseId)?.data.agentRequested) break;
      mergeCaseData(platform, caseId, { agentRequested: true });
      platform.cases.addTimeline(caseId, {
        kind: 'rule',
        actor: 'rule',
        title: 'Rule: restarting does not fix it → case assigned to the device agent',
        detail: outcome.evaluation?.reason,
      });
      const restarts = simulator.restartsLastHour(device);
      platform.runtime.enqueue({
        agentId: DEVICE_AGENT,
        caseId,
        task:
          `The ${deviceName(platform, device)} (${device.id}) has locked again after ${restarts} ` +
          'remote restarts in the last hour. The policy no longer allows any more automatic restarts: restarting ' +
          'does not fix it. Check the device record and history, decide whether a technician visit is needed ' +
          'or whether there are signs of a software fault affecting other shops, and act accordingly. ' +
          'Finish with a summary for Operations.',
      });
      break;
    }
  }
}

/** End of a restart launched by the rule: if the device works again, the rule closes the case. */
function onRestartFinished(p: DeviceStatusChanged, platform: PlatformApi): void {
  const device = simulator.device(p.deviceId);
  const record = findOpenDeviceCase(platform, p.deviceId);
  // Only cases still handled by the rule: those with the agent or an approval are closed their own way.
  if (!device || !record || record.status !== 'open') return;

  platform.cases.addTimeline(record.id, {
    kind: 'rule',
    actor: 'rule',
    title: 'The payment terminal is operational again after the restart',
    data: { ruleId: 'devices.terminal_locked', deviceId: device.id },
  });
  platform.cases.resolve(
    record.id,
    'rule',
    `Payment terminal ${device.label} locked (${symptomOf(device)}). The rule restarted it remotely and it worked again, ` +
      'with no AI or human intervention.',
  );
}

const terminalLocked: Rule<DeviceStatusChanged> = {
  id: 'devices.terminal_locked',
  project: PROJECT_ID,
  description:
    'When a payment terminal locks, opens (or reuses) the device case and attempts a remote restart according to ' +
    'the policy. If it works again, closes the case without AI; if the policy escalates because it has already been ' +
    'restarted too many times, hands it to the device agent.',
  on: 'device.status_changed',
  async handle(event, platform) {
    const p = event.payload;
    if (p.deviceType !== 'payment_terminal') return;
    if (p.to === 'locked') await onTerminalLocked(p, platform);
    else if (p.from === 'restarting' && p.to === 'ok') onRestartFinished(p, platform);
  },
};

// ── devices.lock_wave ────────────────────────────────────────────

const lockWave: Rule<DeviceStatusChanged> = {
  id: 'devices.lock_wave',
  project: PROJECT_ID,
  description:
    'If payment terminals lock with the same symptom in 3 or more different shops within 2 minutes and there is no ' +
    'open wave yet, opens a single wave case (high severity) and assigns it to the device agent.',
  on: 'device.status_changed',
  async handle(event, platform) {
    const p = event.payload;
    if (p.deviceType !== 'payment_terminal' || p.to !== 'locked') return;
    const device = simulator.device(p.deviceId);
    const cause: LockCause | undefined = device?.lockCause;
    if (!device || !cause) return;

    const locks = simulator.recentLocks(WAVE_WINDOW_MS, cause);
    // A streak is a single case: even if the agent has already closed the wave, locks that
    // keep arriving within the window are added to it instead of opening another.
    const existing =
      findOpenWaveCase(platform) ??
      latestDevicesCase(
        platform,
        (c) => c.data.kind === 'wave' && c.data.cause === cause && Date.now() - Date.parse(c.createdAt) < WAVE_WINDOW_MS,
      );
    if (existing) {
      const known = Array.isArray(existing.data.devices) ? (existing.data.devices as string[]) : [];
      if (existing.data.cause === cause && !known.includes(device.id)) {
        const sites = Array.isArray(existing.data.sites) ? (existing.data.sites as string[]) : [];
        mergeCaseData(platform, existing.id, {
          devices: [...known, device.id],
          sites: unique([...sites, device.siteId]),
        });
        platform.cases.addTimeline(existing.id, {
          kind: 'rule',
          actor: 'rule',
          title: `Added to the wave: ${deviceName(platform, device)}`,
          detail: `Version ${device.softwareVersion} · ${CAUSE_LABEL[cause]}`,
        });
      }
      return;
    }

    const sites = unique(locks.map((e) => e.siteId));
    if (sites.length < 3) return;

    const devices = unique(locks.map((e) => e.deviceId));
    const versionCount = new Map<string, number>();
    for (const e of locks) versionCount.set(e.softwareVersion, (versionCount.get(e.softwareVersion) ?? 0) + 1);
    const softwareVersion = [...versionCount.entries()].sort((a, b) => b[1] - a[1])[0][0];
    const clientIds = unique(locks.map((e) => e.clientId));
    const clientNames = clientIds.map((id) => platform.directory.client(id)?.name ?? id);

    const record = platform.cases.create({
      project: PROJECT_ID,
      title: 'Wave of payment terminal locks',
      source: 'device',
      scope: {},
      severity: 'high',
      data: {
        kind: 'wave',
        devices,
        sites,
        clients: clientIds,
        softwareVersion,
        cause,
        symptom: CAUSE_LABEL[cause],
        detectedAt: event.at,
      },
    });
    platform.cases.addTimeline(record.id, {
      kind: 'rule',
      actor: 'rule',
      title: `Rule devices.lock_wave: ${devices.length} payment terminals locked in ${sites.length} shops in under 2 minutes`,
      detail: `Common symptom: ${CAUSE_LABEL[cause]} · customers: ${clientNames.join(', ')} · version ${softwareVersion}`,
      data: { ruleId: 'devices.lock_wave', devices, sites },
    });
    platform.runtime.enqueue({
      agentId: DEVICE_AGENT,
      caseId: record.id,
      task:
        `Wave of payment terminal locks: ${devices.length} payment terminals in ${sites.length} different shops ` +
        `(${clientNames.join(' and ')}) in under 2 minutes, all with the same symptom (“${CAUSE_LABEL[cause]}”). ` +
        `Affected versions: ${[...versionCount.keys()].join(', ')}. The rules are already restarting each terminal. ` +
        'Find out whether there is a common cause: check the status of the devices and the history of some affected ' +
        'payment terminals. If the evidence points to a software fault, report it to the code team; if not, explain ' +
        'what you found. Finish with a summary for Operations.',
    });
  },
};

// ── devices.printer_out_of_paper ─────────────────────────────────

const printerOutOfPaper: Rule<DeviceStatusChanged> = {
  id: 'devices.printer_out_of_paper',
  project: PROJECT_ID,
  description:
    'When a printer runs out of paper, opens a case, notifies the shop to refill it and closes the case by rule.',
  on: 'device.status_changed',
  async handle(event, platform) {
    const p = event.payload;
    if (p.deviceType !== 'printer' || p.to !== 'paper_out') return;
    const device = simulator.device(p.deviceId);
    if (!device || findOpenDeviceCase(platform, device.id)) return;

    const record = platform.cases.create({
      project: PROJECT_ID,
      title: `Printer out of paper · ${deviceWhere(platform, device)}`,
      source: 'device',
      scope: { clientId: device.clientId, siteId: device.siteId, deviceId: device.id },
      severity: 'low',
      data: { kind: 'device', deviceId: device.id, deviceType: device.type },
    });
    platform.cases.addTimeline(record.id, {
      kind: 'rule',
      actor: 'rule',
      title: 'Rule devices.printer_out_of_paper: notifying the shop to refill the paper',
      data: { ruleId: 'devices.printer_out_of_paper', deviceId: device.id },
    });

    const outcome = await platform.tools.invoke(
      'devices_notify_store',
      {
        siteId: device.siteId,
        message: `Printer ${device.label} has run out of paper. Please replace the thermal paper roll.`,
      },
      { caseId: record.id, actor: 'rule', reason: 'Rule devices.printer_out_of_paper: the printer has no paper' },
    );

    if (outcome.executed && outcome.result.ok) {
      platform.cases.resolve(record.id, 'rule', `Printer ${device.label} out of paper: the rule notified the shop to refill it.`);
    } else if (outcome.decision === 'shadow') {
      platform.cases.addTimeline(record.id, {
        kind: 'note',
        actor: 'rule',
        title: 'Shadow mode: the shop has not been notified',
        detail: 'The case stays open.',
      });
    } else if (outcome.decision !== 'approve' && outcome.decision !== 'escalate') {
      platform.cases.addTimeline(record.id, {
        kind: 'note',
        actor: 'rule',
        title: 'The shop could not be notified; the case stays open',
        detail: outcome.result.content,
      });
    }
  },
};

// ── devices.fix_deployed ─────────────────────────────────────────

const fixDeployed: Rule<FixMergedPayload> = {
  id: 'devices.fix_deployed',
  project: PROJECT_ID,
  description:
    'When a payment terminal fix is merged, deploys the new version to all payment terminals and sends a notice.',
  on: 'code.fix_merged',
  async handle(event, platform) {
    const { component, newVersion, prId, branch } = event.payload;
    if (!newVersion || (component && component !== 'payment-terminal')) return;

    const changed = simulator.deployVersion(newVersion);
    const total = simulator.devices().filter((d) => d.type === 'payment_terminal').length;
    platform.notifications.push({
      level: 'info',
      project: PROJECT_ID,
      title: `Version ${newVersion} deployed to ${total} payment terminals`,
      detail: `Fix merged in ${prId} (branch ${branch}). ${changed} terminals updated.`,
    });

    const wave = latestDevicesCase(platform, (c) => c.data.kind === 'wave');
    if (wave) {
      platform.cases.addTimeline(wave.id, {
        kind: 'note',
        actor: 'rule',
        title: `Fix deployed: the payment terminals move to version ${newVersion}`,
        detail: `${prId} (branch ${branch}) merged by the code team.`,
      });
    }
  },
};

export const devicesRules: Rule[] = [terminalLocked, lockWave, printerOutOfPaper, fixDeployed];

// ── Policy predicates ──────────────────────────────────────

function deviceFor(args: PredicateArgs): Device | undefined {
  const id = typeof args.input?.deviceId === 'string' ? args.input.deviceId : args.scope.deviceId;
  return id ? simulator.device(id) : undefined;
}

export const devicesPredicates: Record<string, PolicyPredicate> = {
  /** A payment is in progress on the action's device. */
  transaction_in_flight: (args) => deviceFor(args)?.transactionInFlight === true,

  /** The device has already been restarted 3 or more times in the last hour. */
  restart_attempts_exceeded: (args) => {
    const d = deviceFor(args);
    return d ? simulator.restartsLastHour(d) >= MAX_RESTARTS_PER_HOUR : false;
  },

  /** The action's shop is within its opening hours. */
  store_open: (args) => {
    const siteId =
      (typeof args.input?.siteId === 'string' ? args.input.siteId : undefined) ?? args.scope.siteId ?? deviceFor(args)?.siteId;
    const site = siteId ? args.platform.directory.site(siteId) : undefined;
    return site ? isStoreOpen(site) : false;
  },

  /** The action's device is down (locked or offline). */
  device_failed: (args) => {
    const status = deviceFor(args)?.status;
    return status === 'locked' || status === 'offline';
  },
};
