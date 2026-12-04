/**
 * Simulator of the in-shop devices.
 *
 * For each shop in the directory: a payment terminal (PAY-01), a printer (PRN-01) and a router
 * (RTR-01). Every status change emits `device.status_changed` (consumed by the rules) and notifies
 * the console with `projects.changed('devices')`. State is saved with `store.setValue('devices')`.
 */
import type { Actor, PlatformApi, Site, ToolResult } from '../../platform/contracts.ts';

export type DeviceType = 'payment_terminal' | 'printer' | 'router';
export type DeviceStatus = 'ok' | 'locked' | 'offline' | 'paper_out' | 'restarting';
/** Symptom with which a payment terminal locks. The wave rule groups locks by symptom. */
export type LockCause = 'payment_timeout' | 'card_reader_fault' | 'screen_frozen';

export interface Device {
  id: string;
  siteId: string;
  clientId: string;
  type: DeviceType;
  label: string;
  model: string;
  softwareVersion: string;
  status: DeviceStatus;
  transactionInFlight: boolean;
  /** Timestamps (ISO) of each remote restart. */
  restarts: string[];
  /** Hidden truth of the simulator: the fault comes back after a restart. Never shown to the model. */
  sticky: boolean;
  /** Last lock symptom recorded. */
  lockCause?: LockCause;
}

export interface HistoryEntry {
  at: string;
  deviceId: string;
  siteId: string;
  clientId: string;
  deviceType: DeviceType;
  kind: 'status' | 'restart' | 'update';
  from?: DeviceStatus;
  to?: DeviceStatus;
  cause?: LockCause;
  softwareVersion: string;
  /** Readable sentence: "operational → locked: Screen frozen". */
  detail: string;
}

export interface StoreNotice {
  at: string;
  siteId: string;
  message: string;
}

export interface FieldTicket {
  id: string;
  at: string;
  siteId: string;
  deviceId?: string;
  summary: string;
  caseId?: string;
}

interface DevicesState {
  devices: Device[];
  history: HistoryEntry[];
  storeNotices: StoreNotice[];
  fieldTickets: FieldTicket[];
  ambient: boolean;
  nextTicketNumber: number;
}

/** Payload de `device.status_changed` (docs/CONTRACTS.md § 5). */
export interface DeviceStatusChanged {
  deviceId: string;
  siteId: string;
  clientId: string;
  deviceType: DeviceType;
  from: DeviceStatus;
  to: DeviceStatus;
  softwareVersion: string;
}

/** What the console's Devices view renders (`GET /api/projects/devices`). */
export interface DevicesSnapshot {
  ambient: boolean;
  clients: { id: string; name: string }[];
  sites: {
    id: string;
    name: string;
    city: string;
    clientId: string;
    clientName: string;
    open: string;
    close: string;
    devices: {
      id: string;
      type: DeviceType;
      label: string;
      model: string;
      softwareVersion: string;
      status: DeviceStatus;
      transactionInFlight: boolean;
      restartsLastHour: number;
      lastRestartAt?: string;
    }[];
  }[];
  storeNotices: StoreNotice[];
  fieldTickets: { id: string; at: string; siteId: string; deviceId?: string; summary: string }[];
}

export const PROJECT_ID = 'devices';
export const INITIAL_TERMINAL_VERSION = '2.14.2';
export const HOUR_MS = 60 * 60 * 1000;
/** Window within which several payment terminal locks count as a wave. */
export const WAVE_WINDOW_MS = 2 * 60 * 1000;
/** With this many restarts in the last hour, the policy stops allowing more. */
export const MAX_RESTARTS_PER_HOUR = 3;

const HISTORY_LIMIT = 400;
const LIST_LIMIT = 50;

export const TYPE_LABEL: Record<DeviceType, string> = {
  payment_terminal: 'payment terminal',
  printer: 'printer',
  router: 'router',
};

export const STATUS_LABEL: Record<DeviceStatus, string> = {
  ok: 'operational',
  locked: 'locked',
  offline: 'offline',
  paper_out: 'out of paper',
  restarting: 'restarting',
};

export const CAUSE_LABEL: Record<LockCause, string> = {
  payment_timeout: 'Terminal busy after a payment timeout',
  card_reader_fault: 'Card reader not responding at start-up',
  screen_frozen: 'Screen frozen',
};

const ACTOR_LABEL: Record<Actor, string> = { rule: 'a rule', agent: 'the agent', human: 'a person' };

const BLUEPRINTS: { type: DeviceType; label: string; model: string; softwareVersion: string }[] = [
  { type: 'payment_terminal', label: 'PAY-01', model: 'POS-Pay M5', softwareVersion: INITIAL_TERMINAL_VERSION },
  { type: 'printer', label: 'PRN-01', model: 'ThermoPrint 80', softwareVersion: '1.8.0' },
  { type: 'router', label: 'RTR-01', model: 'NetBox 4G', softwareVersion: '5.2.1' },
];

export function unique<T>(items: T[]): T[] {
  return [...new Set(items)];
}

/** "10:02:13" in Spanish local time. */
export function formatTime(iso: string): string {
  return new Date(iso).toLocaleTimeString('en-GB', { timeZone: 'Europe/Madrid', hour12: false });
}

/** Is the shop open now? Opening hours as "HH:MM" in Spanish local time. */
export function isStoreOpen(site: Pick<Site, 'open' | 'close'>, now = new Date()): boolean {
  const hm = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/Madrid',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(now);
  return hm >= site.open && hm < site.close;
}

/** "Panaderías Horno Real · Centro" (customer · shop) */
export function deviceWhere(platform: PlatformApi, d: Device): string {
  return platform.directory.describeScope({ clientId: d.clientId, siteId: d.siteId });
}

/** "payment terminal PAY-01 · Panaderías Horno Real · Centro" */
export function deviceName(platform: PlatformApi, d: Device): string {
  return `${TYPE_LABEL[d.type]} ${d.label} · ${deviceWhere(platform, d)}`;
}

function buildInitialState(platform: PlatformApi): DevicesState {
  const devices: Device[] = [];
  for (const client of platform.directory.clients()) {
    for (const site of client.sites) {
      for (const bp of BLUEPRINTS) {
        devices.push({
          id: `${site.id}:${bp.label}`,
          siteId: site.id,
          clientId: client.id,
          type: bp.type,
          label: bp.label,
          model: bp.model,
          softwareVersion: bp.softwareVersion,
          status: 'ok',
          transactionInFlight: false,
          restarts: [],
          sticky: false,
        });
      }
    }
  }
  return { devices, history: [], storeNotices: [], fieldTickets: [], ambient: false, nextTicketNumber: 1001 };
}

/** Reuses the saved state only if it matches the current directory. */
function restoreState(saved: DevicesState | undefined, fresh: DevicesState): DevicesState | undefined {
  if (!saved || !Array.isArray(saved.devices)) return undefined;
  const ids = new Set(saved.devices.map((d) => d?.id));
  if (ids.size !== fresh.devices.length || !fresh.devices.every((d) => ids.has(d.id))) return undefined;
  return {
    devices: saved.devices.map((d) => ({ ...d, restarts: Array.isArray(d.restarts) ? d.restarts : [] })),
    history: Array.isArray(saved.history) ? saved.history : [],
    storeNotices: Array.isArray(saved.storeNotices) ? saved.storeNotices : [],
    fieldTickets: Array.isArray(saved.fieldTickets) ? saved.fieldTickets : [],
    ambient: Boolean(saved.ambient),
    nextTicketNumber: Number(saved.nextTicketNumber) || 1001,
  };
}

function pick<T>(items: T[]): T {
  return items[Math.floor(Math.random() * items.length)];
}

function shuffle<T>(items: T[]): T[] {
  return [...items].sort(() => Math.random() - 0.5);
}

export class FleetSimulator {
  private platform: PlatformApi | undefined;
  private state: DevicesState = { devices: [], history: [], storeNotices: [], fieldTickets: [], ambient: false, nextTicketNumber: 1001 };
  private readonly timers = new Set<ReturnType<typeof setTimeout>>();
  private ambientTimer: ReturnType<typeof setTimeout> | undefined;
  /** Changes on every stop/reset: invalidates timers and callbacks from a previous state. */
  private generation = 0;

  attach(platform: PlatformApi): void {
    this.platform = platform;
  }

  private get api(): PlatformApi {
    if (!this.platform) throw new Error('The device simulator is not connected to the platform');
    return this.platform;
  }

  // ── Lifecycle ────────────────────────────────────────────

  /** Restores the saved state (or creates the devices) and resumes whatever was in progress. */
  load(): void {
    const fresh = buildInitialState(this.api);
    this.state = restoreState(this.api.store.getValue<DevicesState>(PROJECT_ID), fresh) ?? fresh;
    this.save();
    for (const d of this.state.devices) {
      if (d.status === 'restarting') this.scheduleRestartEnd(d.id);
    }
    if (this.state.ambient) this.startAmbient();
  }

  /** Freshly installed fleet: everything operational, no history and no background activity. */
  resetState(): void {
    this.stop();
    this.state = buildInitialState(this.api);
    this.save();
  }

  /** Stops all timers (restarts in progress, paper refills, background activity). */
  stop(): void {
    this.generation++;
    for (const handle of this.timers) clearTimeout(handle);
    this.timers.clear();
    if (this.ambientTimer) clearTimeout(this.ambientTimer);
    this.ambientTimer = undefined;
  }

  // ── Queries ──────────────────────────────────────────────

  devices(): Device[] {
    return this.state.devices;
  }

  device(id: string): Device | undefined {
    return this.state.devices.find((d) => d.id === id);
  }

  siteDevices(siteId: string): Device[] {
    return this.state.devices.filter((d) => d.siteId === siteId);
  }

  restartsLastHour(d: Device, now = Date.now()): number {
    return d.restarts.filter((at) => now - Date.parse(at) < HOUR_MS).length;
  }

  /** Latest events of the device, in chronological order. */
  historyOf(deviceId: string, limit = 20): HistoryEntry[] {
    return this.state.history.filter((e) => e.deviceId === deviceId).slice(-limit);
  }

  /** Locks, outages and paper shortages within the window, in chronological order. */
  incidents(windowMs: number): HistoryEntry[] {
    const since = Date.now() - windowMs;
    return this.state.history.filter(
      (e) =>
        e.kind === 'status' &&
        (e.to === 'locked' || e.to === 'offline' || e.to === 'paper_out') &&
        Date.parse(e.at) >= since,
    );
  }

  /** Payment terminal locks within the window (optionally for one symptom), in chronological order. */
  recentLocks(windowMs: number, cause?: LockCause): HistoryEntry[] {
    const since = Date.now() - windowMs;
    return this.state.history.filter(
      (e) =>
        e.kind === 'status' &&
        e.deviceType === 'payment_terminal' &&
        e.to === 'locked' &&
        Date.parse(e.at) >= since &&
        (!cause || e.cause === cause),
    );
  }

  isAmbient(): boolean {
    return this.state.ambient;
  }

  snapshot(): DevicesSnapshot {
    const clients = this.api.directory.clients();
    return {
      ambient: this.state.ambient,
      clients: clients.map((c) => ({ id: c.id, name: c.name })),
      sites: clients.flatMap((client) =>
        client.sites.map((site) => ({
          id: site.id,
          name: site.name,
          city: site.city,
          clientId: client.id,
          clientName: client.name,
          open: site.open,
          close: site.close,
          devices: this.siteDevices(site.id).map((d) => ({
            id: d.id,
            type: d.type,
            label: d.label,
            model: d.model,
            softwareVersion: d.softwareVersion,
            status: d.status,
            transactionInFlight: d.transactionInFlight,
            restartsLastHour: this.restartsLastHour(d),
            lastRestartAt: d.restarts.at(-1),
          })),
        })),
      ),
      storeNotices: [...this.state.storeNotices].reverse().slice(0, 20),
      fieldTickets: [...this.state.fieldTickets]
        .reverse()
        .slice(0, 20)
        .map(({ id, at, siteId, deviceId, summary }) => ({ id, at, siteId, deviceId, summary })),
    };
  }

  // ── Mutations ────────────────────────────────────────────

  /** Prepares a device for a scenario (emits no events). */
  configure(deviceId: string, patch: { sticky?: boolean; transactionInFlight?: boolean }): void {
    const d = this.device(deviceId);
    if (!d) return;
    Object.assign(d, patch);
    this.save();
  }

  /** The payment terminal locks with a specific symptom. */
  async lock(deviceId: string, cause: LockCause): Promise<void> {
    const d = this.device(deviceId);
    if (!d || d.status === 'locked') return;
    await this.changeStatus(d, 'locked', {
      cause,
      detail: `${STATUS_LABEL[d.status]} → locked: ${CAUSE_LABEL[cause]}`,
    });
  }

  /** The printer runs out of paper. */
  async paperOut(deviceId: string): Promise<void> {
    const d = this.device(deviceId);
    if (!d || d.type !== 'printer' || d.status === 'paper_out') return;
    await this.changeStatus(d, 'paper_out', { detail: `${STATUS_LABEL[d.status]} → out of paper` });
  }

  /**
   * Starts a remote restart: `restarting` and, after a moment, `ok`
   * (or `locked` again if the fault is persistent).
   */
  async restart(deviceId: string, reason: string, by: Actor): Promise<ToolResult> {
    const d = this.device(deviceId);
    if (!d) {
      return { ok: false, content: `Device “${deviceId}” does not exist.` };
    }
    const name = deviceName(this.api, d);
    if (d.status === 'restarting') {
      return { ok: false, content: `The ${name} is already restarting. Wait for it to finish before trying again.` };
    }
    if (d.status === 'offline') {
      return { ok: false, content: `The ${name} is offline: it cannot be restarted remotely.` };
    }
    if (d.status === 'paper_out') {
      return { ok: false, content: `The ${name} is out of paper: restarting it will not fix that. The shop needs to be notified.` };
    }

    const at = new Date().toISOString();
    const from = d.status;
    d.restarts = [...d.restarts, at].slice(-20);
    await this.changeStatus(d, 'restarting', {
      kind: 'restart',
      detail: `Remote restart requested by ${ACTOR_LABEL[by]} (${STATUS_LABEL[from]} → restarting). Reason: ${reason}`,
    });
    this.scheduleRestartEnd(d.id);

    const restartsLastHour = this.restartsLastHour(d);
    return {
      ok: true,
      content:
        `Restart started on the ${name}. It takes a few seconds; the result will appear in the device history. ` +
        `Restarts in the last hour: ${restartsLastHour}.`,
      data: { deviceId: d.id, status: d.status, restartsLastHour, restartedAt: at },
    };
  }

  /** Notice to the shop (simulated). The shop reacts: if it has a printer out of paper, it refills it. */
  addStoreNotice(siteId: string, message: string): StoreNotice {
    const notice: StoreNotice = { at: new Date().toISOString(), siteId, message };
    this.state.storeNotices = [...this.state.storeNotices, notice].slice(-LIST_LIMIT);
    this.save();

    for (const printer of this.siteDevices(siteId).filter((d) => d.status === 'paper_out')) {
      this.schedule(this.api.fast ? 5 : 5000, async () => {
        const current = this.device(printer.id);
        if (current?.status !== 'paper_out') return;
        await this.changeStatus(current, 'ok', { detail: 'out of paper → operational: the shop refilled the paper after the notice' });
      });
    }
    return notice;
  }

  /** Technician visit (simulated). */
  openFieldTicket(input: { siteId: string; deviceId?: string; summary: string; caseId?: string }): FieldTicket {
    const ticket: FieldTicket = {
      id: `FT-${this.state.nextTicketNumber++}`,
      at: new Date().toISOString(),
      siteId: input.siteId,
      deviceId: input.deviceId,
      summary: input.summary,
      caseId: input.caseId,
    };
    this.state.fieldTickets = [...this.state.fieldTickets, ticket].slice(-LIST_LIMIT);
    this.save();
    return ticket;
  }

  /** Deploys a version to all payment terminals; the persistent fault disappears. Returns how many change. */
  deployVersion(newVersion: string): number {
    const at = new Date().toISOString();
    let changed = 0;
    for (const d of this.state.devices) {
      if (d.type !== 'payment_terminal') continue;
      d.sticky = false;
      if (d.softwareVersion === newVersion) continue;
      this.pushHistory({
        at,
        deviceId: d.id,
        siteId: d.siteId,
        clientId: d.clientId,
        deviceType: d.type,
        kind: 'update',
        softwareVersion: newVersion,
        detail: `Software update ${d.softwareVersion} → ${newVersion}`,
      });
      d.softwareVersion = newVersion;
      changed++;
    }
    this.save();
    return changed;
  }

  /** Switches background activity on or off (a minor incident every ~20 s). */
  setAmbient(on: boolean): void {
    this.state.ambient = on;
    if (on) this.startAmbient();
    else if (this.ambientTimer) {
      clearTimeout(this.ambientTimer);
      this.ambientTimer = undefined;
    }
    this.save();
  }

  // ── Internal ─────────────────────────────────────────────

  private save(): void {
    this.api.store.setValue(PROJECT_ID, this.state);
    this.api.projects.changed(PROJECT_ID);
  }

  private pushHistory(entry: HistoryEntry): void {
    this.state.history.push(entry);
    if (this.state.history.length > HISTORY_LIMIT) {
      this.state.history.splice(0, this.state.history.length - HISTORY_LIMIT);
    }
  }

  private async changeStatus(
    d: Device,
    to: DeviceStatus,
    entry: { kind?: 'status' | 'restart'; cause?: LockCause; detail: string },
  ): Promise<void> {
    const from = d.status;
    if (from === to) return;
    d.status = to;
    if (to === 'locked' && entry.cause) d.lockCause = entry.cause;
    this.pushHistory({
      at: new Date().toISOString(),
      deviceId: d.id,
      siteId: d.siteId,
      clientId: d.clientId,
      deviceType: d.type,
      kind: entry.kind ?? 'status',
      from,
      to,
      cause: entry.cause,
      softwareVersion: d.softwareVersion,
      detail: entry.detail,
    });
    this.save();

    const payload: DeviceStatusChanged = {
      deviceId: d.id,
      siteId: d.siteId,
      clientId: d.clientId,
      deviceType: d.type,
      from,
      to,
      softwareVersion: d.softwareVersion,
    };
    await this.api.rules.emit('device.status_changed', payload);
  }

  private schedule(ms: number, fn: () => Promise<void>): void {
    const generation = this.generation;
    const handle = setTimeout(() => {
      this.timers.delete(handle);
      if (generation !== this.generation) return;
      fn().catch((err) => console.error('[devices] Error in a simulator timer:', err));
    }, ms);
    this.timers.add(handle);
  }

  private scheduleRestartEnd(deviceId: string): void {
    this.schedule(this.api.fast ? 5 : 1500, async () => {
      const d = this.device(deviceId);
      if (d?.status !== 'restarting') return;
      if (d.sticky) {
        const cause = d.lockCause ?? 'screen_frozen';
        await this.changeStatus(d, 'locked', {
          cause,
          detail: `restarting → locked: the fault comes back after the restart (${CAUSE_LABEL[cause]})`,
        });
      } else {
        await this.changeStatus(d, 'ok', { detail: 'restarting → operational: restart completed' });
      }
    });
  }

  private startAmbient(): void {
    if (this.ambientTimer) clearTimeout(this.ambientTimer);
    const generation = this.generation;
    const delay = this.api.fast ? 20 : 15_000 + Math.random() * 10_000;
    this.ambientTimer = setTimeout(async () => {
      this.ambientTimer = undefined;
      if (generation !== this.generation || !this.state.ambient) return;
      try {
        await this.ambientTick();
      } catch (err) {
        console.error('[devices] Error in background activity:', err);
      }
      if (generation === this.generation && this.state.ambient) this.startAmbient();
    }, delay);
  }

  /**
   * A minor incident that the rules resolve on their own: paper or a simple lock.
   * It never causes a wave (at most one lock per window) nor leaves approvals queued.
   */
  private async ambientTick(): Promise<void> {
    const platform = this.api;
    const free = this.state.devices.filter(
      (d) => d.status === 'ok' && !platform.cases.findOpen((c) => c.project === PROJECT_ID && c.data.deviceId === d.id),
    );

    if (this.recentLocks(WAVE_WINDOW_MS).length === 0 && Math.random() < 0.4) {
      for (const d of shuffle(free.filter((x) => x.type === 'payment_terminal'))) {
        const evaluation = await platform.policy.evaluate(
          'devices_restart_device',
          { deviceId: d.id, reason: 'Background activity' },
          { clientId: d.clientId, siteId: d.siteId, deviceId: d.id },
          '',
        );
        if (evaluation.decision === 'auto' || evaluation.decision === 'notify') {
          await this.lock(d.id, 'screen_frozen');
          return;
        }
      }
    }

    const printers = free.filter((d) => d.type === 'printer');
    if (printers.length > 0) await this.paperOut(pick(printers).id);
  }
}

/** One simulator per process: the demo registers the project only once. */
export const simulator = new FleetSimulator();
