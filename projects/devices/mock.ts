/**
 * Simulated-mode script for the `devices` agent.
 *
 * It advances according to the tools already used (not the turn number) and builds its
 * inputs with real IDs and data read from the simulator. It never claims to have done
 * something the policy did not let it execute.
 */
import type { Case, MockContext, MockScript, MockToolResult, MockTurn } from '../../platform/contracts.ts';
import {
  CAUSE_LABEL,
  HOUR_MS,
  INITIAL_TERMINAL_VERSION,
  STATUS_LABEL,
  TYPE_LABEL,
  WAVE_WINDOW_MS,
  deviceName,
  deviceWhere,
  formatTime,
  simulator,
  unique,
  type Device,
  type LockCause,
} from './simulator.ts';

const resultsOf = (ctx: MockContext, name: string): MockToolResult[] => ctx.allResults.filter((r) => r.name === name);

/** The case as it is now (the wave rule may have added devices). */
function currentCase(ctx: MockContext): Case {
  return ctx.platform.cases.get(ctx.caseRecord.id) ?? ctx.caseRecord;
}

/** Honest sentence about what happened to an action according to the policy. */
function actionOutcome(result: MockToolResult, done: string, what: string): string {
  if (result.executed && result.ok) return done;
  switch (result.decision) {
    case 'approve':
      return `${what} is pending approval by a person: it has not been done yet.`;
    case 'shadow':
      return `${what} was recorded in shadow mode: it has not been executed.`;
    case 'deny':
      return `${what} was blocked by the policy (${result.content}).`;
    case 'escalate':
      return `${what} was escalated to a person by the policy (${result.content}).`;
    default:
      return `${what} could not be completed: ${result.content}`;
  }
}

// ── Wave case ──────────────────────────────────────────────

function waveDevices(ctx: MockContext, c: Case): Device[] {
  const cause = c.data.cause as LockCause | undefined;
  const fromCase = Array.isArray(c.data.devices) ? (c.data.devices as string[]) : [];
  const ids = fromCase.length ? fromCase : unique(simulator.recentLocks(WAVE_WINDOW_MS, cause).map((e) => e.deviceId));
  return ids.map((id) => simulator.device(id)).filter((d): d is Device => Boolean(d));
}

/** Two representative devices: from different customers if possible. */
function pickTwo(devices: Device[]): Device[] {
  const [first] = devices;
  if (!first) return [];
  const second = devices.find((d) => d.clientId !== first.clientId) ?? devices[1];
  return second ? [first, second] : [first];
}

function waveTurn(ctx: MockContext): MockTurn {
  const c = currentCase(ctx);
  const { platform } = ctx;

  if (resultsOf(ctx, 'devices_get_fleet_status').length === 0) {
    return {
      text: 'I will start with the status of the devices to measure the scope of the locks and see the versions.',
      toolCalls: [{ name: 'devices_get_fleet_status', input: {} }],
    };
  }

  const devices = waveDevices(ctx, c);
  if (devices.length === 0) {
    return {
      text:
        'Diagnosis: I cannot find the payment terminals of the wave among the devices, so I cannot confirm a pattern.\n\n' +
        'Actions: none.\n\nOutstanding: Operations to check the case data.',
    };
  }

  if (resultsOf(ctx, 'devices_get_device_history').length === 0) {
    const sample = pickTwo(devices);
    return {
      text:
        `The same symptom appears on ${devices.length} payment terminals in several shops. I am checking the history of ` +
        `${sample.map((d) => d.id).join(' and ')} to see what happens before and after each lock.`,
      toolCalls: sample.map((d) => ({ name: 'devices_get_device_history', input: { deviceId: d.id } })),
    };
  }

  const cause = (c.data.cause as LockCause | undefined) ?? devices[0].lockCause ?? 'payment_timeout';
  const ids = devices.map((d) => d.id);
  const locks = simulator.recentLocks(HOUR_MS, cause).filter((e) => ids.includes(e.deviceId));
  const versions = unique((locks.length ? locks : devices).map((x) => x.softwareVersion));
  const softwareVersion = versions[0] ?? INITIAL_TERMINAL_VERSION;
  const sites = unique(devices.map((d) => d.siteId));
  const clientNames = unique(devices.map((d) => platform.directory.client(d.clientId)?.name ?? d.clientId));
  const recovered = devices.filter((d) =>
    simulator.historyOf(d.id, 50).some((e) => e.from === 'restarting' && e.to === 'ok'),
  );
  const othersOk = sites.every((siteId) =>
    simulator
      .siteDevices(siteId)
      .filter((d) => d.type !== 'payment_terminal')
      .every((d) => d.status === 'ok'),
  );

  const reports = resultsOf(ctx, 'devices_report_suspected_bug');
  if (reports.length === 0) {
    const firstAt = locks.length ? formatTime(locks[0].at) : undefined;
    const lastAt = locks.length ? formatTime(locks[locks.length - 1].at) : undefined;
    const when = !firstAt ? '' : firstAt === lastAt ? ` at ${firstAt}` : ` between ${firstAt} and ${lastAt}`;
    const evidence = [
      `${devices.length} payment terminals locked in ${sites.length} shops of ${clientNames.join(' and ')}${when}: ${ids.join(', ')}`,
      versions.length === 1
        ? `All affected terminals run the same version of the terminal software: ${softwareVersion}`
        : `Versions on the affected terminals: ${versions.join(', ')}`,
      `Same symptom in the history of all of them: “${CAUSE_LABEL[cause]}”`,
      recovered.length
        ? `The remote restart only fixes it temporarily: ${recovered.map((d) => d.id).join(', ')} return to operational after restarting`
        : 'The remote restarts by the rules are in progress on the affected terminals',
      ...(othersOk
        ? ['Printers and routers in the affected shops are working normally: a network or shop problem is ruled out']
        : []),
    ];
    const symptom =
      cause === 'payment_timeout'
        ? 'Payment terminals stay on “Terminal busy” after a payment timeout and the next payment fails until the terminal is restarted'
        : `Payment terminals locked in several shops: ${CAUSE_LABEL[cause]}`;

    return {
      text:
        `Same version (${softwareVersion}) and same symptom in ${sites.length} shops` +
        (recovered.length ? ', and restarting only fixes it temporarily' : '') +
        ': this points to a software fault, not hardware or network. I am reporting it to the code team.',
      toolCalls: [
        {
          name: 'devices_report_suspected_bug',
          input: { symptom, evidence, affectedSites: sites, softwareVersion },
        },
      ],
    };
  }

  const report = reports[0];
  const reportLine = actionOutcome(
    report,
    'I have reported the suspected bug to the code team (component payment-terminal) with the evidence.',
    'The suspected bug report',
  );
  return {
    text: [
      `Diagnosis: wave of payment terminal locks in ${sites.length} shops (${clientNames.join(' and ')}), all on ` +
        `version ${softwareVersion} with the same symptom: “${CAUSE_LABEL[cause]}”. ` +
        (recovered.length
          ? `Restarting only fixes it temporarily${othersOk ? ' and the other devices in those shops are working' : ''}, so it points to a software fault rather than hardware or network.`
          : `${othersOk ? 'The other devices in those shops are working, so' : 'Going by the pattern,'} it points to a software fault rather than hardware or network; the restarts by the rules were still in progress when I checked.`),
      `Actions: ${reportLine} I have not requested technician visits: they would not fix a software fault.`,
      report.executed && report.ok
        ? 'Outstanding: the code team to confirm the cause and deploy the fix. In the meantime, the rule will keep restarting any payment terminals that lock.'
        : 'Outstanding: a person to review the report so that it reaches the code team. In the meantime, the rule will keep restarting any payment terminals that lock.',
    ].join('\n\n'),
  };
}

// ── Case of a device that does not recover ─────────────────

function deviceTurn(ctx: MockContext): MockTurn {
  const c = currentCase(ctx);
  const { platform } = ctx;
  const deviceId = String(c.data.deviceId ?? c.scope.deviceId ?? '');
  const device = simulator.device(deviceId);
  if (!device) {
    return {
      text:
        'Diagnosis: I cannot find the device of this case in the inventory, so I cannot diagnose it.\n\n' +
        'Actions: none.\n\nOutstanding: Operations to check the case data.',
    };
  }
  const name = deviceName(platform, device);

  if (resultsOf(ctx, 'devices_get_device').length === 0) {
    return {
      text: `I am checking the record of the ${name}.`,
      toolCalls: [{ name: 'devices_get_device', input: { deviceId: device.id } }],
    };
  }

  if (resultsOf(ctx, 'devices_get_device_history').length === 0) {
    return {
      text: 'I am looking at the history to see what happens after each restart.',
      toolCalls: [{ name: 'devices_get_device_history', input: { deviceId: device.id } }],
    };
  }

  const restarts = simulator.restartsLastHour(device);
  const cause = device.lockCause;
  const symptom = cause ? CAUSE_LABEL[cause] : STATUS_LABEL[device.status];
  const siblings = simulator.siteDevices(device.siteId).filter((d) => d.id !== device.id);
  const siblingsOk = siblings.every((d) => d.status === 'ok');
  const otherSites = cause
    ? unique(simulator.recentLocks(HOUR_MS, cause).filter((e) => e.siteId !== device.siteId).map((e) => e.siteId))
    : [];
  const noPattern = otherSites.length === 0;

  const tickets = resultsOf(ctx, 'devices_open_field_ticket');
  if (tickets.length === 0) {
    const summary = [
      `${TYPE_LABEL[device.type]} ${device.label} (${device.model}, version ${device.softwareVersion}) locks again ` +
        `after every remote restart: ${restarts} restarts in the last hour without recovering.`,
      `Symptom: ${symptom}.`,
      siblingsOk ? `${siblings.map((d) => d.label).join(' and ')} in the shop are working: the network is ruled out.` : '',
      noPattern ? 'There are no locks with the same symptom in other shops.' : '',
      'Check the card reader and bring a replacement terminal in case it does not recover.',
    ]
      .filter(Boolean)
      .join(' ');

    return {
      text:
        `It locks again after ${restarts} restarts` +
        (noPattern ? ' and there is no similar pattern in other shops' : '') +
        ': this points to a fault in the terminal itself. I am requesting a technician visit.',
      toolCalls: [
        { name: 'devices_open_field_ticket', input: { siteId: device.siteId, deviceId: device.id, summary } },
      ],
    };
  }

  const ticket = tickets[0];
  const ticketId = (ticket.data as { id?: string } | undefined)?.id;
  const ticketLine = actionOutcome(
    ticket,
    `I have requested a technician visit${ticketId ? ` (${ticketId})` : ''} with the diagnosis.`,
    'The technician visit',
  );
  return {
    text: [
      `Diagnosis: the ${name} locks again after every remote restart (${restarts} in the last hour, symptom ` +
        `“${symptom}”).${siblingsOk ? ' The other devices in the shop are working' : ''}` +
        `${noPattern ? ' and the same symptom does not appear in other shops' : ''}, so it points to a fault in the ` +
        'terminal itself (hardware) rather than software or network.',
      `Actions: ${ticketLine} I have not restarted it again: the policy no longer allows it and it would not fix it.`,
      ticket.executed && ticket.ok
        ? `Outstanding: the technician to check the reader or replace the terminal at ${deviceWhere(platform, device)}. In the meantime, the shop must take payments another way.`
        : 'Outstanding: a person to approve the visit; then the technician to check the reader or replace the terminal. In the meantime, the shop must take payments another way.',
    ].join('\n\n'),
  };
}

export const devicesMock: MockScript = (ctx) =>
  currentCase(ctx).data.kind === 'wave' ? waveTurn(ctx) : deviceTurn(ctx);
