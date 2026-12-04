/** Tools of the devices project (docs/CONTRACTS.md § 6.1). Descriptions written for the model. */
import type { PlatformApi, Scope, ToolDefinition, ToolResult } from '../../platform/contracts.ts';
import {
  CAUSE_LABEL,
  HOUR_MS,
  PROJECT_ID,
  STATUS_LABEL,
  TYPE_LABEL,
  deviceName,
  deviceWhere,
  formatTime,
  isStoreOpen,
  simulator,
  unique,
  type Device,
} from './simulator.ts';

interface FleetStatusInput {
  clientId?: string;
}
interface DeviceInput {
  deviceId: string;
}
interface RestartInput {
  deviceId: string;
  reason: string;
}
interface NotifyStoreInput {
  siteId: string;
  message: string;
}
interface FieldTicketInput {
  siteId: string;
  deviceId?: string;
  summary: string;
}
interface SuspectedBugInput {
  symptom: string;
  evidence: string[];
  affectedSites: string[];
  softwareVersion: string;
}

/** Payload of `code.suspected_bug` (docs/CONTRACTS.md § 5). */
export interface SuspectedBugPayload {
  component: 'payment-terminal';
  symptom: string;
  evidence: string[];
  affectedSites: string[];
  softwareVersion: string;
  sourceCaseId: string;
}

const text = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');

const textList = (value: unknown): string[] => (Array.isArray(value) ? value.map(text).filter(Boolean) : []);

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

function caseScope(platform: PlatformApi, caseId: string): Scope {
  return platform.cases.get(caseId)?.scope ?? {};
}

function deviceScope(platform: PlatformApi, caseId: string, deviceId: string): Scope {
  const d = simulator.device(deviceId);
  return d ? { clientId: d.clientId, siteId: d.siteId, deviceId: d.id } : caseScope(platform, caseId);
}

function siteScope(platform: PlatformApi, caseId: string, siteId: string): Scope {
  const site = platform.directory.site(siteId);
  return site ? { clientId: site.clientId, siteId: site.id } : caseScope(platform, caseId);
}

function unknownDevice(deviceId: string): ToolResult {
  return {
    ok: false,
    content:
      `Device “${deviceId || '(empty)'}” does not exist. Identifiers have the form ` +
      '<site>:<label>, for example hr-centro:PAY-01; devices_get_fleet_status lists them.',
  };
}

function unknownSite(platform: PlatformApi, siteId: string): ToolResult {
  const ids = platform.directory.clients().flatMap((c) => c.sites.map((s) => s.id));
  return { ok: false, content: `Shop “${siteId || '(empty)'}” does not exist. Valid shops: ${ids.join(', ')}.` };
}

function deviceLine(platform: PlatformApi, d: Device): string {
  const restarts = simulator.restartsLastHour(d);
  return (
    `- ${d.id} · ${TYPE_LABEL[d.type]} · ${deviceWhere(platform, d)} · ${STATUS_LABEL[d.status]}` +
    `${d.transactionInFlight ? ' · payment in progress' : ''} · version ${d.softwareVersion} · ` +
    `${plural(restarts, 'restart', 'restarts')} in the last hour`
  );
}

/** Record without the simulator's hidden truth (`sticky`). */
function publicDevice(d: Device) {
  const { sticky: _hidden, ...visible } = d;
  return visible;
}

const getFleetStatus: ToolDefinition<FleetStatusInput> = {
  name: 'devices_get_fleet_status',
  project: PROJECT_ID,
  risk: 'read',
  description:
    'Summary of the status of the in-shop devices (payment terminals, printers and routers): ' +
    'devices that are not operational right now, incidents in the last hour (locks, outages, ' +
    'paper shortages) with the software version and current status of each device, and the spread of ' +
    'payment terminal versions. Use it to measure the scope of a problem and spot patterns across ' +
    'shops. Optionally filter by customer. Has no side effects.',
  inputSchema: {
    type: 'object',
    properties: {
      clientId: {
        type: 'string',
        description: 'Customer identifier, for example horno-real. If omitted, all devices.',
      },
    },
  },
  scope: (input, { platform, caseId }) =>
    text(input?.clientId) ? { clientId: text(input.clientId) } : caseScope(platform, caseId),
  describe: (input, platform) => {
    const clientId = text(input?.clientId);
    return clientId
      ? `Check the status of the devices of ${platform.directory.client(clientId)?.name ?? clientId}`
      : 'Check the status of all devices';
  },
  async handler(input, { platform }) {
    const clientId = text(input?.clientId);
    if (clientId && !platform.directory.client(clientId)) {
      const ids = platform.directory.clients().map((c) => c.id);
      return { ok: false, content: `Customer “${clientId}” does not exist. Valid customers: ${ids.join(', ')}.` };
    }

    const devices = simulator.devices().filter((d) => !clientId || d.clientId === clientId);
    const siteCount = unique(devices.map((d) => d.siteId)).length;
    const notOk = devices.filter((d) => d.status !== 'ok');
    const incidents = simulator
      .incidents(HOUR_MS)
      .filter((e) => !clientId || e.clientId === clientId)
      .slice(-25);
    const versions: Record<string, number> = {};
    for (const d of devices) {
      if (d.type === 'payment_terminal') versions[d.softwareVersion] = (versions[d.softwareVersion] ?? 0) + 1;
    }

    const lines = [
      `Status of ${clientId ? platform.directory.describeScope({ clientId }) : 'all devices'}: ` +
        `${siteCount} shops, ${devices.length} devices.`,
      notOk.length ? `Devices not operational now (${notOk.length}):` : 'Devices not operational now: none.',
      ...notOk.map((d) => deviceLine(platform, d)),
      incidents.length
        ? `Incidents in the last hour (${incidents.length}, oldest first):`
        : 'Incidents in the last hour: none.',
      ...incidents.map((e) => {
        const d = simulator.device(e.deviceId);
        const now = d ? `now ${STATUS_LABEL[d.status]}` : 'current status unknown';
        const where = platform.directory.describeScope({ clientId: e.clientId, siteId: e.siteId });
        return `- ${formatTime(e.at)} · ${e.deviceId} · ${where} · ${e.detail} · version ${e.softwareVersion} · ${now}`;
      }),
      `Payment terminal software versions: ${Object.entries(versions)
        .map(([version, n]) => `${version} (${n})`)
        .join(', ')}.`,
    ];

    return {
      ok: true,
      content: lines.join('\n'),
      data: {
        clientId: clientId || undefined,
        sites: siteCount,
        devices: devices.length,
        notOk: notOk.map((d) => ({
          id: d.id,
          type: d.type,
          siteId: d.siteId,
          clientId: d.clientId,
          status: d.status,
          softwareVersion: d.softwareVersion,
          restartsLastHour: simulator.restartsLastHour(d),
        })),
        incidents,
        terminalVersions: versions,
      },
    };
  },
};

const getDevice: ToolDefinition<DeviceInput> = {
  name: 'devices_get_device',
  project: PROJECT_ID,
  risk: 'read',
  description:
    'Full record of a device: type, model, software version, shop and opening hours (and whether it is ' +
    'open now), current status, whether a payment is in progress, restarts in the last hour, last lock ' +
    'symptom and status of the other devices in the same shop. Has no side effects.',
  inputSchema: {
    type: 'object',
    properties: {
      deviceId: { type: 'string', description: 'Device identifier, for example hr-centro:PAY-01.' },
    },
    required: ['deviceId'],
  },
  scope: (input, { platform, caseId }) => deviceScope(platform, caseId, text(input?.deviceId)),
  describe: (input) => `Check the record of ${text(input?.deviceId) || 'a device'}`,
  async handler(input, { platform }) {
    const deviceId = text(input?.deviceId);
    const d = simulator.device(deviceId);
    if (!d) return unknownDevice(deviceId);

    const site = platform.directory.site(d.siteId);
    const storeOpen = site ? isStoreOpen(site) : false;
    const restartsLastHour = simulator.restartsLastHour(d);
    const lastRestartAt = d.restarts.at(-1);
    const siblings = simulator.siteDevices(d.siteId).filter((x) => x.id !== d.id);

    const lines = [
      `Record of ${d.id}`,
      `- Type: ${TYPE_LABEL[d.type]} · model ${d.model} · software version ${d.softwareVersion}`,
      `- Shop: ${deviceWhere(platform, d)}${site ? ` (${site.city}) · opening hours ${site.open}–${site.close}` : ''} · ` +
        `${storeOpen ? 'open now' : 'closed now'}`,
      `- Status: ${STATUS_LABEL[d.status]}${d.type === 'payment_terminal' ? ` · payment in progress: ${d.transactionInFlight ? 'yes' : 'no'}` : ''}`,
      `- Restarts in the last hour: ${restartsLastHour}${lastRestartAt ? ` (last one at ${formatTime(lastRestartAt)})` : ''}`,
      ...(d.lockCause ? [`- Last lock symptom recorded: ${CAUSE_LABEL[d.lockCause]}`] : []),
      `- Other devices in the shop: ${siblings
        .map((x) => `${x.label} (${TYPE_LABEL[x.type]}, version ${x.softwareVersion}) ${STATUS_LABEL[x.status]}`)
        .join('; ')}`,
    ];

    return {
      ok: true,
      content: lines.join('\n'),
      data: {
        device: publicDevice(d),
        site,
        storeOpen,
        restartsLastHour,
        lastRestartAt,
        lastSymptom: d.lockCause ? CAUSE_LABEL[d.lockCause] : undefined,
        siblings: siblings.map((x) => ({ id: x.id, type: x.type, status: x.status, softwareVersion: x.softwareVersion })),
      },
    };
  },
};

const getDeviceHistory: ToolDefinition<DeviceInput> = {
  name: 'devices_get_device_history',
  project: PROJECT_ID,
  risk: 'read',
  description:
    'Recent history of a device in chronological order: status changes with their symptom, remote ' +
    'restarts (who asked for them and why), result of each restart and software updates. Useful for ' +
    'seeing whether a restart fixes the fault or it comes back. Has no side effects.',
  inputSchema: {
    type: 'object',
    properties: {
      deviceId: { type: 'string', description: 'Device identifier, for example fb-gracia:PAY-01.' },
    },
    required: ['deviceId'],
  },
  scope: (input, { platform, caseId }) => deviceScope(platform, caseId, text(input?.deviceId)),
  describe: (input) => `Check the history of ${text(input?.deviceId) || 'a device'}`,
  async handler(input, { platform }) {
    const deviceId = text(input?.deviceId);
    const d = simulator.device(deviceId);
    if (!d) return unknownDevice(deviceId);

    const entries = simulator.historyOf(d.id, 20);
    const restartsLastHour = simulator.restartsLastHour(d);
    const lines = [
      `History of ${d.id} (${TYPE_LABEL[d.type]} · ${deviceWhere(platform, d)}):`,
      ...(entries.length
        ? entries.map((e) => `- ${formatTime(e.at)} · ${e.detail} · version ${e.softwareVersion}`)
        : ['- No changes recorded.']),
      `Restarts in the last hour: ${restartsLastHour}. Current status: ${STATUS_LABEL[d.status]}.`,
    ];

    return {
      ok: true,
      content: lines.join('\n'),
      data: {
        deviceId: d.id,
        status: d.status,
        softwareVersion: d.softwareVersion,
        restartsLastHour,
        entries: entries.map(({ at, kind, from, to, cause, softwareVersion, detail }) => ({
          at,
          kind,
          from,
          to,
          cause,
          softwareVersion,
          detail,
        })),
      },
    };
  },
};

const restartDevice: ToolDefinition<RestartInput> = {
  name: 'devices_restart_device',
  project: PROJECT_ID,
  risk: 'physical',
  description:
    'Remotely restarts a shop device (usually a locked payment terminal). It takes a few seconds, ' +
    'cuts off any operation in progress and its result then appears in the device history. ' +
    'It does not work on an offline device and does not refill paper. Goes through the policy: it may be blocked ' +
    '(payment in progress), be left pending approval or be escalated if it has already been restarted too many times.',
  inputSchema: {
    type: 'object',
    properties: {
      deviceId: { type: 'string', description: 'Device identifier, for example hr-centro:PAY-01.' },
      reason: { type: 'string', description: 'Why it is being restarted, in one sentence.' },
    },
    required: ['deviceId', 'reason'],
  },
  scope: (input, { platform, caseId }) => deviceScope(platform, caseId, text(input?.deviceId)),
  describe: (input) => {
    const d = simulator.device(text(input?.deviceId));
    return d ? `Restart ${TYPE_LABEL[d.type]} ${d.label}` : `Restart device ${text(input?.deviceId)}`;
  },
  async handler(input, ctx) {
    const deviceId = text(input?.deviceId);
    if (!simulator.device(deviceId)) return unknownDevice(deviceId);
    return simulator.restart(deviceId, text(input?.reason) || 'No reason given', ctx.actor);
  },
};

const notifyStore: ToolDefinition<NotifyStoreInput> = {
  name: 'devices_notify_store',
  project: PROJECT_ID,
  risk: 'write_external',
  description:
    'Sends a short notice to the staff of a shop (for example, to refill paper or take payments another way ' +
    'until a technician arrives). The shop reads it: write in plain English, without jargon, and do not ' +
    'promise anything that is still pending approval.',
  inputSchema: {
    type: 'object',
    properties: {
      siteId: { type: 'string', description: 'Shop identifier, for example hr-centro.' },
      message: { type: 'string', description: 'Text of the notice, one or two sentences.' },
    },
    required: ['siteId', 'message'],
  },
  scope: (input, { platform, caseId }) => siteScope(platform, caseId, text(input?.siteId)),
  describe: (input) => {
    const message = text(input?.message);
    return `Notify the shop: “${message.length > 80 ? `${message.slice(0, 79)}…` : message}”`;
  },
  async handler(input, { platform }) {
    const siteId = text(input?.siteId);
    const message = text(input?.message);
    if (!platform.directory.site(siteId)) return unknownSite(platform, siteId);
    if (!message) return { ok: false, content: 'The notice is empty: give the message for the shop.' };

    const notice = simulator.addStoreNotice(siteId, message);
    return {
      ok: true,
      content: `Notice sent to ${platform.directory.describeScope({ siteId })}: “${message}”`,
      data: notice,
    };
  },
};

const openFieldTicket: ToolDefinition<FieldTicketInput> = {
  name: 'devices_open_field_ticket',
  project: PROJECT_ID,
  risk: 'write_external',
  description:
    'Requests a technician visit to a shop. It costs money and time: use it when the fault cannot be fixed ' +
    'remotely and points to hardware or to that shop\'s installation, not for software faults. The summary is ' +
    'for the technician: device, symptom, restarts and when, what has been ruled out and what to check or bring.',
  inputSchema: {
    type: 'object',
    properties: {
      siteId: { type: 'string', description: 'Shop identifier, for example fb-gracia.' },
      deviceId: { type: 'string', description: 'Affected device, if any, for example fb-gracia:PAY-01.' },
      summary: { type: 'string', description: 'Summary for the technician.' },
    },
    required: ['siteId', 'summary'],
  },
  scope: (input, { platform, caseId }) => {
    const deviceId = text(input?.deviceId);
    return deviceId && simulator.device(deviceId)
      ? deviceScope(platform, caseId, deviceId)
      : siteScope(platform, caseId, text(input?.siteId));
  },
  describe: (input) => {
    const d = simulator.device(text(input?.deviceId));
    return d ? `Request a technician visit for ${TYPE_LABEL[d.type]} ${d.label}` : 'Request a technician visit';
  },
  async handler(input, { platform, caseId }) {
    const siteId = text(input?.siteId);
    const deviceId = text(input?.deviceId);
    const summary = text(input?.summary);
    if (!platform.directory.site(siteId)) return unknownSite(platform, siteId);
    if (!summary) return { ok: false, content: 'The summary for the technician is missing.' };
    const d = deviceId ? simulator.device(deviceId) : undefined;
    if (deviceId && !d) return unknownDevice(deviceId);
    if (d && d.siteId !== siteId) {
      return { ok: false, content: `Device ${d.id} does not belong to shop ${siteId}.` };
    }

    const ticket = simulator.openFieldTicket({ siteId, deviceId: d?.id, summary, caseId });
    return {
      ok: true,
      content:
        `Technician visit requested (${ticket.id}) for ${d ? deviceName(platform, d) : platform.directory.describeScope({ siteId })}. ` +
        `Summary sent: ${summary}`,
      data: ticket,
    };
  },
};

const reportSuspectedBug: ToolDefinition<SuspectedBugInput> = {
  name: 'devices_report_suspected_bug',
  project: PROJECT_ID,
  risk: 'write_internal',
  description:
    'Reports to the code team a suspected software fault in the payment terminal (component ' +
    'payment-terminal). Use it only once per case, when the same symptom recurs in several shops with the ' +
    'same version and restarting only fixes it temporarily. The evidence must be concrete and verifiable ' +
    '(identifiers, times, version, literal symptom, effect of the restart). Opens a code case if none is in progress.',
  inputSchema: {
    type: 'object',
    properties: {
      symptom: { type: 'string', description: 'Observed symptom, in one or two sentences.' },
      evidence: {
        type: 'array',
        items: { type: 'string' },
        description: 'Concrete pieces of evidence, one per item.',
      },
      affectedSites: {
        type: 'array',
        items: { type: 'string' },
        description: 'Identifiers of the affected shops, for example hr-ruzafa.',
      },
      softwareVersion: { type: 'string', description: 'Software version of the affected terminals, for example 2.14.2.' },
    },
    required: ['symptom', 'evidence', 'affectedSites', 'softwareVersion'],
  },
  describe: (input) => {
    const sites = textList(input?.affectedSites).length;
    const version = text(input?.softwareVersion);
    return `Report a possible payment-terminal${version ? ` ${version}` : ''} bug (${plural(sites, 'shop', 'shops')})`;
  },
  async handler(input, { platform, caseId }) {
    const symptom = text(input?.symptom);
    const evidence = textList(input?.evidence);
    const affectedSites = unique(textList(input?.affectedSites));
    const softwareVersion = text(input?.softwareVersion);
    if (!symptom || evidence.length === 0 || affectedSites.length === 0 || !softwareVersion) {
      return {
        ok: false,
        content: 'Missing data: symptom, evidence (at least one item), affectedSites and softwareVersion are required.',
      };
    }

    const payload: SuspectedBugPayload = {
      component: 'payment-terminal',
      symptom,
      evidence,
      affectedSites,
      softwareVersion,
      sourceCaseId: caseId,
    };
    await platform.rules.emit('code.suspected_bug', payload);
    return {
      ok: true,
      content:
        `Suspected bug sent to the code team: component payment-terminal, version ${softwareVersion}, ` +
        `${plural(affectedSites.length, 'affected shop', 'affected shops')}, ${plural(evidence.length, 'piece of evidence', 'pieces of evidence')}. ` +
        'If there is no code case in progress yet, one will be opened.',
      data: payload,
    };
  },
};

export const devicesTools: ToolDefinition[] = [
  getFleetStatus,
  getDevice,
  getDeviceHistory,
  restartDevice,
  notifyStore,
  openFieldTicket,
  reportSuspectedBug,
];
