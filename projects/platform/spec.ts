/**
 * Specification of a new agent (POST /api/agent-requests) and its validation.
 * The console mirrors these limits in console/src/views/agents/spec.ts.
 */
export type HttpMethod = 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';

export interface OperationSpec {
  name: string;
  description: string;
  access: 'read' | 'write';
  money?: boolean;
  method?: HttpMethod;
  path?: string;
}

export interface ConnectionSpec {
  name: string;
  kind: 'http' | 'webhook';
  description: string;
  operations: OperationSpec[];
}

export interface AgentSpec {
  name: string;
  id?: string;
  purpose: string;
  trigger: 'manual' | 'event';
  event?: string;
  connections: ConnectionSpec[];
  context: string;
  tier: 'fast' | 'reasoning';
  budgetUsd: number;
  maxTurns: number;
  owner: string;
}

export interface SpecError {
  field: string;
  message: string;
}

export const DOMAIN_EVENTS = [
  'device.status_changed',
  'code.suspected_bug',
  'code.fix_merged',
  'invoice.batch_received',
  'ticket.received',
] as const;

export const ID_PATTERN = /^[a-z][a-z0-9-]{2,29}$/;
const METHODS: HttpMethod[] = ['GET', 'POST', 'PATCH', 'PUT', 'DELETE'];

export function slugify(name: string): string {
  const slug = name
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 30)
    .replace(/-+$/g, '');
  return /^[a-z]/.test(slug) ? slug : `agent-${slug}`.slice(0, 30).replace(/-+$/g, '');
}

/** Project id and tool prefix: the slug with underscores. */
export const projectIdOf = (id: string) => id.replace(/-/g, '_');

export function validateSpec(input: unknown): { ok: true; spec: AgentSpec } | { ok: false; errors: SpecError[] } {
  const errors: SpecError[] = [];
  const s = (input ?? {}) as Record<string, unknown>;
  const str = (field: string, value: unknown, min: number, max: number, label: string) => {
    if (typeof value !== 'string' || value.trim().length < min || value.trim().length > max) {
      errors.push({ field, message: `${label}: between ${min} and ${max} characters.` });
      return '';
    }
    return value.trim();
  };
  const name = str('name', s.name, 3, 60, 'Name');
  const purpose = str('purpose', s.purpose, 20, 4000, 'What it should do');
  const context = typeof s.context === 'string' ? s.context.trim() : '';
  if (context.length > 8000) errors.push({ field: 'context', message: 'Context: 8000 characters at most.' });
  const owner = str('owner', s.owner, 2, 60, 'Owner');

  let id = typeof s.id === 'string' && s.id.trim() ? s.id.trim() : slugify(name || 'agent');
  if (!ID_PATTERN.test(id)) errors.push({ field: 'id', message: 'Identifier: lower-case letters, numbers and hyphens; 3–30; starts with a letter.' });

  const trigger = s.trigger === 'event' ? 'event' : s.trigger === 'manual' ? 'manual' : null;
  if (!trigger) errors.push({ field: 'trigger', message: 'When it acts: manually or on an event.' });
  const event = typeof s.event === 'string' ? s.event : undefined;
  if (trigger === 'event' && !(DOMAIN_EVENTS as readonly string[]).includes(event ?? '')) {
    errors.push({ field: 'event', message: 'Choose one of the existing domain events.' });
  }

  const tier = s.tier === 'fast' || s.tier === 'reasoning' ? s.tier : null;
  if (!tier) errors.push({ field: 'tier', message: 'Model: fast or reasoning.' });
  const budgetUsd = Number(s.budgetUsd);
  if (!(budgetUsd >= 0.05 && budgetUsd <= 5)) errors.push({ field: 'budgetUsd', message: 'Budget: between US$0.05 and US$5 per case.' });
  const maxTurns = Number(s.maxTurns);
  if (!(Number.isInteger(maxTurns) && maxTurns >= 3 && maxTurns <= 25)) errors.push({ field: 'maxTurns', message: 'Turns: a whole number between 3 and 25.' });

  const connections: ConnectionSpec[] = [];
  const rawConnections = Array.isArray(s.connections) ? s.connections : [];
  if (rawConnections.length > 6) errors.push({ field: 'connections', message: '6 connections at most.' });
  rawConnections.slice(0, 6).forEach((c: any, i: number) => {
    const base = `connections[${i}]`;
    const cname = str(`${base}.name`, c?.name, 2, 40, 'Connection name');
    const kind = c?.kind === 'webhook' ? 'webhook' : c?.kind === 'http' ? 'http' : null;
    if (!kind) errors.push({ field: `${base}.kind`, message: 'Type: HTTP API or webhook.' });
    const cdesc = typeof c?.description === 'string' ? c.description.trim() : '';
    if (cdesc.length > 300) errors.push({ field: `${base}.description`, message: '300 characters at most.' });
    const ops = Array.isArray(c?.operations) ? c.operations : [];
    if (ops.length < 1 || ops.length > 8) errors.push({ field: `${base}.operations`, message: 'Between 1 and 8 operations.' });
    const operations: OperationSpec[] = ops.slice(0, 8).map((o: any, j: number) => {
      const ob = `${base}.operations[${j}]`;
      const oname = str(`${ob}.name`, o?.name, 3, 60, 'Operation name');
      const odesc = typeof o?.description === 'string' ? o.description.trim() : '';
      if (odesc.length > 300) errors.push({ field: `${ob}.description`, message: '300 characters at most.' });
      const access = o?.access === 'write' ? 'write' : o?.access === 'read' ? 'read' : null;
      if (!access) errors.push({ field: `${ob}.access`, message: 'Read or write.' });
      if (o?.method !== undefined && !METHODS.includes(o.method)) errors.push({ field: `${ob}.method`, message: 'Invalid method.' });
      if (o?.path !== undefined && (typeof o.path !== 'string' || !/^\/[A-Za-z0-9/_{}\-.]{0,120}$/.test(o.path))) {
        errors.push({ field: `${ob}.path`, message: 'A relative path starting with /, with no spaces.' });
      }
      return { name: oname, description: odesc, access: access ?? 'read', money: o?.money === true, method: o?.method, path: o?.path };
    });
    connections.push({ name: cname, kind: kind ?? 'http', description: cdesc, operations });
  });

  if (errors.length) return { ok: false, errors };
  return {
    ok: true,
    spec: { name, id, purpose, trigger: trigger!, event: trigger === 'event' ? event : undefined, connections, context, tier: tier!, budgetUsd, maxTurns, owner },
  };
}
