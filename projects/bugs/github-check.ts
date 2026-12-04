/**
 * Check of the code project's GitHub mode WITHOUT real GitHub.
 *
 *   npx tsx projects/bugs/github-check.ts
 *
 * Sets up in a temporary folder a bare git repository acting as the "platform repository" (with
 * `payment-terminal/` inside) and a local HTTP server that mimics only the GitHub API endpoints the
 * demo uses (GITHUB_API_URL=http://127.0.0.1:<port>): refs, trees, commits and PRs.
 * It covers: start-up, the agent's PR created through the API only with the changes under
 * `payment-terminal/`, that the agent does not merge, a manual merge "on GitHub" detected by polling,
 * a reset that does not touch GitHub, a fix/… branch rewritten on a second run, a PR closed without
 * merging, non-fix/… branches, an invalid token and that the token appears nowhere. Deletes its
 * temporary files when done.
 *
 * The temporary folder comes from GITHUB_CHECK_TMPDIR or, failing that, the system temporary directory.
 */
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { DomainEvent, PlatformApi, PlatformEvent } from '../../platform/contracts.ts';
import { createPlatform } from '../../platform/index.ts';
import { COMMIT_TRAILER, describeGitHubError, GuardError, linkFor, PR_MARKER } from './github.ts';
import { bugsProject } from './index.ts';
import { setGitObserver, type GitRun } from './repo.ts';
import type { BugsState } from './state.ts';
import { syncGitHub } from './sync.ts';

const rootDir = fileURLToPath(new URL('../../', import.meta.url));
const templateDir = fileURLToPath(new URL('./template/', import.meta.url));
const tmpRoot = mkdtempSync(join(process.env.GITHUB_CHECK_TMPDIR || tmpdir(), 'agents-github-check-'));

const TOKEN = 'sentinel-7f3a9c2e5b1d-token-that-must-not-leak';
const WRONG_TOKEN = 'sentinel-other-4c8e1a-invalid-token';
const OWNER = 'demo-owner';
const NAME = 'platform-demo';
const REPO = `${OWNER}/${NAME}`;
const BRANCH = 'fix/release-terminal-after-timeout';

// ─────────────────────────────────────────────────────────────
// Harness
// ─────────────────────────────────────────────────────────────

let failures = 0;
function check(condition: unknown, label: string, detail?: unknown): void {
  if (condition) {
    console.log(`  OK     ${label}`);
  } else {
    failures++;
    console.log(`  FAIL   ${label}${detail === undefined ? '' : `\n         ${JSON.stringify(detail)}`}`);
  }
}

/** Everything written to the console, to search for the token at the end. */
const captured: string[] = [];
for (const stream of [process.stdout, process.stderr]) {
  const write = stream.write.bind(stream) as (chunk: unknown, ...rest: unknown[]) => boolean;
  stream.write = ((chunk: unknown, ...rest: unknown[]) => {
    captured.push(String(chunk));
    return write(chunk, ...rest);
  }) as typeof stream.write;
}

const gitRuns: GitRun[] = [];
setGitObserver((run) => gitRuns.push(run));

const GIT_ENV = {
  ...process.env,
  GIT_AUTHOR_NAME: 'GitHub',
  GIT_AUTHOR_EMAIL: 'noreply@github.test',
  GIT_COMMITTER_NAME: 'GitHub',
  GIT_COMMITTER_EMAIL: 'noreply@github.test',
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_CONFIG_GLOBAL: '/dev/null',
};

function git(cwd: string, args: string[], options: { input?: string; env?: NodeJS.ProcessEnv } = {}): string {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    input: options.input,
    env: { ...GIT_ENV, ...options.env },
    stdio: [options.input === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'],
  }).trim();
}

function tryGit(cwd: string, args: string[]): string | undefined {
  try {
    return git(cwd, args);
  } catch {
    return undefined;
  }
}

const refsOf = (bare: string) => tryGit(bare, ['for-each-ref', '--format=%(refname) %(objectname)']) ?? '';
const versionAt = (bare: string, ref: string) =>
  (JSON.parse(tryGit(bare, ['show', `${ref}:payment-terminal/package.json`]) ?? '{}') as { version?: string }).version;

// ─────────────────────────────────────────────────────────────
// Fake GitHub API on top of a bare repository
// ─────────────────────────────────────────────────────────────

interface FakePull {
  number: number;
  title: string;
  body: string;
  head: string;
  base: string;
  state: 'open' | 'closed';
  merged: boolean;
}

const fake = {
  bare: '',
  pulls: [] as FakePull[],
  requests: [] as { method: string; path: string; authorization: string }[],
};

function send(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(body));
}

async function readJson(req: IncomingMessage): Promise<Record<string, any>> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  const text = Buffer.concat(chunks).toString('utf8');
  return text ? (JSON.parse(text) as Record<string, any>) : {};
}

function pullJson(pull: FakePull) {
  const sha = tryGit(fake.bare, ['rev-parse', '--verify', `refs/heads/${pull.head}`]) ?? '0'.repeat(40);
  return {
    number: pull.number,
    html_url: `https://github.com/${REPO}/pull/${pull.number}`,
    state: pull.state,
    merged: pull.merged,
    title: pull.title,
    body: pull.body,
    head: { ref: pull.head, sha, repo: { full_name: REPO } },
    base: { ref: pull.base },
  };
}

/** What a person does by pressing "Merge" on GitHub: a merge commit on the base branch. */
function humanMerge(pull: FakePull): void {
  const baseSha = git(fake.bare, ['rev-parse', `refs/heads/${pull.base}`]);
  const headSha = git(fake.bare, ['rev-parse', `refs/heads/${pull.head}`]);
  const tree = git(fake.bare, ['merge-tree', '--write-tree', baseSha, headSha]);
  const commit = git(fake.bare, ['commit-tree', tree, '-p', baseSha, '-p', headSha, '-m', `Merge pull request #${pull.number}`]);
  git(fake.bare, ['update-ref', `refs/heads/${pull.base}`, commit, baseSha]);
  pull.merged = true;
  pull.state = 'closed';
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', 'http://localhost');
  const authorization = String(req.headers.authorization ?? '');
  const method = req.method ?? 'GET';
  fake.requests.push({ method, path: decodeURIComponent(url.pathname), authorization });
  if (authorization !== `token ${TOKEN}`) return send(res, 401, { message: 'Bad credentials' });

  const prefix = `/repos/${OWNER}/${NAME}`;
  if (!url.pathname.startsWith(prefix)) return send(res, 404, { message: 'Not Found' });
  // Refs contain "/" (sometimes encoded): the rest is decoded as a whole.
  const rest = decodeURIComponent(url.pathname.slice(prefix.length)).replace(/^\/+/, '');

  try {
    if (rest === '' && method === 'GET') {
      return send(res, 200, {
        name: NAME,
        full_name: REPO,
        html_url: `https://github.com/${REPO}`,
        archived: false,
        default_branch: 'main',
        permissions: { admin: false, push: true, pull: true },
      });
    }

    if (rest.startsWith('contents/') && method === 'GET') {
      const ref = url.searchParams.get('ref') ?? 'main';
      const path = rest.slice('contents/'.length);
      const content = tryGit(fake.bare, ['show', `${ref}:${path}`]);
      if (content === undefined) return send(res, 404, { message: 'Not Found' });
      return send(res, 200, { type: 'file', name: path, path, encoding: 'base64', content: Buffer.from(content).toString('base64') });
    }

    if (rest.startsWith('git/ref/') && method === 'GET') {
      const ref = rest.slice('git/ref/'.length);
      const sha = tryGit(fake.bare, ['rev-parse', '--verify', `refs/${ref}`]);
      if (!sha) return send(res, 404, { message: 'Not Found' });
      return send(res, 200, { ref: `refs/${ref}`, object: { sha, type: 'commit' } });
    }

    if (rest.startsWith('git/commits/') && method === 'GET') {
      const sha = rest.slice('git/commits/'.length);
      const tree = tryGit(fake.bare, ['rev-parse', '--verify', `${sha}^{tree}`]);
      if (!tree) return send(res, 404, { message: 'Not Found' });
      return send(res, 200, { sha, tree: { sha: tree }, message: tryGit(fake.bare, ['log', '-1', '--format=%B', sha]) ?? '' });
    }

    if (rest === 'git/trees' && method === 'POST') {
      const body = await readJson(req);
      const index = join(tmpRoot, `index-${Date.now()}`);
      const env = { GIT_INDEX_FILE: index };
      try {
        git(fake.bare, ['read-tree', String(body.base_tree)], { env });
        for (const entry of body.tree as { path: string; mode: string; sha?: string | null; content?: string }[]) {
          if (entry.sha === null) {
            git(fake.bare, ['update-index', '--force-remove', entry.path], { env });
          } else {
            const blob = git(fake.bare, ['hash-object', '-w', '--stdin'], { input: entry.content ?? '' });
            git(fake.bare, ['update-index', '--add', '--cacheinfo', `${entry.mode},${blob},${entry.path}`], { env });
          }
        }
        return send(res, 201, { sha: git(fake.bare, ['write-tree'], { env }) });
      } finally {
        rmSync(index, { force: true });
      }
    }

    if (rest === 'git/commits' && method === 'POST') {
      const body = await readJson(req);
      const parents = (body.parents as string[]).flatMap((parent) => ['-p', parent]);
      return send(res, 201, { sha: git(fake.bare, ['commit-tree', String(body.tree), ...parents, '-m', String(body.message)]) });
    }

    if (rest === 'git/refs' && method === 'POST') {
      const body = await readJson(req);
      if (tryGit(fake.bare, ['rev-parse', '--verify', String(body.ref)])) {
        return send(res, 422, { message: 'Reference already exists' });
      }
      git(fake.bare, ['update-ref', String(body.ref), String(body.sha)]);
      return send(res, 201, { ref: body.ref, object: { sha: body.sha } });
    }

    if (rest.startsWith('git/refs/') && method === 'PATCH') {
      const body = await readJson(req);
      const ref = `refs/${rest.slice('git/refs/'.length)}`;
      git(fake.bare, ['update-ref', ref, String(body.sha)]);
      return send(res, 200, { ref, object: { sha: body.sha } });
    }

    if (rest === 'pulls' && method === 'GET') {
      const state = url.searchParams.get('state') ?? 'open';
      const head = url.searchParams.get('head');
      const list = fake.pulls
        .filter((pull) => state === 'all' || pull.state === state)
        .filter((pull) => !head || `${OWNER}:${pull.head}` === head)
        .map(pullJson);
      return send(res, 200, list);
    }

    if (rest === 'pulls' && method === 'POST') {
      const body = await readJson(req);
      if (!tryGit(fake.bare, ['rev-parse', '--verify', `refs/heads/${body.head}`])) {
        return send(res, 422, { message: 'Validation Failed', errors: [{ field: 'head', code: 'invalid' }] });
      }
      if (fake.pulls.some((pull) => pull.state === 'open' && pull.head === body.head)) {
        return send(res, 422, { message: `Validation Failed: A pull request already exists for ${OWNER}:${body.head}.` });
      }
      const pull: FakePull = {
        number: fake.pulls.length + 1,
        title: String(body.title),
        body: String(body.body ?? ''),
        head: String(body.head),
        base: String(body.base),
        state: 'open',
        merged: false,
      };
      fake.pulls.push(pull);
      return send(res, 201, pullJson(pull));
    }

    const pullMatch = /^pulls\/(\d+)$/.exec(rest);
    const pull = pullMatch ? fake.pulls.find((item) => item.number === Number(pullMatch[1])) : undefined;
    if (pullMatch && !pull) return send(res, 404, { message: 'Not Found' });
    if (pull && method === 'GET') return send(res, 200, pullJson(pull));
    if (pull && method === 'PATCH') {
      const body = await readJson(req);
      if (typeof body.title === 'string') pull.title = body.title;
      if (typeof body.body === 'string') pull.body = body.body;
      return send(res, 200, pullJson(pull));
    }

    if (/^commits\/[^/]+\/check-runs$/.test(rest) && method === 'GET') {
      return send(res, 200, { total_count: 0, check_runs: [] });
    }

    return send(res, 404, { message: `Not Found (${method} ${url.pathname})` });
  } catch (error) {
    return send(res, 500, { message: String(error) });
  }
});

// ─────────────────────────────────────────────────────────────
// Walkthrough
// ─────────────────────────────────────────────────────────────

const platforms: PlatformApi[] = [];
const events: PlatformEvent[] = [];
const snapshots: unknown[] = [];

type Snapshot = BugsState & {
  repoPath: string;
  mode: 'local' | 'github';
  remote?: { repo: string; url: string };
  warning?: string;
};

async function startPlatform(name: string): Promise<{ platform: PlatformApi; dataDir: string; snapshot: () => Snapshot }> {
  const dataDir = join(tmpRoot, name);
  const platform = await createPlatform({ rootDir, dataDir, provider: 'mock', fast: true, inMemory: true });
  platforms.push(platform);
  platform.events.on((event) => events.push(event));
  await platform.projects.register(bugsProject);
  const snapshot = () => {
    const value = bugsProject.snapshot!(platform) as Snapshot;
    snapshots.push(value);
    return value;
  };
  return { platform, dataDir, snapshot };
}

function domainEvents(name: string): DomainEvent[] {
  return events.flatMap((event) => (event.type === 'domain' && event.event.name === name ? [event.event] : []));
}

async function runScenario(platform: PlatformApi): Promise<string> {
  const { caseIds } = await platform.projects.runScenario('bugs-analyse');
  await platform.runtime.idle();
  return caseIds?.[0] ?? '';
}

/** Requests that write to the API since `from`. */
const writesSince = (from: number) => fake.requests.slice(from).filter((r) => r.method !== 'GET');

/** The only writes allowed: trees, commits, fix/… refs and PRs (create or edit). */
function allowedWrite(request: { method: string; path: string }): boolean {
  const rest = request.path.replace(`/repos/${REPO}/`, '');
  if (request.method === 'POST') return ['git/trees', 'git/commits', 'git/refs', 'pulls'].includes(rest);
  if (request.method === 'PATCH') return rest.startsWith('git/refs/heads/fix/') || /^pulls\/\d+$/.test(rest);
  return false;
}

await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
const port = (server.address() as AddressInfo).port;

// Platform repository: README at the root and the product in payment-terminal/.
const bare = join(tmpRoot, 'platform.git');
const seed = join(tmpRoot, 'seed');
git(tmpRoot, ['init', '-q', '--bare', '-b', 'main', bare]);
git(tmpRoot, ['init', '-q', '-b', 'main', seed]);
writeFileSync(join(seed, 'README.md'), '# Agent platform\n');
cpSync(templateDir, join(seed, 'payment-terminal'), { recursive: true });
git(seed, ['add', '-A']);
git(seed, ['commit', '-q', '-m', 'initial platform']);
git(seed, ['push', '-q', pathToFileURL(bare).href, 'main']);
const seedMain = git(bare, ['rev-parse', 'main']);
fake.bare = bare;

process.env.DEMO_GITHUB = 'on';
process.env.GITHUB_TOKEN = TOKEN;
process.env.GITHUB_REPO = REPO;
process.env.GITHUB_BASE_BRANCH = 'main';
process.env.GITHUB_API_URL = `http://127.0.0.1:${port}`;

const localConfigs: string[] = [];

try {
  // 1 ─────────────────────────────────────────────────────────
  console.log('\n1. Start-up in GitHub mode (platform repository)');
  const { platform, dataDir, snapshot } = await startPlatform('data-github');
  const localRepo = join(dataDir, 'repos', 'payment-terminal');
  const first = snapshot();
  check(first.mode === 'github' && !first.warning, 'github mode with no warning', { mode: first.mode, warning: first.warning });
  check(first.remote?.repo === REPO, 'remote with the repository', first.remote);
  check(tryGit(localRepo, ['remote']) === '', 'the local repository has no remote');
  check(refsOf(bare) === `refs/heads/main ${seedMain}`, 'start-up does not touch GitHub', refsOf(bare));
  check(writesSince(0).length === 0, 'no API writes at start-up', writesSince(0));
  check(platform.tools.get('bugs_merge_pr') === undefined, 'there is no tool for merging');
  localConfigs.push(readFileSync(join(localRepo, '.git', 'config'), 'utf8'));

  // 2 ─────────────────────────────────────────────────────────
  console.log('\n2. The agent opens the PR through the API only');
  const caseId = await runScenario(platform);
  const pr = snapshot().prs[0];
  check(pr?.status === 'open' && pr.github?.number === 1, 'PR opened with a GitHub number', pr?.github);
  check(fake.pulls[0]?.head === BRANCH && fake.pulls[0].base === 'main', 'PR from fix/… into main', fake.pulls[0]);
  check(fake.pulls[0]?.body.includes(PR_MARKER) && fake.pulls[0].body.includes('by hand'), 'the body says it is merged by hand', fake.pulls[0]?.body);
  check(git(bare, ['rev-parse', 'main']) === seedMain, 'GitHub main untouched');
  check(git(bare, ['rev-parse', `${BRANCH}^`]) === seedMain, 'the fix/… branch is one commit on top of main');
  const changed = git(bare, ['diff', '--name-only', 'main', BRANCH]).split('\n').sort();
  check(
    changed.join(',') === 'payment-terminal/package.json,payment-terminal/src/terminal.ts',
    'the commit only changes files in payment-terminal/',
    changed,
  );
  check(versionAt(bare, BRANCH) === '2.14.3', 'the branch carries payment-terminal 2.14.3', versionAt(bare, BRANCH));
  check(git(bare, ['show', `${BRANCH}:payment-terminal/src/terminal.ts`]).includes('this.finish();'), 'the branch carries the fix');
  check(git(bare, ['show', `${BRANCH}:README.md`]) === '# Agent platform', 'the rest of the repository stays the same');
  check(writesSince(0).every(allowedWrite), 'only permitted writes (tree, commit, fix/… ref, PR)', writesSince(0));
  check(platform.approvals.list({ caseId }).length === 0, 'no merge approvals');
  check(platform.cases.get(caseId)?.status === 'resolved', 'the agent finishes after opening the PR', platform.cases.get(caseId)?.status);
  check(/by hand on GitHub/.test(platform.cases.get(caseId)?.summary ?? ''), 'the summary leaves the merge to a person');
  check(
    !gitRuns.some((run) => run.args.some((arg) => ['push', 'fetch', 'ls-remote', 'pull', 'clone'].includes(arg))),
    'no git command against a remote',
  );

  // 3 ─────────────────────────────────────────────────────────
  console.log('\n3. Polling with the PR open and manual merge on GitHub');
  check((await syncGitHub(platform)) === true && snapshot().prs[0]?.status === 'open', 'not merged: still open and still being polled');
  humanMerge(fake.pulls[0]);
  const mergedMain = git(bare, ['rev-parse', 'main']);
  const writesBeforeClose = fake.requests.length;
  const more = await syncGitHub(platform);
  check(snapshot().prs[0]?.status === 'merged' && snapshot().version === '2.14.3', 'polling detects the merge: PR merged and 2.14.3', snapshot().version);
  check(domainEvents('code.fix_merged').length === 1 && domainEvents('code.fix_merged')[0].payload?.newVersion === '2.14.3', 'code.fix_merged with 2.14.3');
  check(git(localRepo, ['show', 'main:package.json']).includes('"version": "2.14.3"'), 'local main merged at 2.14.3');
  check(git(bare, ['rev-parse', 'main']) === mergedMain && writesSince(writesBeforeClose).length === 0, 'the close-out does not write to GitHub');
  check(more === false, 'with no open PRs, polling stops');
  await syncGitHub(platform);
  check(domainEvents('code.fix_merged').length === 1, 'a second poll does not repeat the close-out');

  // 4 ─────────────────────────────────────────────────────────
  console.log('\n4. Reset demo does not touch GitHub');
  const refsBeforeReset = refsOf(bare);
  const requestsBeforeReset = fake.requests.length;
  await platform.reset();
  check(snapshot().version === '2.14.2' && snapshot().prs.length === 0 && snapshot().mode === 'github', 'local goes back to 2.14.2 with no PRs');
  check(refsOf(bare) === refsBeforeReset, 'GitHub refs intact', refsOf(bare));
  check(writesSince(requestsBeforeReset).length === 0, 'no API writes on reset');

  // 5 ─────────────────────────────────────────────────────────
  console.log('\n5. With the fix already on GitHub main, no empty PR is opened');
  const caseSame = await runScenario(platform);
  check(snapshot().prs.length === 0, 'no PR is recorded', snapshot().prs);
  check(/already contains exactly these changes/.test(JSON.stringify(platform.cases.get(caseSame)?.timeline ?? [])), 'the reason is explained');
  check(git(bare, ['rev-parse', 'main']) === mergedMain, 'GitHub main untouched');

  // 6 ─────────────────────────────────────────────────────────
  console.log('\n6. Existing fix/… branch: it is rewritten and a new PR is opened');
  // A person reverts payment-terminal on main (outside the demo).
  git(bare, ['update-ref', 'refs/heads/main', seedMain]);
  await platform.reset();
  const oldBranch = git(bare, ['rev-parse', BRANCH]);
  const caseAgain = await runScenario(platform);
  const again = snapshot().prs[0];
  check(again?.github?.number === 2 && fake.pulls[1]?.state === 'open', 'PR #2 opened', again?.github);
  check(git(bare, ['rev-parse', BRANCH]) !== oldBranch && git(bare, ['rev-parse', `${BRANCH}^`]) === seedMain, 'fix/… rewritten on top of main');
  check(git(bare, ['rev-parse', 'main']) === seedMain, 'GitHub main untouched');
  check(platform.approvals.list({ caseId: caseAgain }).length === 0, 'no approvals');

  console.log('\n6b. PR closed on GitHub without merging');
  fake.pulls[1].state = 'closed';
  await syncGitHub(platform);
  check(snapshot().prs[0]?.status === 'closed' && snapshot().version === '2.14.2', 'PR closed and no new version', snapshot().prs[0]?.status);
  check(domainEvents('code.fix_merged').length === 1, 'no code.fix_merged');

  console.log('\n6c. GitHub main without the payment-terminal/ folder');
  const bareRef = git(bare, ['rev-parse', 'main']);
  const emptyTree = git(bare, ['mktree'], { input: '' });
  const noProduct = git(bare, ['commit-tree', emptyTree, '-p', bareRef, '-m', 'no product']);
  git(bare, ['update-ref', 'refs/heads/main', noProduct]);
  const refsNoProduct = refsOf(bare);
  const requestsNoProduct = fake.requests.length;
  await platform.reset();
  const caseNoProduct = await runScenario(platform);
  check(snapshot().prs.length === 0, 'the PR is not opened', snapshot().prs);
  check(/does not have the payment-terminal\/ folder/.test(JSON.stringify(platform.cases.get(caseNoProduct)?.timeline ?? [])), 'the missing folder is explained');
  check(refsOf(bare) === refsNoProduct && writesSince(requestsNoProduct).length === 0, 'GitHub untouched');
  git(bare, ['update-ref', 'refs/heads/main', bareRef]);

  // 7 ─────────────────────────────────────────────────────────
  console.log('\n7. Only fix/… branches');
  const link = linkFor(platform);
  const requestsBeforeGuard = fake.requests.length;
  for (const branch of ['main', 'feature/x', 'fix/']) {
    const refused = await link.publishFixBranch({ branch, files: [{ path: 'a.txt', content: 'x' }], message: 'x' }).then(
      () => undefined,
      (error: unknown) => error,
    );
    check(refused instanceof GuardError, `rejects branch "${branch}"`, refused && describeGitHubError(refused));
  }
  check(fake.requests.length === requestsBeforeGuard, 'no API requests');
  // A fix/… branch created by a person (its commit lacks the demo marker) is not rewritten.
  git(bare, ['update-ref', 'refs/heads/fix/by-a-person', seedMain]);
  const humanRefused = await link
    .publishFixBranch({ branch: 'fix/by-a-person', files: [{ path: 'a.txt', content: 'x' }], message: 'x' })
    .then(() => undefined, (error: unknown) => error);
  check(humanRefused instanceof GuardError, 'does not rewrite a person\'s fix/… branch', humanRefused && describeGitHubError(humanRefused));
  check(git(bare, ['rev-parse', 'fix/by-a-person']) === seedMain, 'the person\'s branch stays the same');
  check(git(bare, ['log', '-1', '--format=%B', BRANCH]).includes(COMMIT_TRAILER), 'demo commits carry their marker');
  check(writesSince(0).every(allowedWrite), 'across the whole run, only permitted writes', writesSince(0).filter((r) => !allowedWrite(r)));
  localConfigs.push(readFileSync(join(localRepo, '.git', 'config'), 'utf8'));
  await platform.shutdown();

  // 8 ─────────────────────────────────────────────────────────
  console.log('\n8. Invalid token');
  process.env.GITHUB_TOKEN = WRONG_TOKEN;
  const refsInvalid = refsOf(bare);
  const invalid = await startPlatform('data-invalid');
  const invalidSnap = invalid.snapshot();
  check(invalidSnap.mode === 'local' && invalidSnap.warning?.includes('token'), 'falls back to local mode with a warning about the token', invalidSnap.warning);
  check(!JSON.stringify(invalid.platform.notifications.list()).includes(WRONG_TOKEN), 'the warning does not contain the token');
  check(refsOf(bare) === refsInvalid, 'GitHub is not touched');
  const localCase = await runScenario(invalid.platform);
  check(invalid.snapshot().prs[0]?.status === 'open' && !invalid.snapshot().prs[0]?.github && localCase, 'the demo keeps working locally');
  await invalid.platform.shutdown();
  process.env.GITHUB_TOKEN = TOKEN;

  // 9 ─────────────────────────────────────────────────────────
  console.log('\n9. The token does not leak anywhere');
  check(fake.requests.some((r) => r.authorization === `token ${TOKEN}`), 'the API receives the token in the header');
  check(!describeGitHubError(new Error(`failure with ${TOKEN}`)).includes(TOKEN), 'errors are scrubbed of the token');
  const haystacks: [string, string][] = [
    ['snapshots', JSON.stringify(snapshots)],
    ['notifications', JSON.stringify(platforms.flatMap((p) => p.notifications.list()))],
    ['cases and traces', JSON.stringify(platforms.flatMap((p) => p.cases.list()))],
    ['events', JSON.stringify(events)],
    ['git: arguments and output', JSON.stringify(gitRuns)],
    ['.git/config', localConfigs.join('\n')],
    ['PR bodies', JSON.stringify(fake.pulls)],
    ['console output', captured.join('')],
  ];
  for (const [label, text] of haystacks) {
    check(text.length > 0 && ![TOKEN, WRONG_TOKEN].some((secret) => text.includes(secret)), `no token in ${label}`);
  }
} catch (error) {
  failures++;
  console.error('\nUnexpected error:', error instanceof Error ? error.stack : error);
} finally {
  setGitObserver(undefined);
  for (const platform of platforms) await platform.shutdown().catch(() => undefined);
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await rm(tmpRoot, { recursive: true, force: true });
}

console.log(existsSync(tmpRoot) ? `\nCould not delete ${tmpRoot}` : '\nTemporary files deleted.');
console.log(failures === 0 ? 'All good.' : `${failures} checks failed.`);
process.exit(failures === 0 ? 0 : 1);
