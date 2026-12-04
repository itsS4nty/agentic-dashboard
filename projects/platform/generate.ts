/**
 * What the platform decides on its own from the specification: tool names, environment
 * variables, risk and autonomy level of each operation, and the "plumbing" files
 * (project index.ts, policies, .env.example, registration). It also generates a deterministic
 * version of the files the AI writes, used by simulated mode.
 */
import type { AgentSpec, ConnectionSpec, OperationSpec } from './spec.ts';
import { projectIdOf } from './spec.ts';

export interface PlannedTool {
  name: string;
  connection: string;
  operation: string;
  kind: 'http' | 'webhook';
  risk: 'read' | 'write_external' | 'financial';
  level: 'auto' | 'approve';
  method?: string;
  path?: string;
  env: { url: string; token?: string };
  description: string;
}

export interface Plan {
  agentId: string;
  projectId: string;
  exportName: string;
  tools: PlannedTool[];
  envVars: string[];
  files: { manifest: string; prompt: string; tools: string; index: string };
}

const snake = (text: string) =>
  text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');

const camel = (id: string) => id.replace(/[-_]+([a-z0-9])/g, (_, c: string) => c.toUpperCase());

function envFor(projectId: string, connection: ConnectionSpec) {
  const prefix = `${projectId}_${snake(connection.name) || 'connection'}`.toUpperCase();
  return connection.kind === 'webhook' ? { url: `${prefix}_WEBHOOK_URL` } : { url: `${prefix}_URL`, token: `${prefix}_TOKEN` };
}

function riskOf(op: OperationSpec): PlannedTool['risk'] {
  if (op.access === 'read') return 'read';
  return op.money ? 'financial' : 'write_external';
}

export function plan(spec: AgentSpec): Plan {
  const agentId = spec.id!;
  const projectId = projectIdOf(agentId);
  const used = new Set<string>();
  const tools: PlannedTool[] = [];
  for (const connection of spec.connections) {
    const env = envFor(projectId, connection);
    for (const op of connection.operations) {
      let name = `${projectId}_${snake(op.name) || 'operation'}`.slice(0, 60).replace(/_+$/, '');
      for (let n = 2; used.has(name); n++) name = `${name.slice(0, 57)}_${n}`;
      used.add(name);
      tools.push({
        name,
        connection: connection.name,
        operation: op.name,
        kind: connection.kind,
        risk: riskOf(op),
        level: op.access === 'read' ? 'auto' : 'approve',
        method: connection.kind === 'http' ? (op.method ?? (op.access === 'read' ? 'GET' : 'POST')) : undefined,
        path: connection.kind === 'http' ? op.path : undefined,
        env,
        description: op.description || op.name,
      });
    }
  }
  const envVars = [...new Set(tools.flatMap((t) => [t.env.url, ...(t.env.token ? [t.env.token] : [])]))];
  const base: Plan = { agentId, projectId, exportName: camel(projectId), tools, envVars, files: {} as Plan['files'] };
  base.files = {
    manifest: `agents/${agentId}/agent.yaml`,
    prompt: `agents/${agentId}/prompt.md`,
    tools: `projects/${projectId}/tools.ts`,
    index: `projects/${projectId}/index.ts`,
  };
  return base;
}

const q = (text: string) => JSON.stringify(text);
const yamlStr = (text: string) => JSON.stringify(text.replace(/\s+/g, ' ').trim());

// ── Deterministic version of the AI's files (simulated mode) ──────────

export function draftManifest(spec: AgentSpec, p: Plan): string {
  return [
    `id: ${p.agentId}`,
    `name: ${yamlStr(spec.name)}`,
    `description: ${yamlStr(spec.purpose.split(/(?<=\.)\s/)[0])}`,
    'version: 1',
    `project: ${p.projectId}`,
    `tier: ${spec.tier}`,
    'effort: medium',
    `max_turns: ${spec.maxTurns}`,
    'budget:',
    '  tokens_per_case: 100000',
    `  usd_per_case: ${spec.budgetUsd.toFixed(2)}`,
    'tools:',
    ...p.tools.map((t) => `  - ${t.name}`),
    `owner: ${yamlStr(spec.owner)}`,
    '',
  ].join('\n');
}

export function draftPrompt(spec: AgentSpec, p: Plan): string {
  const lines = [
    `You are the "${spec.name}" agent on the HitSystems platform (software for bakery chains).`,
    '',
    '## Goal',
    spec.purpose,
    '',
  ];
  if (spec.context) lines.push('## Context', spec.context, '');
  lines.push('## Tools');
  for (const t of p.tools) {
    lines.push(`- \`${t.name}\`: ${t.description}${t.level === 'approve' ? ' Requires approval from a person.' : ''}`);
  }
  lines.push(
    '',
    '## Rules',
    '- Look things up before acting and do not make up data: if a tool fails, say so and do not carry on blindly.',
    '- Write actions go through the autonomy policy; if they are left pending approval, explain it.',
    '- Finish with a short plain-text summary: what you have done, what is still pending and why. Always reply in English.',
    '',
  );
  return lines.join('\n');
}

export function draftTools(spec: AgentSpec, p: Plan): string {
  const entries = p.tools.map((t) => {
    const params = [...(t.path ?? '').matchAll(/\{(\w+)\}/g)].map((m) => m[1]);
    const props = params.map((k) => `${k}: { type: 'string', description: ${q(`Value of ${k} in the path.`)} }`);
    if (t.kind === 'webhook') props.push(`message: { type: 'string', description: 'Message text.' }`);
    else if (t.method === 'GET') props.push(`filter: { type: 'string', description: 'Optional filter (query string).' }`);
    else props.push(`data: { type: 'object', description: 'Request body.' }`);
    const required = t.kind === 'webhook' ? ['message', ...params] : params;
    const schema = `{ type: 'object', properties: { ${props.join(', ')} }, required: ${JSON.stringify(required)} }`;
    if (t.kind === 'webhook') {
      return `  webhookTool({
    name: ${q(t.name)},
    project: PROJECT,
    description: ${q(t.description)},
    risk: ${q(t.risk)},
    urlEnv: ${q(t.env.url)},
    inputSchema: ${schema},
  }),`;
    }
    return `  httpTool({
    name: ${q(t.name)},
    project: PROJECT,
    description: ${q(t.description)},
    risk: ${q(t.risk)},
    method: ${q(t.method!)},
    baseUrlEnv: ${q(t.env.url)},
    tokenEnv: ${q(t.env.token!)},
    path: ${q(t.path ?? `/${snake(t.operation)}`)},
    inputSchema: ${schema},
  }),`;
  });
  return `/**
 * Tools of the ${spec.name} agent. They only use the platform connectors.
 */
import { httpTool, webhookTool } from '../../platform/connectors.ts';
import type { ToolDefinition } from '../../platform/contracts.ts';

const PROJECT = ${q(p.projectId)};

export const tools: ToolDefinition[] = [
${entries.join('\n')}
];
`;
}

// ── Plumbing added by the platform ─────────────────────────────────────

export function projectIndex(spec: AgentSpec, p: Plan): string {
  const rule =
    spec.trigger === 'event' && spec.event
      ? `
let fired = 0;

const onEvent: Rule = {
  id: '${p.projectId}_on_event',
  project: PROJECT,
  description: ${q(`On ${spec.event}, opens a case and hands it to the agent (3 per start-up at most).`)},
  on: ${q(spec.event)},
  handle: async (event, platform) => {
    if (fired >= 3) return;
    fired++;
    const record = platform.cases.create({ project: PROJECT, title: ${q(`${spec.name}: `)} + event.name, source: 'ticket', scope: {}, agentId: AGENT_ID });
    platform.runtime.enqueue({ agentId: AGENT_ID, caseId: record.id, task: 'Event ' + event.name + ':\\n' + JSON.stringify(event.payload, null, 2) });
  },
};
`
      : '';
  return `/**
 * Project ${p.projectId}: ${spec.name}. Generated by the agent creator.
 */
import type { ProjectModule${rule ? ', Rule' : ''} } from '../../platform/contracts.ts';
import { tools } from './tools.ts';

const PROJECT = ${q(p.projectId)};
const AGENT_ID = ${q(p.agentId)};
${rule}
export const ${p.exportName}: ProjectModule = {
  id: PROJECT,
  name: ${q(spec.name)},
  description: ${q(spec.purpose.split(/(?<=\.)\s/)[0])},
  tools,
  rules: [${rule ? 'onEvent' : ''}],
  scenarios: [
    {
      id: ${q(`${p.projectId}-try`)},
      project: PROJECT,
      title: ${q(`Try ${spec.name}`)},
      description: 'Opens a test case and hands it to the agent.',
      order: 200,
      run: async (platform) => {
        const record = platform.cases.create({ project: PROJECT, title: ${q(`Test: ${spec.name}`)}, source: 'ticket', scope: {}, agentId: AGENT_ID });
        platform.runtime.enqueue({ agentId: AGENT_ID, caseId: record.id, task: ${q(`Test case. ${spec.purpose}`)} });
        return { message: ${q(`Test case sent to ${spec.name}.`)}, caseIds: [record.id] };
      },
    },
  ],
};

export default ${p.exportName};
`;
}

export function policyBlock(spec: AgentSpec, p: Plan): string {
  const lines = [``, `  # ── ${spec.name} (agent creator) ──────────────────────`];
  for (const t of p.tools) lines.push(`  - action: ${t.name}`, `    level: ${t.level}`);
  return lines.join('\n') + '\n';
}

/** Inserts the block at the end of `actions:`, before `overrides:` if present. */
export function insertPolicies(source: string, block: string): string {
  const i = source.search(/\n+overrides:/);
  if (i === -1) return source.replace(/\n*$/, '\n') + block;
  return source.slice(0, i) + '\n' + block + source.slice(i);
}

export function envBlock(spec: AgentSpec, p: Plan): string {
  const lines = ['', `# ${spec.name} (${p.agentId})`];
  for (const c of spec.connections) {
    const env = envFor(p.projectId, c);
    lines.push(`# ${c.name}${c.description ? `: ${c.description.replace(/\s+/g, ' ')}` : ''}`);
    lines.push(`${env.url}=`);
    if (env.token) lines.push(`${env.token}=`);
  }
  return lines.join('\n') + '\n';
}

/** Adds the import and the allProjects entry in projects/index.ts. */
export function registerInIndex(source: string, p: Plan): string {
  if (source.includes(`./${p.projectId}/index.ts`)) return source;
  const withImport = source.replace(
    /(import [^\n]+ from '\.\/[^']+\/index\.ts';\n)(?![\s\S]*import [^\n]+ from '\.\/[^']+\/index\.ts';)/,
    `$1import { ${p.exportName} } from './${p.projectId}/index.ts';\n`,
  );
  return withImport.replace(/export const allProjects: ProjectModule\[\] = \[([^\]]*)\]/, (_, list: string) => `export const allProjects: ProjectModule[] = [${list.trim()}, ${p.exportName}]`);
}
