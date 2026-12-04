/**
 * Specification of a new agent in the console: limits, validation, derived identifier,
 * environment variables and the dial level each operation will have. Replicates the limits of
 * `projects/platform/spec.ts` (the server is the source of truth: its errors are shown the same way).
 */
import type { AutonomyLevel } from '../../../../platform/contracts.ts';
import type {
  AgentSpec,
  ConnectionKind,
  ConnectionSpec,
  HttpMethod,
  OperationSpec,
  SpecError,
} from '../project/types.ts';

export const LIMITS = {
  name: { min: 3, max: 60 },
  purpose: { min: 20, max: 4000 },
  context: { max: 8000 },
  connections: { max: 6 },
  connectionName: { min: 2, max: 40 },
  connectionDescription: { max: 300 },
  operations: { min: 1, max: 8 },
  operationName: { max: 60 },
  operationDescription: { max: 300 },
  budgetUsd: { min: 0.05, max: 5 },
  maxTurns: { min: 3, max: 25 },
  owner: { min: 2, max: 60 },
} as const;

export const ID_PATTERN = /^[a-z][a-z0-9-]{2,29}$/;

/** Domain events that can wake an agent (docs/CONTRACTS.md § 5). */
export const DOMAIN_EVENTS: readonly { id: string; label: string }[] = [
  { id: 'device.status_changed', label: 'A device changes status' },
  { id: 'code.suspected_bug', label: 'A bug in the code is suspected' },
  { id: 'code.fix_merged', label: 'A code fix is merged' },
  { id: 'invoice.batch_received', label: 'A batch of invoices arrives' },
  { id: 'ticket.received', label: 'A support ticket arrives' },
];

export const CONNECTION_KIND_LABEL: Record<ConnectionKind, string> = {
  http: 'HTTP API',
  webhook: 'Notification webhook',
};

export const HTTP_METHODS: readonly HttpMethod[] = ['GET', 'POST', 'PATCH', 'PUT', 'DELETE'];

export function eventLabel(id: string | undefined): string {
  return DOMAIN_EVENTS.find((e) => e.id === id)?.label ?? id ?? '';
}

// ── Identifier ─────────────────────────────────────────

function stripAccents(text: string): string {
  return text.normalize('NFD').replace(/\p{M}/gu, '');
}

/** "Waste control" → "waste-control" (starts with a letter, 30 characters at most). */
export function slugify(text: string): string {
  return stripAccents(text)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^[^a-z]+/, '')
    .slice(0, 30)
    .replace(/-+$/, '');
}

/** The identifier the agent will have: the typed one or, failing that, the one derived from the name. */
export function resolvedId(spec: Pick<AgentSpec, 'id' | 'name'>): string {
  return spec.id?.trim() || slugify(spec.name);
}

/** Two identifiers clash if they match or give the same tool prefix. */
function sameId(a: string, b: string): boolean {
  return a.replace(/-/g, '_') === b.replace(/-/g, '_');
}

/** The identifier already in use that `id` clashes with, if any. */
export function findClash(id: string, reserved: Iterable<string>): string | undefined {
  for (const taken of reserved) if (sameId(taken, id)) return taken;
  return undefined;
}

export function clashMessage(taken: string): string {
  return `There is already an agent, project or request with the identifier ‘${taken}’.`;
}

// ── Connections ────────────────────────────────────────────

/** "Bakehouse ERP" → "BAKEHOUSE_ERP" */
export function envPrefix(connectionName: string): string {
  return stripAccents(connectionName)
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

/** Environment variables the PR will add to `.env.example` for a connection. */
export function envVarsFor(connection: Pick<ConnectionSpec, 'name' | 'kind'>): string[] {
  const prefix = envPrefix(connection.name);
  if (!prefix) return [];
  return connection.kind === 'webhook' ? [`${prefix}_WEBHOOK_URL`] : [`${prefix}_API_URL`, `${prefix}_API_TOKEN`];
}

/** Dial ceiling: reads are done on its own; writing, notifying by webhook or moving money asks first. */
export function operationLevel(
  operation: Pick<OperationSpec, 'access' | 'money'>,
  kind: ConnectionKind = 'http',
): AutonomyLevel {
  return kind === 'webhook' || operation.access === 'write' || operation.money ? 'approve' : 'auto';
}

/**
 * A webhook only sends: its operations are writes and have no method or path (the connector
 * POSTs to the configured URL). Applied when the connection type changes.
 */
export function adaptToKind(connection: ConnectionSpec): void {
  if (connection.kind !== 'webhook') return;
  for (const op of connection.operations) {
    op.access = 'write';
    op.method = undefined;
    op.path = '';
  }
}

/** Operation name normalised as part of the tool name (`a-z0-9_`). */
function toolPart(name: string): string {
  return stripAccents(name)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

/** Path relative to the base URL, as the connector accepts it: starts with /, no ?, #, spaces, // or `..`. */
const PATH_FORBIDDEN = /[?#\s]|\.\.|\/\//;

export function newOperation(): OperationSpec {
  return { name: '', description: '', access: 'read', money: false, path: '' };
}

export function newConnection(): ConnectionSpec {
  return { name: '', kind: 'http', description: '', operations: [newOperation()] };
}

// ── Drafts ────────────────────────────────────────────

export function emptySpec(): AgentSpec {
  return {
    name: '',
    id: '',
    purpose: '',
    trigger: 'manual',
    event: '',
    connections: [],
    context: '',
    tier: 'fast',
    budgetUsd: 0.2,
    maxTurns: 10,
    owner: '',
  };
}

/** Sample request for bakeries. If its identifier is already taken, uses the next free one. */
export function exampleSpec(reserved: Iterable<string> = []): AgentSpec {
  const taken = [...reserved];
  let id = 'waste-control';
  for (let n = 2; findClash(id, taken); n++) id = `waste-control-${n}`;
  return {
    name: 'Waste control',
    id: id === 'waste-control' ? '' : id,
    purpose:
      'Every morning, review the bread and pastry waste that the shops recorded the day before. ' +
      'Compare what was baked with what was sold per shop and product, and detect deviations of more than 15% ' +
      'from the average of the last four weeks. For each deviation, propose adjusting the next day\'s frozen ' +
      'dough order and tell the shop manager why. If the adjustment exceeds ' +
      '€200 or affects more than three shops of the same customer, leave it ready for ' +
      'the production manager to approve.',
    trigger: 'manual',
    event: '',
    connections: [
      {
        name: 'Bakehouse ERP',
        kind: 'http',
        description: 'Production, sales per shop and frozen dough orders.',
        operations: [
          {
            name: 'get_sales',
            description: 'Sales for one day per shop and product.',
            access: 'read',
            money: false,
            method: 'GET',
            path: '/sales',
          },
          {
            name: 'get_waste',
            description: 'Recorded waste per shop and product.',
            access: 'read',
            money: false,
            method: 'GET',
            path: '/waste',
          },
          {
            name: 'adjust_order',
            description: 'Changes the quantity of a product in the next day\'s dough order.',
            access: 'write',
            money: true,
            method: 'PATCH',
            path: '/orders/{id}',
          },
        ],
      },
      {
        name: 'Shop alerts',
        kind: 'webhook',
        description: 'Short message to the shop manager\'s mobile.',
        operations: [
          {
            name: 'alert_manager',
            description: 'Sends an alert with the deviation and the proposed adjustment.',
            access: 'write',
            money: false,
            path: '',
          },
        ],
      },
    ],
    context:
      'Shops cash up at 21:00 and record waste before 22:00. The frozen dough order ' +
      'closes at 06:00: if there is not enough time, propose nothing and note it in the case.\n' +
      'Do not cut a product\'s order by more than 30% from one day to the next, and do not adjust it on public ' +
      'holidays or during seasonal campaigns (Epiphany, Easter).\n' +
      'Tone of the alerts: short, specific and informal; managers read them on their phones between bakes.',
    tier: 'reasoning',
    budgetUsd: 0.5,
    maxTurns: 12,
    owner: 'Production',
  };
}

/** Clean copy to send: no stray spaces or empty fields. */
export function toPayload(spec: AgentSpec): AgentSpec {
  const id = spec.id?.trim();
  return {
    name: spec.name.trim(),
    ...(id ? { id } : {}),
    purpose: spec.purpose.trim(),
    trigger: spec.trigger,
    ...(spec.trigger === 'event' && spec.event ? { event: spec.event } : {}),
    connections: spec.connections.map((c) => ({
      name: c.name.trim(),
      kind: c.kind,
      description: c.description.trim(),
      operations: c.operations.map((o) => {
        const http = c.kind === 'http';
        const path = http ? o.path?.trim() : undefined;
        return {
          name: o.name.trim(),
          description: o.description.trim(),
          access: http ? o.access : ('write' as const),
          ...(o.money ? { money: true } : {}),
          ...(http && o.method ? { method: o.method } : {}),
          ...(path ? { path } : {}),
        };
      }),
    })),
    context: spec.context.trim(),
    tier: spec.tier,
    budgetUsd: Number(spec.budgetUsd),
    maxTurns: Number(spec.maxTurns),
    owner: spec.owner.trim(),
  };
}

// ── Validation ────────────────────────────────────────────

/** `connections[0].operations[1].name` → `connections.0.operations.1.name` */
export function fieldKey(field: string): string {
  return field.replace(/\[(\d+)\]/g, '.$1').replace(/^\./, '');
}

const KNOWN_FIELDS = [
  /^(name|id|purpose|trigger|event|context|tier|budgetUsd|maxTurns|owner|connections)$/,
  /^connections\.\d+\.(name|kind|description|operations)$/,
  /^connections\.\d+\.operations\.\d+\.(name|description|access|money|method|path)$/,
];

/** Whether the form shows the error next to its field; if not, it goes to the general list. */
export function isKnownField(key: string): boolean {
  return KNOWN_FIELDS.some((re) => re.test(key));
}

function length(value: string | undefined): number {
  return (value ?? '').trim().length;
}

function between(value: string | undefined, min: number, max: number): boolean {
  const n = length(value);
  return n >= min && n <= max;
}

const usd = (n: number) => n.toLocaleString('en-GB', { minimumFractionDigits: 2 });

/**
 * Validates against the contract limits. Returns errors with the field's canonical key
 * (`connections.0.name`). `reserved`: identifiers of agents, projects and requests in progress.
 */
export function validateSpec(spec: AgentSpec, reserved: Iterable<string> = []): SpecError[] {
  const errors: SpecError[] = [];
  const add = (field: string, message: string) => errors.push({ field, message });

  if (!between(spec.name, LIMITS.name.min, LIMITS.name.max)) {
    add('name', `Enter a name of ${LIMITS.name.min} to ${LIMITS.name.max} characters.`);
  }

  const id = resolvedId(spec);
  if (spec.id?.trim()) {
    if (!ID_PATTERN.test(id)) add('id', 'Lower-case letters, numbers and hyphens; starts with a letter; 3 to 30 characters.');
  } else if (length(spec.name) >= LIMITS.name.min && !ID_PATTERN.test(id)) {
    add('id', 'No identifier can be derived from the name: enter one under Settings.');
  }
  if (ID_PATTERN.test(id)) {
    const clash = findClash(id, reserved);
    if (clash) add('id', clashMessage(clash));
  }

  const purpose = length(spec.purpose);
  if (purpose < LIMITS.purpose.min) {
    add('purpose', `Add a bit more detail: at least ${LIMITS.purpose.min} characters.`);
  } else if (purpose > LIMITS.purpose.max) {
    add('purpose', `At most ${LIMITS.purpose.max.toLocaleString('en-GB')} characters.`);
  }

  if (spec.trigger === 'event' && !DOMAIN_EVENTS.some((e) => e.id === spec.event)) {
    add('event', 'Choose the event that starts it.');
  }

  if (spec.connections.length > LIMITS.connections.max) {
    add('connections', `At most ${LIMITS.connections.max} connections.`);
  }
  const prefixes = new Set<string>();
  /** Operations end up as `<project>_<operation>` tools: they cannot be repeated. */
  const operationNames = new Set<string>();
  spec.connections.forEach((c, i) => {
    const base = `connections.${i}`;
    if (!between(c.name, LIMITS.connectionName.min, LIMITS.connectionName.max)) {
      add(`${base}.name`, `${LIMITS.connectionName.min} to ${LIMITS.connectionName.max} characters.`);
    } else {
      // The name gives the prefix of its environment variables (BAKEHOUSE_ERP_API_URL).
      const prefix = envPrefix(c.name);
      if (!prefix) add(`${base}.name`, 'Use letters or numbers.');
      else if (!/^[A-Z]/.test(prefix)) add(`${base}.name`, 'Start with a letter: it names its environment variables.');
      else if (prefixes.has(prefix)) add(`${base}.name`, 'There is already another connection with this name.');
      else prefixes.add(prefix);
    }
    if (length(c.description) > LIMITS.connectionDescription.max) {
      add(`${base}.description`, `At most ${LIMITS.connectionDescription.max} characters.`);
    }
    if (c.operations.length < LIMITS.operations.min) {
      add(`${base}.operations`, 'Add at least one operation.');
    } else if (c.operations.length > LIMITS.operations.max) {
      add(`${base}.operations`, `At most ${LIMITS.operations.max} operations.`);
    }
    c.operations.forEach((o, j) => {
      const op = `${base}.operations.${j}`;
      const part = toolPart(o.name);
      if (!length(o.name)) add(`${op}.name`, 'Give it a name.');
      else if (length(o.name) > LIMITS.operationName.max) add(`${op}.name`, `At most ${LIMITS.operationName.max} characters.`);
      else if (!part) add(`${op}.name`, 'Use letters or numbers.');
      else if (operationNames.has(part)) add(`${op}.name`, 'There is already another operation with this name.');
      else operationNames.add(part);
      if (length(o.description) > LIMITS.operationDescription.max) {
        add(`${op}.description`, `At most ${LIMITS.operationDescription.max} characters.`);
      }
      if (c.kind !== 'http') return; // A webhook has no method or path.
      if (o.method && o.access === 'read' && !o.money && o.method !== 'GET') {
        add(`${op}.method`, 'Read: GET only.');
      }
      const path = o.path?.trim();
      if (path && (!path.startsWith('/') || PATH_FORBIDDEN.test(path))) {
        add(`${op}.path`, 'Start with ‘/’, with no ?, #, spaces, ‘//’ or ‘..’.');
      }
    });
  });

  if (length(spec.context) > LIMITS.context.max) {
    add('context', `At most ${LIMITS.context.max.toLocaleString('en-GB')} characters.`);
  }

  const budget = Number(spec.budgetUsd);
  if (typeof spec.budgetUsd !== 'number' || !Number.isFinite(budget) || budget < LIMITS.budgetUsd.min || budget > LIMITS.budgetUsd.max) {
    add('budgetUsd', `Between US$${usd(LIMITS.budgetUsd.min)} and US$${usd(LIMITS.budgetUsd.max)}.`);
  }
  const turns = Number(spec.maxTurns);
  if (typeof spec.maxTurns !== 'number' || !Number.isInteger(turns) || turns < LIMITS.maxTurns.min || turns > LIMITS.maxTurns.max) {
    add('maxTurns', `A whole number from ${LIMITS.maxTurns.min} to ${LIMITS.maxTurns.max}.`);
  }
  if (!between(spec.owner, LIMITS.owner.min, LIMITS.owner.max)) {
    add('owner', `Who is accountable for the agent: ${LIMITS.owner.min} to ${LIMITS.owner.max} characters.`);
  }

  return errors;
}

/**
 * Value of a field by its canonical key, serialised, to know whether it has changed since the
 * server rejected it. The identifier is compared once resolved (it may come from the name).
 */
export function fieldValue(spec: AgentSpec, key: string): string {
  if (key === 'id') return resolvedId(spec);
  let value: unknown = spec;
  for (const part of key.split('.')) {
    if (value === null || typeof value !== 'object') return '';
    value = (value as Record<string, unknown>)[part];
  }
  return JSON.stringify(value ?? null);
}
