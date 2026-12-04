/**
 * Tools of the agent creator. The AI writes the manifest, prompt and tools; the platform adds
 * policies, .env.example and registration, validates, opens the PR and, with approval, merges it.
 */
import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { parse } from 'yaml';
import type { PlatformApi, ToolDefinition, ToolResult } from '../../platform/contracts.ts';
import { childEnv } from '../bugs/redact.ts';
import { envBlock, insertPolicies, plan, policyBlock, projectIndex, registerInIndex } from './generate.ts';
import { authEnv, clean, git, githubTarget, octokit, pushBranch } from './git.ts';
import type { AgentSpec } from './spec.ts';
import { AGENT_ID, PROJECT_ID, getState, requestForCase, saveState, updateRequest } from './state.ts';
import type { AgentPr, ValidationStep } from './state.ts';

const run = promisify(execFile);

/** Repo the creator works on: the platform's own (in the smoke test, a copy). */
export const repoDir = (platform: PlatformApi) => process.env.CREATOR_REPO_DIR || platform.rootDir;
const worktreeDir = (platform: PlatformApi, requestId: string) => join(platform.dataDir, 'worktrees', requestId);

export async function baseBranch(platform: PlatformApi): Promise<string> {
  return process.env.GITHUB_BASE_BRANCH || (await git(repoDir(platform), ['rev-parse', '--abbrev-ref', 'HEAD']).catch(() => 'main'));
}

function context(platform: PlatformApi, caseId: string) {
  const request = requestForCase(platform, caseId);
  if (!request) throw new Error('This case does not correspond to any agent request.');
  const spec = getState(platform).specs[request.id] as AgentSpec;
  return { request, spec, plan: plan(spec), dir: worktreeDir(platform, request.id) };
}

const fail = (content: string): ToolResult => ({ ok: false, content });

async function ensureWorktree(platform: PlatformApi, requestId: string, agentId: string): Promise<string> {
  const dir = worktreeDir(platform, requestId);
  if (existsSync(join(dir, '.git'))) return dir;
  const repo = repoDir(platform);
  await git(repo, ['worktree', 'prune']).catch(() => undefined);
  let branch = `agent/${agentId}`;
  const exists = await git(repo, ['rev-parse', '--verify', '--quiet', `refs/heads/${branch}`]).then(() => true, () => false);
  if (exists) branch = `${branch}-${requestId.toLowerCase()}`;
  mkdirSync(dirname(dir), { recursive: true });
  // With GitHub, the branch starts from the remote base: the PR only carries the new agent.
  let from = 'HEAD';
  const target = await githubTarget(repo);
  if (target) {
    const base = await baseBranch(platform);
    await git(repo, ['fetch', '--no-tags', 'origin', `+refs/heads/${base}:refs/remotes/origin/${base}`], authEnv(target.token));
    from = `origin/${base}`;
  }
  await git(repo, ['worktree', 'add', '-b', branch, dir, from]);
  return dir;
}

// ── 1. Read the request ──────────────────────────────────────────────────

const getRequest: ToolDefinition = {
  name: 'platform_get_request',
  project: PROJECT_ID,
  description:
    'Returns the request for the agent to create: the specification the person filled in, the identifiers and ' +
    'tool names fixed by the platform, the environment variables, the files you must write and an example. Write everything in English.',
  risk: 'read',
  inputSchema: { type: 'object', properties: {} },
  async handler(_input, { platform, caseId }) {
    const { request, spec, plan: p } = context(platform, caseId);
    await ensureWorktree(platform, request.id, p.agentId);
    if (request.status === 'queued') updateRequest(platform, request.id, { status: 'working' });
    const root = repoDir(platform);
    const example = (f: string) => (existsSync(join(root, f)) ? readFileSync(join(root, f), 'utf8') : '');
    const content = [
      '# Request',
      JSON.stringify(spec, null, 2),
      '',
      '# Fixed by the platform (do not change it)',
      `agentId: ${p.agentId}`,
      `projectId: ${p.projectId}`,
      'Tools (name, connection, risk, autonomy level, variables):',
      ...p.tools.map(
        (t) =>
          `- ${t.name}: ${t.kind === 'http' ? `${t.method} ${t.path ?? '(choose the path)'}` : 'webhook'} · connection "${t.connection}" · ` +
          `risk: '${t.risk}' · level ${t.level} · ${t.kind === 'http' ? `baseUrlEnv: ${t.env.url}, tokenEnv: ${t.env.token}` : `urlEnv: ${t.env.url}`}`,
      ),
      '',
      '# Files you write (platform_write_file)',
      `- ${p.files.manifest}: YAML with id, name, description, version: 1, project, tier (${spec.tier}), effort, max_turns (${spec.maxTurns}), budget.tokens_per_case, budget.usd_per_case (${spec.budgetUsd}), tools (exactly the ones above), owner.`,
      `- ${p.files.prompt}: the agent's system prompt, in English, specific to this domain.`,
      `- ${p.files.tools}: exports \`export const tools: ToolDefinition[]\` built ONLY with httpTool/webhookTool.`,
      '',
      'The platform itself generates ' + `${p.files.index}` + ', the policies, .env.example and the registration in projects/index.ts.',
      '',
      '# Connector API (platform/connectors.ts)',
      "import { httpTool, webhookTool } from '../../platform/connectors.ts';",
      "import type { ToolDefinition } from '../../platform/contracts.ts';",
      "httpTool({ name, project, description, risk, method: 'GET'|'POST'|'PATCH'|'PUT'|'DELETE', baseUrlEnv, tokenEnv, path: '/route/{param}', inputSchema: { type: 'object', properties: {...}, required: [...] } })",
      '  · The {param} placeholders in the path come from the input; for GET/DELETE the rest of the input goes as a query string; otherwise, as a JSON body.',
      "webhookTool({ name, project, description, risk, urlEnv, inputSchema }) → sends { text: input.message }.",
      'Do not use fetch, process.env, fs or child_process: the connectors already read the variables and control network access.',
      '',
      '# Example of an existing agent',
      '## agents/billing/agent.yaml',
      example('agents/billing/agent.yaml'),
      '## agents/billing/prompt.md (beginning)',
      example('agents/billing/prompt.md').slice(0, 1500),
    ].join('\n');
    return { ok: true, content, data: { agentId: p.agentId, projectId: p.projectId } };
  },
};

// ── 2. Write a file ────────────────────────────────────────────────

const writeFile: ToolDefinition<{ path: string; content: string }> = {
  name: 'platform_write_file',
  project: PROJECT_ID,
  description:
    'Writes one of the agent\'s three files on its branch: agents/<id>/agent.yaml, agents/<id>/prompt.md or projects/<projectId>/tools.ts. ' +
    'Overwrites the whole file.',
  risk: 'write_internal',
  inputSchema: {
    type: 'object',
    properties: {
      path: { type: 'string', description: 'Path relative to the repo, one of the three allowed.' },
      content: { type: 'string', description: 'Full content of the file.' },
    },
    required: ['path', 'content'],
  },
  describe: (input) => `Write ${input.path}`,
  async handler(input, { platform, caseId }) {
    const { request, plan: p } = context(platform, caseId);
    const allowed = [p.files.manifest, p.files.prompt, p.files.tools];
    if (!allowed.includes(input.path)) return fail(`Path not allowed: ${input.path}. Only: ${allowed.join(', ')}.`);
    if (typeof input.content !== 'string' || !input.content.trim()) return fail('The content is empty.');
    if (input.content.length > 40_000) return fail('File too large (40,000 characters at most).');
    const dir = await ensureWorktree(platform, request.id, p.agentId);
    const target = join(dir, input.path);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, input.content.endsWith('\n') ? input.content : `${input.content}\n`);
    return { ok: true, content: `Wrote ${input.path} (${input.content.split('\n').length} lines).`, data: { path: input.path } };
  },
};

// ── 3. Validate ────────────────────────────────────────────────────────────

const FORBIDDEN: [RegExp, string][] = [
  [/\bprocess\s*\.\s*env\b/, 'process.env'],
  [/\bfetch\s*\(/, 'fetch()'],
  [/\bchild_process\b/, 'child_process'],
  [/\beval\s*\(|new\s+Function\s*\(/, 'eval'],
  [/\brequire\s*\(/, 'require()'],
  [/\bimport\s*\(/, 'dynamic import()'],
];
const ALLOWED_IMPORTS = new Set(['../../platform/connectors.ts', '../../platform/contracts.ts']);

async function validate(platform: PlatformApi, caseId: string) {
  const { request, spec, plan: p, dir } = context(platform, caseId);
  const steps: ValidationStep[] = [];
  const read = (f: string) => (existsSync(join(dir, f)) ? readFileSync(join(dir, f), 'utf8') : null);

  const missing = [p.files.manifest, p.files.prompt, p.files.tools].filter((f) => read(f) === null);
  steps.push({ name: 'Files', ok: missing.length === 0, output: missing.length ? `Missing: ${missing.join(', ')}` : 'Manifest, prompt and tools present.' });

  // Platform plumbing, idempotent.
  writeFileSync(join(dir, p.files.index), projectIndex(spec, p));
  const root = (f: string) => readFileSync(join(dir, f), 'utf8');
  if (!root('config/policies.yaml').includes(`action: ${p.tools[0]?.name}\n`)) {
    writeFileSync(join(dir, 'config/policies.yaml'), insertPolicies(root('config/policies.yaml'), policyBlock(spec, p)));
  }
  if (p.envVars.length && !root('.env.example').includes(`${p.envVars[0]}=`)) {
    writeFileSync(join(dir, '.env.example'), root('.env.example').replace(/\n*$/, '\n') + envBlock(spec, p));
  }
  writeFileSync(join(dir, 'projects/index.ts'), registerInIndex(root('projects/index.ts'), p));
  steps.push({ name: 'Plumbing', ok: true, output: `${p.files.index}, config/policies.yaml, .env.example and projects/index.ts updated.` });

  const manifestText = read(p.files.manifest);
  if (manifestText !== null) {
    const problems: string[] = [];
    try {
      const m = parse(manifestText) ?? {};
      if (m.id !== p.agentId) problems.push(`id must be ${p.agentId}`);
      if (m.project !== p.projectId) problems.push(`project must be ${p.projectId}`);
      if (!['fast', 'reasoning'].includes(m.tier)) problems.push('tier must be fast or reasoning');
      const tools: string[] = Array.isArray(m.tools) ? m.tools : [];
      const expected = p.tools.map((t) => t.name);
      const extra = tools.filter((t) => !expected.includes(t));
      const absent = expected.filter((t) => !tools.includes(t));
      if (extra.length) problems.push(`unknown tools: ${extra.join(', ')}`);
      if (absent.length) problems.push(`missing tools: ${absent.join(', ')}`);
      if (!(Number(m.budget?.usd_per_case) > 0)) problems.push('budget.usd_per_case is required');
    } catch (err) {
      problems.push(`Invalid YAML: ${(err as Error).message}`);
    }
    steps.push({ name: 'Manifest', ok: problems.length === 0, output: problems.join('; ') || 'Correct.' });
  }

  const prompt = read(p.files.prompt);
  if (prompt !== null) {
    steps.push({ name: 'Prompt', ok: prompt.trim().length >= 200, output: prompt.trim().length >= 200 ? `${prompt.trim().length} characters.` : 'Too short (200 characters at least).' });
  }

  const toolsText = read(p.files.tools);
  if (toolsText !== null) {
    const imports = [...toolsText.matchAll(/from\s+['"]([^'"]+)['"]/g)].map((m) => m[1]);
    const bad = [...imports.filter((i) => !ALLOWED_IMPORTS.has(i)).map((i) => `import of ${i}`), ...FORBIDDEN.filter(([re]) => re.test(toolsText)).map(([, l]) => l)];
    steps.push({ name: 'Security', ok: bad.length === 0, output: bad.length ? `Not allowed: ${bad.join(', ')}` : 'Only uses the platform connectors.' });

    if (bad.length === 0) {
      try {
        const { stdout } = await run(process.execPath, ['--import', 'tsx', join(platform.rootDir, 'projects/platform/load-check.ts'), join(dir, p.files.index)], {
          cwd: platform.rootDir,
          env: childEnv(),
          timeout: 30_000,
        });
        const loaded = JSON.parse(stdout.trim().split('\n').pop()!) as { tools: { name: string; risk: string; description: string; hasHandler: boolean }[] };
        const problems: string[] = [];
        for (const t of p.tools) {
          const found = loaded.tools.find((x) => x.name === t.name);
          if (!found) problems.push(`${t.name} is missing`);
          else if (found.risk !== t.risk) problems.push(`${t.name}: risk must be '${t.risk}'`);
        }
        const extra = loaded.tools.filter((x) => !p.tools.some((t) => t.name === x.name)).map((x) => x.name);
        if (extra.length) problems.push(`unexpected tools: ${extra.join(', ')}`);
        steps.push({ name: 'Load', ok: problems.length === 0, output: problems.join('; ') || `${loaded.tools.length} tools loaded with the correct risk.` });
      } catch (err) {
        const e = err as { stderr?: string; message: string };
        steps.push({ name: 'Load', ok: false, output: clean((e.stderr || e.message).split('\n').slice(0, 12).join('\n')) });
      }
    }
  }

  const result = { ok: steps.every((s) => s.ok), steps };
  const state = getState(platform);
  state.validations[request.id] = result;
  saveState(platform, state);
  return result;
}

const validateTool: ToolDefinition = {
  name: 'platform_validate',
  project: PROJECT_ID,
  description:
    'Adds the plumbing (project index.ts, policies, .env.example, registration) and validates the branch: files, manifest, ' +
    'prompt, tool security and that the tools load with the fixed names and risks. If something fails, fix it and validate again.',
  risk: 'read',
  inputSchema: { type: 'object', properties: {} },
  async handler(_input, { platform, caseId }) {
    const result = await validate(platform, caseId);
    const lines = result.steps.map((s) => `${s.ok ? 'OK ' : 'ERR'} ${s.name}: ${s.output}`);
    return { ok: result.ok, content: `${result.ok ? 'Validation passed.' : 'Validation failed.'}\n${lines.join('\n')}`, data: result };
  },
};

// ── 4. Open the PR ────────────────────────────────────────────────────────

const openPr: ToolDefinition<{ title: string; body: string }> = {
  name: 'platform_open_pr',
  project: PROJECT_ID,
  description: 'Commits the agent branch and opens the PR against the base branch. Requires the latest validation to have passed.',
  risk: 'write_internal',
  inputSchema: {
    type: 'object',
    properties: {
      title: { type: 'string', description: 'PR title, e.g. "New agent: Bakehouse orders".' },
      body: { type: 'string', description: 'Plain-text description: what the agent does, its tools and what needs to be configured.' },
    },
    required: ['title', 'body'],
  },
  describe: (input) => `Open PR: ${input.title}`,
  async handler(input, { platform, caseId }) {
    const { request, plan: p, dir } = context(platform, caseId);
    const state = getState(platform);
    if (request.prId) return fail(`There is already an open PR for this request: ${request.prId}.`);
    if (!state.validations[request.id]?.ok) return fail('Before opening the PR, platform_validate has to pass.');
    const validation = state.validations[request.id];
    const base = await baseBranch(platform);
    const branch = await git(dir, ['rev-parse', '--abbrev-ref', 'HEAD']);
    await git(dir, ['add', '-A']);
    await git(dir, ['commit', '-m', `${input.title}\n\nRequest ${request.id}, case ${request.caseId}. Generated by the agent creator.`]);
    const files = (await git(dir, ['diff', '--name-status', 'HEAD~1', 'HEAD']))
      .split('\n')
      .filter(Boolean)
      .map((l) => ({ path: l.split('\t')[1], status: (l.startsWith('A') ? 'added' : 'modified') as 'added' | 'modified' }));
    const diff = (await git(dir, ['diff', 'HEAD~1', 'HEAD'])).slice(0, 200_000);

    const pr: AgentPr = {
      id: `APR-${String(state.prs.length + 1).padStart(3, '0')}`,
      requestId: request.id,
      title: input.title,
      branch,
      agentId: p.agentId,
      caseId,
      status: 'open',
      createdAt: new Date().toISOString(),
      files,
      diff,
      validation,
      envVars: p.envVars,
    };

    const target = await githubTarget(repoDir(platform));
    if (target) {
      try {
        await pushBranch(dir, branch, target);
        const body =
          `${input.body}\n\n` +
          `Platform validation:\n${validation.steps.map((s) => `- ${s.ok ? '✅' : '❌'} ${s.name}: ${s.output}`).join('\n')}\n\n` +
          (p.envVars.length ? `Variables to set in .env: ${p.envVars.map((v) => `\`${v}\``).join(', ')}\n\n` : '') +
          `Merged by hand: review it and click Merge. The platform detects it and activates the agent without a restart.\n\nRequest ${request.id} · case ${request.caseId}\n\n🤖 Generated by the platform's agent creator`;
        const { data } = await octokit(target).pulls.create({ owner: target.owner, repo: target.repo, title: input.title, head: branch, base, body });
        pr.github = { number: data.number, url: data.html_url };
      } catch (err) {
        return fail(`Could not open the PR on GitHub: ${clean((err as Error).message)}`);
      }
    }
    state.prs.push(pr);
    saveState(platform, state);
    updateRequest(platform, request.id, { status: 'pr_open', prId: pr.id });
    return {
      ok: true,
      content:
        `PR ${pr.id} opened${pr.github ? ` on GitHub (#${pr.github.number}, ${pr.github.url})` : ' locally'}: ${files.length} files on ${branch} against ${base}. ` +
        'A person reviews and merges it; the platform activates the agent when it detects the merge.',
      data: { prId: pr.id, github: pr.github },
    };
  },
};

// ── 5. Manual merge on GitHub: detection and activation ───────────────────

async function activate(platform: PlatformApi, pr: AgentPr): Promise<AgentPr['activation']> {
  const repo = repoDir(platform);
  const index = join(repo, `projects/${pr.agentId.replace(/-/g, '_')}/index.ts`);
  if (repo !== platform.rootDir) return { state: 'restart_required', detail: 'The creator is working on a copy of the repository.' };
  if (!existsSync(index)) return { state: 'restart_required', detail: 'The code is not in the local copy yet; update and restart.' };
  try {
    platform.manifests.reload();
    const mod = await import(pathToFileURL(index).href);
    const project = mod.default ?? Object.values(mod)[0];
    if (!platform.projects.get(project.id)) await platform.projects.register(project);
    const planned = plan(getState(platform).specs[pr.requestId]);
    for (const t of planned.tools) platform.policy.setActionLevel(t.name, t.level);
    platform.projects.changed(project.id);
    return { state: 'active', detail: 'Hot-loaded, without a restart.' };
  } catch (err) {
    return { state: 'restart_required', detail: clean((err as Error).message) };
  }
}

/**
 * Closes a PR that a person has merged (on GitHub, or by hand locally): brings the code into
 * this copy (fast-forward only) and activates the agent without a restart. Idempotent.
 */
export async function completeMerge(platform: PlatformApi, prId: string): Promise<AgentPr | undefined> {
  const state = getState(platform);
  const pr = state.prs.find((x) => x.id === prId);
  if (!pr || pr.status !== 'open') return pr;
  const repo = repoDir(platform);
  const base = await baseBranch(platform);
  let note = '';
  try {
    const target = pr.github ? await githubTarget(repo) : null;
    const current = await git(repo, ['rev-parse', '--abbrev-ref', 'HEAD']);
    if (current !== base) note = `The local copy is on ${current}, not on ${base}.`;
    else if (target) await git(repo, ['pull', '--ff-only', '--no-rebase', 'origin', base], authEnv(target.token));
    else await git(repo, ['merge', '--no-edit', pr.branch]);
  } catch (err) {
    note = `Could not update the local copy: ${clean((err as Error).message)}`;
  }
  pr.status = 'merged';
  pr.mergedAt = new Date().toISOString();
  pr.activation = note ? { state: 'restart_required', detail: note } : await activate(platform, pr);
  saveState(platform, state);
  updateRequest(platform, pr.requestId, { status: pr.activation?.state === 'active' ? 'active' : 'merged' });
  if (platform.cases.get(pr.caseId)) {
    platform.cases.addTimeline(pr.caseId, {
      kind: 'note',
      actor: 'human',
      title: `${pr.id}${pr.github ? ` (#${pr.github.number})` : ''} merged by a person`,
      detail: pr.activation?.state === 'active' ? 'Agent active without a restart.' : `Restart pending: ${pr.activation?.detail}`,
    });
  }
  rmSync(worktreeDir(platform, pr.requestId), { recursive: true, force: true });
  await git(repo, ['worktree', 'prune']).catch(() => undefined);
  return pr;
}

/** One poll of the open PRs on GitHub. Returns whether any is still open. */
export async function syncAgentPrs(platform: PlatformApi): Promise<boolean> {
  const open = getState(platform).prs.filter((pr) => pr.status === 'open' && pr.github);
  if (!open.length) return false;
  const target = await githubTarget(repoDir(platform));
  if (!target) return false;
  for (const pr of open) {
    try {
      const { data } = await octokit(target).pulls.get({ owner: target.owner, repo: target.repo, pull_number: pr.github!.number });
      if (data.merged) await completeMerge(platform, pr.id);
      else if (data.state === 'closed') {
        const state = getState(platform);
        const current = state.prs.find((x) => x.id === pr.id);
        if (current) current.status = 'closed';
        saveState(platform, state);
        updateRequest(platform, pr.requestId, { status: 'closed' });
      }
    } catch (err) {
      console.warn(`[platform] Cannot check ${pr.id} on GitHub: ${clean((err as Error).message)}`);
    }
  }
  return getState(platform).prs.some((pr) => pr.status === 'open' && pr.github);
}

export const platformTools: ToolDefinition[] = [getRequest, writeFile, validateTool, openPr];
export { AGENT_ID };
