/** Demo panel scenarios for the devices project (order 10–50). */
import type { Case, PlatformApi, Scenario } from '../../platform/contracts.ts';
import { findOpenDeviceCase, findOpenWaveCase, latestDevicesCase } from './rules.ts';
import {
  INITIAL_TERMINAL_VERSION,
  PROJECT_ID,
  STATUS_LABEL,
  TYPE_LABEL,
  deviceWhere,
  simulator,
  unique,
} from './simulator.ts';

type ScenarioResult = { message: string; caseIds?: string[] };

const SIMPLE_DEVICE = 'hr-centro:PAY-01';
const APPROVAL_DEVICE = 'pp-alcala:PAY-01';
const STICKY_DEVICE = 'fb-gracia:PAY-01';
const PAPER_DEVICE = 'hr-centro:PRN-01';
/** Five Horno Real and Forn del Barri shops that the other scenarios do not use. */
const WAVE_DEVICES = [
  'hr-ruzafa:PAY-01',
  'hr-campanar:PAY-01',
  'hr-benimaclet:PAY-01',
  'fb-sants:PAY-01',
  'fb-poblenou:PAY-01',
];

const RESOLVED_BY = { rule: 'a rule', agent: 'the agent', human: 'a person' } as const;

function latestDeviceCase(platform: PlatformApi, deviceId: string): Case | undefined {
  return findOpenDeviceCase(platform, deviceId) ?? latestDevicesCase(platform, (c) => c.data.deviceId === deviceId);
}

/** The device exists, is operational and has no case in progress. */
function notReady(platform: PlatformApi, deviceId: string): ScenarioResult | undefined {
  const d = simulator.device(deviceId);
  if (!d) return { message: `Device ${deviceId} does not exist in the demo directory.` };
  const label = `${TYPE_LABEL[d.type]} ${d.label} at ${deviceWhere(platform, d)}`;
  const open = findOpenDeviceCase(platform, deviceId);
  if (open) {
    return {
      message: `There is already a case in progress for the ${label} (${open.id}). Finish it or reset the demo to repeat the scenario.`,
      caseIds: [open.id],
    };
  }
  if (d.status !== 'ok') {
    return { message: `The ${label} is not operational right now (${STATUS_LABEL[d.status]}). Wait a few seconds or reset the demo.` };
  }
  return undefined;
}

/** What happened to the device case right after triggering the incident. */
function outcomeOf(platform: PlatformApi, deviceId: string): { text: string; caseIds: string[]; restarting: boolean } {
  const d = simulator.device(deviceId);
  const record = latestDeviceCase(platform, deviceId);
  const restarting = d?.status === 'restarting';
  if (!d || !record) return { text: 'No case was opened: check the project rules.', caseIds: [], restarting };

  let text: string;
  switch (record.status) {
    case 'resolved':
      text =
        record.resolvedBy === 'rule'
          ? 'The rule resolved it on its own, without AI and at zero cost.'
          : `Case resolved by ${RESOLVED_BY[record.resolvedBy ?? 'rule']}.`;
      break;
    case 'waiting_approval': {
      const pending = platform.approvals.list({ caseId: record.id, status: 'pending' });
      text = `It is pending approval by a person: ${pending.map((a) => a.summary).join('; ') || 'check Approvals'}.`;
      break;
    }
    case 'escalated':
      text = 'The policy has escalated the case.';
      break;
    case 'running':
      text = 'The device agent is working on the case.';
      break;
    case 'failed':
      text = 'The case has failed: check the trace.';
      break;
    default:
      text = restarting
        ? 'A rule is restarting it remotely, without AI and at zero cost; the case will close itself once it works again.'
        : 'The case stays open without a restart: check the trace (shadow mode or blocked by policy).';
  }
  return { text, caseIds: [record.id], restarting };
}

const simpleLock: Scenario = {
  id: 'devices-simple-lock',
  project: PROJECT_ID,
  order: 10,
  title: 'Payment terminal locked',
  description:
    'The payment terminal at Panaderías Horno Real · Centro locks. A rule restarts it within seconds and closes the case ' +
    'once it works again: without AI and at zero cost.',
  async run(platform) {
    const blocked = notReady(platform, SIMPLE_DEVICE);
    if (blocked) return blocked;
    simulator.configure(SIMPLE_DEVICE, { sticky: false, transactionInFlight: false });
    await simulator.lock(SIMPLE_DEVICE, 'payment_timeout');
    const outcome = outcomeOf(platform, SIMPLE_DEVICE);
    return {
      message: `Payment terminal PAY-01 at Panaderías Horno Real · Centro locked. ${outcome.text}`,
      caseIds: outcome.caseIds,
    };
  },
};

const lockApproval: Scenario = {
  id: 'devices-lock-approval',
  project: PROJECT_ID,
  order: 20,
  title: 'Lock at a customer that requires approval',
  description:
    'The payment terminal at Pan de Pueblo · Alcalá locks. This customer has an override on the dial that requires ' +
    'approval for any restart: the rule proposes it and it waits in Approvals.',
  async run(platform) {
    const blocked = notReady(platform, APPROVAL_DEVICE);
    if (blocked) return blocked;
    simulator.configure(APPROVAL_DEVICE, { sticky: false, transactionInFlight: false });
    await simulator.lock(APPROVAL_DEVICE, 'payment_timeout');
    const outcome = outcomeOf(platform, APPROVAL_DEVICE);
    return {
      message: `Payment terminal PAY-01 at Pan de Pueblo · Alcalá locked. ${outcome.text}`,
      caseIds: outcome.caseIds,
    };
  },
};

const persistentLock: Scenario = {
  id: 'devices-persistent-lock',
  project: PROJECT_ID,
  order: 30,
  title: 'Lock that comes back after a restart',
  description:
    'The payment terminal at Forn del Barri · Gràcia has a fault that comes back after every restart. The rule restarts it ' +
    'until the policy escalates (3 restarts in an hour); then the device agent steps in and requests a technician ' +
    'visit that is subject to approval.',
  async run(platform) {
    const blocked = notReady(platform, STICKY_DEVICE);
    if (blocked) return blocked;
    simulator.configure(STICKY_DEVICE, { sticky: true, transactionInFlight: false });
    await simulator.lock(STICKY_DEVICE, 'card_reader_fault');
    const outcome = outcomeOf(platform, STICKY_DEVICE);
    const text = outcome.restarting
      ? 'A rule restarts it remotely, without AI, but the fault comes back after every restart: at the third within an hour the policy escalates and the case goes to the device agent.'
      : outcome.text;
    return {
      message: `Payment terminal PAY-01 at Forn del Barri · Gràcia locked with a fault that comes back after a restart. ${text}`,
      caseIds: outcome.caseIds,
    };
  },
};

const lockWave: Scenario = {
  id: 'devices-lock-wave',
  project: PROJECT_ID,
  order: 40,
  title: 'Wave of locks after version 2.14.2',
  description:
    'Five payment terminals at Panaderías Horno Real and Forn del Barri, all on version 2.14.2, lock with the same ' +
    'symptom. The rules restart them and detect the wave; the device agent investigates and, if it sees a software ' +
    'pattern, alerts the code team.',
  async run(platform) {
    const wave = findOpenWaveCase(platform);
    if (wave) {
      return { message: `There is already a wave of locks in progress (${wave.id}). Wait for it to finish or reset the demo.`, caseIds: [wave.id] };
    }
    const updated = WAVE_DEVICES.map((id) => simulator.device(id)).find(
      (d) => d && d.softwareVersion !== INITIAL_TERMINAL_VERSION,
    );
    if (updated) {
      return {
        message: `The devices already have version ${updated.softwareVersion} deployed with the fix. Reset the demo to repeat the wave.`,
      };
    }
    for (const id of WAVE_DEVICES) {
      const blocked = notReady(platform, id);
      if (blocked) return blocked;
    }

    for (const id of WAVE_DEVICES) {
      simulator.configure(id, { sticky: false, transactionInFlight: false });
      await simulator.lock(id, 'payment_timeout');
    }

    const waveCase = findOpenWaveCase(platform) ?? latestDevicesCase(platform, (c) => c.data.kind === 'wave');
    const deviceCaseIds = WAVE_DEVICES.map((id) => latestDeviceCase(platform, id)?.id).filter(
      (id): id is string => Boolean(id),
    );
    const sites = unique(WAVE_DEVICES.map((id) => id.split(':')[0]));
    const intro = `${WAVE_DEVICES.length} payment terminals locked in ${sites.length} shops of Panaderías Horno Real and Forn del Barri, all on version ${INITIAL_TERMINAL_VERSION}.`;
    return {
      message: waveCase
        ? `${intro} The rules restart them without AI and have detected the wave: the device agent is investigating the common cause.`
        : `${intro} The rules restart them, but the wave case has not been opened: check the trace.`,
      caseIds: [...(waveCase ? [waveCase.id] : []), ...deviceCaseIds],
    };
  },
};

const printerPaper: Scenario = {
  id: 'devices-printer-paper',
  project: PROJECT_ID,
  order: 45,
  title: 'Printer out of paper',
  description:
    'The printer at Panaderías Horno Real · Centro runs out of paper. A rule notifies the shop (level “Acts and ' +
    'notifies”) and closes the case; the shop refills the paper.',
  async run(platform) {
    const blocked = notReady(platform, PAPER_DEVICE);
    if (blocked) return blocked;
    await simulator.paperOut(PAPER_DEVICE);
    const record = latestDeviceCase(platform, PAPER_DEVICE);
    if (!record) return { message: 'The printer has run out of paper, but no case was opened: check the rules.' };

    let text: string;
    if (record.status === 'resolved') text = 'The rule notified the shop and closed the case, without AI.';
    else if (record.status === 'waiting_approval') text = 'The notice to the shop is pending approval by a person.';
    else text = 'The case stays open without notifying the shop: check the trace.';
    return { message: `Printer PRN-01 at Panaderías Horno Real · Centro out of paper. ${text}`, caseIds: [record.id] };
  },
};

const ambient: Scenario = {
  id: 'devices-ambient',
  project: PROJECT_ID,
  order: 50,
  title: 'Switch background activity on / off',
  description:
    'Switches background activity on or off: every ~20 seconds there is a minor incident (paper or a simple lock) ' +
    'that the rules resolve on their own.',
  async run() {
    const on = !simulator.isAmbient();
    simulator.setAmbient(on);
    return {
      message: on
        ? 'Background activity switched on: every ~20 seconds there will be a minor incident that the rules resolve.'
        : 'Background activity switched off.',
    };
  },
};

export const devicesScenarios: Scenario[] = [
  simpleLock,
  lockApproval,
  persistentLock,
  lockWave,
  printerPaper,
  ambient,
];
