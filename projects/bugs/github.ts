/**
 * Optional GitHub connection: the platform repository (monorepo), where the product maintained
 * by the code agent lives in the `payment-terminal/` folder.
 *
 * Enabled with GITHUB_TOKEN (and DEMO_GITHUB other than `off`). The repository is GITHUB_REPO or,
 * failing that, the GitHub `origin` of the platform repository itself. Without it, or if anything fails
 * while connecting, the project works locally exactly as usual.
 *
 * The local repository `<dataDir>/repos/payment-terminal` is local ONLY (no remote). Opening a PR
 * uses the GitHub API alone: a commit is created with the changed files of the fix branch, placed
 * under `payment-terminal/`, on top of the tip of the base branch; the `fix/…` branch is created (or
 * updated) and the PR is opened. Nothing else writes to GitHub:
 * - the base branch is never touched, nor any branch not starting with `fix/`, nor a `fix/…` one that
 *   the demo did not create;
 * - nothing is ever merged: a person reviews the PR and merges it by hand on GitHub. Polling detects
 *   it and does the close-out locally (new version, `code.fix_merged`);
 * - "Reset demo" does not touch GitHub.
 *
 * Security: the token is only read from `process.env` and only Octokit uses it. It never goes into
 * arguments, URLs, traces, notifications, snapshots or results the model sees.
 */
import { execFile } from 'node:child_process';
import { Octokit } from '@octokit/rest';
import type { PlatformApi } from '../../platform/contracts.ts';
import { childEnv, redact, registerSecret } from './redact.ts';
import { COMPONENT, PROJECT_ID, type CiStatus, type GitHubPullRequest } from './state.ts';

/** Marker in the body of the PRs the demo opens (avoids depending on labels). */
export const PR_MARKER = '<!-- agents-demo -->';

/**
 * Marker in the message of the commits the demo creates on GitHub. An existing `fix/…` branch is only
 * rewritten if its last commit carries it: a person's work is never overwritten.
 */
export const COMMIT_TRAILER = 'Agents-Demo: payment-terminal';

/** Product folder inside the platform repository. */
export const REMOTE_DIR = COMPONENT;

/** The only kind of branch the demo creates or updates on GitHub. */
export const FIX_BRANCH_PREFIX = 'fix/';

const API_TIMEOUT_MS = 15_000;
export const POLL_INTERVAL_MS = 10_000;

export type GitHubMode = 'local' | 'github';

export interface GitHubSettings {
  owner: string;
  name: string;
  /** `owner/name` */
  repo: string;
  baseBranch: string;
  apiUrl: string;
  htmlUrl: string;
}

export interface RemotePull {
  number: number;
  url: string;
  state: 'open' | 'closed';
  merged: boolean;
  headSha: string;
}

/** Operation the demo refuses to do on GitHub (for example, writing outside `fix/…`). */
export class GuardError extends Error {}

/** File of the fix branch for the GitHub commit. `content: null` = deleted. */
export interface BranchFile {
  /** Path relative to the payment-terminal root. */
  path: string;
  content: string | null;
  mode?: '100644' | '100755';
}

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]']);

const silentLog = { debug() {}, info() {}, warn() {}, error() {} };

/** HTTP status of an Octokit error, if it has one. */
function statusOf(error: unknown): number | undefined {
  const status = (error as { status?: unknown })?.status;
  return typeof status === 'number' ? status : undefined;
}

/** API message without secrets and without the documentation URL. */
function apiMessage(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error);
  return redact(text.replace(/\s*-\s*https:\/\/docs\.github\.com\S*/g, '').trim());
}

/** Plain-English explanation of a GitHub or git error, without secrets. */
export function describeGitHubError(error: unknown): string {
  if (error instanceof GuardError) return redact(error.message);
  const status = statusOf(error);
  const detail = apiMessage(error);
  switch (status) {
    case 401:
      return 'GitHub rejects the token (it is invalid or has expired).';
    case 403:
      return `GitHub denies the operation: the token lacks permissions or the rate limit has been exceeded (${detail}).`;
    case 404:
      return 'GitHub cannot find the resource: the repository does not exist or the token has no access to it.';
    case 405:
      return `GitHub does not allow the operation (${detail}).`;
    case 409:
      return `Conflict on GitHub (${detail}).`;
    case 422:
      return `GitHub does not accept the request (${detail}).`;
    default:
      if (status && status >= 500 && !/fetch failed|ENOTFOUND|ECONNREFUSED|ETIMEDOUT|aborted/i.test(detail)) {
        return `GitHub error (${status}): ${detail}`;
      }
      if (/fetch failed|ENOTFOUND|ECONNREFUSED|ECONNRESET|ETIMEDOUT|EAI_AGAIN|aborted|timeout/i.test(detail)) {
        return `No connection to GitHub (${detail}).`;
      }
      return detail;
  }
}

function requestOptions() {
  return { request: { signal: AbortSignal.timeout(API_TIMEOUT_MS) } };
}

/**
 * `owner/name` of the platform repository's `origin` if it points to github.com. Used when there is no
 * GITHUB_REPO: everything lives in the same repository (the product, in `payment-terminal/`). Only reads
 * local git configuration (no network) and never shows the URL, which might carry credentials.
 */
function platformOriginRepo(rootDir: string): Promise<string | undefined> {
  return new Promise((resolve) => {
    execFile(
      'git',
      ['remote', 'get-url', 'origin'],
      { cwd: rootDir, env: childEnv({ GIT_TERMINAL_PROMPT: '0' }), timeout: 5_000, encoding: 'utf8' },
      (error, stdout) => {
        const match = error ? null : /github\.com[/:]([^/\s]+)\/([^/\s]+?)(?:\.git)?\/?$/.exec(String(stdout).trim());
        resolve(match ? `${match[1]}/${match[2]}` : undefined);
      },
    );
  });
}

export class GitHubLink {
  mode: GitHubMode = 'local';
  /** Warning shown in the console when GitHub is configured but cannot be used. */
  warning?: string;
  /** There is GitHub configuration (even if it could not be used). */
  configured = false;
  settings?: GitHubSettings;
  timer?: NodeJS.Timeout;
  stopped = false;

  #token?: string;
  #octokit?: Octokit;

  constructor(readonly platform: PlatformApi) {}

  get remote(): { repo: string; url: string } | undefined {
    return this.mode === 'github' && this.settings ? { repo: this.settings.repo, url: this.settings.htmlUrl } : undefined;
  }

  // ── Configuration and validation ───────────────────────────

  /**
   * Reads the configuration from the environment and validates the token against the repository. Returns
   * the settings if GitHub mode can go ahead; otherwise sets `warning` (if there was configuration) and null.
   * Does not touch the repository: the mode switches to `github` with `activate()`.
   */
  async connect(): Promise<GitHubSettings | null> {
    this.mode = 'local';
    this.warning = undefined;
    this.configured = false;
    this.settings = undefined;
    this.#token = undefined;
    this.#octokit = undefined;

    const token = process.env.GITHUB_TOKEN?.trim();
    const switchedOff = process.env.DEMO_GITHUB?.trim().toLowerCase() === 'off';
    if (!token || switchedOff) return null;
    // Without GITHUB_REPO, the platform repository (its GitHub `origin`).
    const repoName = process.env.GITHUB_REPO?.trim() || (await platformOriginRepo(this.platform.rootDir));
    if (!repoName) return null;

    registerSecret(token);
    this.configured = true;

    const match = /^([A-Za-z0-9](?:[A-Za-z0-9-]{0,38}))\/([A-Za-z0-9._-]{1,100})$/.exec(repoName.replace(/\.git$/, ''));
    if (!match) {
      this.warning = 'GITHUB_REPO must have the form owner/name. The Code project is working locally.';
      return null;
    }
    const [, owner, name] = match;
    const repo = `${owner}/${name}`;

    const baseBranch = process.env.GITHUB_BASE_BRANCH?.trim() || 'main';
    if (!/^[A-Za-z0-9][A-Za-z0-9._/-]{0,99}$/.test(baseBranch) || baseBranch.includes('..')) {
      this.warning = 'GITHUB_BASE_BRANCH is not a valid branch name. The Code project is working locally.';
      return null;
    }

    const apiUrl = (process.env.GITHUB_API_URL?.trim() || 'https://api.github.com').replace(/\/+$/, '');
    let parsedApi: URL;
    try {
      parsedApi = new URL(apiUrl);
    } catch {
      this.warning = 'GITHUB_API_URL is not a valid URL. The Code project is working locally.';
      return null;
    }
    if (parsedApi.username || parsedApi.password) {
      this.warning = 'GITHUB_API_URL cannot carry credentials: the token goes only in GITHUB_TOKEN. The Code project is working locally.';
      return null;
    }
    // The token travels in a header: never in clear text over the network (http only to this machine, for testing).
    if (parsedApi.protocol !== 'https:' && !(parsedApi.protocol === 'http:' && LOOPBACK_HOSTS.has(parsedApi.hostname))) {
      this.warning = 'GITHUB_API_URL must be https:// (http:// only to 127.0.0.1 or localhost, for testing). The Code project is working locally.';
      return null;
    }
    const octokit = new Octokit({ auth: token, baseUrl: apiUrl, userAgent: 'agents-demo', log: silentLog });
    let htmlUrl = `https://github.com/${owner}/${name}`;
    try {
      const { data } = await octokit.repos.get({ owner, repo: name, ...requestOptions() });
      if (data.permissions?.push !== true) {
        this.warning = `The token does not have write permission on ${repo}. The Code project is working locally.`;
        return null;
      }
      if (data.archived) {
        this.warning = `The repository ${repo} is archived and accepts no changes. The Code project is working locally.`;
        return null;
      }
      if (typeof data.html_url === 'string') htmlUrl = data.html_url;
    } catch (error) {
      this.warning = `Cannot use GitHub (${repo}): ${describeGitHubError(error)} The Code project is working locally.`;
      return null;
    }

    this.#token = token;
    this.#octokit = octokit;
    this.settings = { owner, name, repo, baseBranch, apiUrl, htmlUrl };
    return this.settings;
  }

  activate(): void {
    if (this.settings && this.#octokit) {
      this.mode = 'github';
      this.warning = undefined;
    }
  }

  /** Goes back to local mode with a visible warning (console, notification and snapshot). */
  fallback(reason: string): void {
    this.mode = 'local';
    this.warning = redact(reason);
  }

  /** Publishes the current warning as a notification and in the server terminal. */
  announceWarning(): void {
    if (!this.warning) return;
    console.warn(`[bugs] ${this.warning}`);
    this.platform.notifications.push({
      level: 'warning',
      title: 'GitHub: the Code project is working locally',
      detail: this.warning,
      project: PROJECT_ID,
    });
  }

  private api(): { octokit: Octokit; settings: GitHubSettings } {
    if (!this.#octokit || !this.settings) throw new Error('GitHub is not connected.');
    return { octokit: this.#octokit, settings: this.settings };
  }

  // ── Fix branch through the API ─────────────────────────────

  /**
   * Publishes the fix branch on GitHub through the API only: a commit whose parent is the current tip of
   * the base branch, with the given files under `payment-terminal/`, and the ref
   * `refs/heads/<branch>` pointing to it (created, or rewritten if it already existed). Only accepts
   * `fix/…` branches other than the base: never touches the base or other branches. Returns the commit sha.
   */
  async publishFixBranch(input: { branch: string; files: BranchFile[]; message: string }): Promise<string> {
    const { octokit, settings } = this.api();
    const common = { owner: settings.owner, repo: settings.name };
    const { branch } = input;
    if (
      !branch.startsWith(FIX_BRANCH_PREFIX) ||
      branch === settings.baseBranch ||
      branch.length <= FIX_BRANCH_PREFIX.length ||
      branch.includes('..') ||
      !/^[A-Za-z0-9._/-]+$/.test(branch)
    ) {
      throw new GuardError(`The demo only writes ${FIX_BRANCH_PREFIX}… branches to GitHub; "${branch}" is not pushed.`);
    }
    if (!input.files.length) throw new Error(`Branch ${branch} has no changes to push.`);

    const { data: baseRef } = await octokit.git.getRef({ ...common, ref: `heads/${settings.baseBranch}`, ...requestOptions() });
    const baseSha = baseRef.object.sha;
    const { data: baseCommit } = await octokit.git.getCommit({ ...common, commit_sha: baseSha, ...requestOptions() });
    // The product must already be on the base branch: otherwise the PR would create a half-complete folder.
    try {
      await octokit.repos.getContent({ ...common, path: `${REMOTE_DIR}/package.json`, ref: baseSha, ...requestOptions() });
    } catch (error) {
      if (statusOf(error) !== 404) throw error;
      throw new GuardError(
        `The ${settings.baseBranch} branch of ${settings.repo} does not have the ${REMOTE_DIR}/ folder: push it to GitHub before opening PRs.`,
      );
    }

    const tree = input.files.map((file) => {
      const path = `${REMOTE_DIR}/${file.path.replace(/^\/+/, '')}`;
      const mode = file.mode ?? '100644';
      return file.content === null
        ? { path, mode, type: 'blob' as const, sha: null }
        : { path, mode, type: 'blob' as const, content: file.content };
    });
    const { data: newTree } = await octokit.git.createTree({
      ...common,
      base_tree: baseCommit.tree.sha,
      tree,
      ...requestOptions(),
    });
    if (newTree.sha === baseCommit.tree.sha) {
      throw new Error(
        `The ${REMOTE_DIR}/ folder of ${settings.baseBranch} on GitHub already contains exactly these changes: there is nothing to propose.`,
      );
    }
    const { data: commit } = await octokit.git.createCommit({
      ...common,
      message: `${input.message.trim()}\n\n${COMMIT_TRAILER}`,
      tree: newTree.sha,
      parents: [baseSha],
      ...requestOptions(),
    });

    try {
      await octokit.git.createRef({ ...common, ref: `refs/heads/${branch}`, sha: commit.sha, ...requestOptions() });
    } catch (error) {
      if (statusOf(error) !== 422 || !/already exists/i.test(apiMessage(error))) throw error;
      // Leftovers from an earlier run with the same name: the fix/… branch is rewritten, but only if the
      // demo left it there (its last commit carries the marker). A person's branch is not touched.
      const { data: current } = await octokit.git.getRef({ ...common, ref: `heads/${branch}`, ...requestOptions() });
      const { data: head } = await octokit.git.getCommit({ ...common, commit_sha: current.object.sha, ...requestOptions() });
      if (!head.message?.includes(COMMIT_TRAILER)) {
        throw new GuardError(
          `Branch ${branch} already exists in ${settings.repo} and the demo did not create it: it is not rewritten. Use another fix/… branch name.`,
        );
      }
      await octokit.git.updateRef({ ...common, ref: `heads/${branch}`, sha: commit.sha, force: true, ...requestOptions() });
    }
    return commit.sha;
  }

  // ── Pull requests ──────────────────────────────────────────

  /**
   * Creates the PR, or updates title and body if the demo already had one open for the branch. A PR
   * opened by a person for that branch is reused as is, without editing. Never merges or closes.
   */
  async openPull(input: { number?: number; branch: string; title: string; body: string }): Promise<GitHubPullRequest> {
    const { octokit, settings } = this.api();
    const common = { owner: settings.owner, repo: settings.name };

    let number = input.number;
    if (number) {
      const { data } = await octokit.pulls.get({ ...common, pull_number: number, ...requestOptions() });
      if (data.state !== 'open' || data.head?.ref !== input.branch || !data.body?.includes(PR_MARKER)) number = undefined;
    }
    if (!number) {
      const { data: existing } = await octokit.pulls.list({
        ...common,
        state: 'open',
        head: `${settings.owner}:${input.branch}`,
        per_page: 10,
        ...requestOptions(),
      });
      const found = existing.find((pull) => pull.head?.ref === input.branch);
      if (found && !found.body?.includes(PR_MARKER)) return { number: found.number, url: found.html_url, ci: 'none' };
      number = found?.number;
    }

    if (number) {
      const { data } = await octokit.pulls.update({
        ...common,
        pull_number: number,
        title: input.title,
        body: input.body,
        ...requestOptions(),
      });
      return { number: data.number, url: data.html_url, ci: 'none' };
    }
    // Right after creating the branch GitHub sometimes does not recognise it yet (422): retry a couple of times.
    for (let attempt = 0; ; attempt++) {
      try {
        const { data } = await octokit.pulls.create({
          ...common,
          title: input.title,
          body: input.body,
          head: input.branch,
          base: settings.baseBranch,
          ...requestOptions(),
        });
        return { number: data.number, url: data.html_url, ci: 'none' };
      } catch (error) {
        const retry = statusOf(error) === 422 && !/already exists/i.test(apiMessage(error)) && attempt < 2;
        if (!retry) throw error;
        await new Promise((resolve) => setTimeout(resolve, this.platform.fast ? 50 : 2_000));
      }
    }
  }

  async getPull(number: number): Promise<RemotePull> {
    const { octokit, settings } = this.api();
    const { data } = await octokit.pulls.get({
      owner: settings.owner,
      repo: settings.name,
      pull_number: number,
      ...requestOptions(),
    });
    return {
      number: data.number,
      url: data.html_url,
      state: data.state === 'open' ? 'open' : 'closed',
      merged: Boolean(data.merged),
      headSha: data.head.sha,
    };
  }

  /**
   * CI result of a commit. The demo adds no CI to the repository, so normally the commit has no
   * checks: that is `none`, not a failure. Check runs are asked for once; only if the API does not
   * allow reading them (403, or 404 on old installations) are GitHub Actions looked at too.
   * An empty list is an answer, not a reason to keep looking.
   */
  async ciStatus(sha: string): Promise<CiStatus> {
    const { octokit, settings } = this.api();
    const common = { owner: settings.owner, repo: settings.name };

    try {
      const { data } = await octokit.checks.listForRef({ ...common, ref: sha, per_page: 100, ...requestOptions() });
      return summarize(data.check_runs.map((run) => ({ status: run.status, conclusion: run.conclusion }))) ?? 'none';
    } catch (error) {
      const code = statusOf(error);
      if (code !== 403 && code !== 404) return 'none';
    }

    try {
      const { data } = await octokit.actions.listWorkflowRunsForRepo({
        ...common,
        head_sha: sha,
        per_page: 50,
        ...requestOptions(),
      });
      return summarize(data.workflow_runs.map((run) => ({ status: run.status, conclusion: run.conclusion }))) ?? 'none';
    } catch {
      return 'none';
    }
  }

  // ── Polling ────────────────────────────────────────────────

  #tick?: () => Promise<boolean>;
  #running = false;
  #again = false;

  /** Polling function: returns whether to keep polling (there are PRs still open on GitHub). */
  setTicker(tick: () => Promise<boolean>): void {
    this.#tick = tick;
  }

  /** Schedules a poll (every ~10 s) if there is GitHub, it is not fast mode and it has not been stopped. */
  schedule(delayMs = POLL_INTERVAL_MS): void {
    if (this.stopped || this.platform.fast || this.mode !== 'github' || !this.#tick) return;
    if (this.#running) {
      this.#again = true;
      return;
    }
    if (this.timer) return;
    this.timer = setTimeout(async () => {
      this.timer = undefined;
      this.#running = true;
      this.#again = false;
      let again = true;
      try {
        again = await this.#tick!();
      } catch (error) {
        console.warn(`[bugs] GitHub polling: ${describeGitHubError(error)}`);
      } finally {
        this.#running = false;
      }
      if (again || this.#again) this.schedule();
    }, delayMs);
    this.timer.unref?.();
  }

  stopPolling(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = undefined;
  }
}

const FAILED = new Set(['failure', 'cancelled', 'timed_out', 'action_required', 'startup_failure', 'stale']);

/** null if there are no runs. */
function summarize(runs: { status?: string | null; conclusion?: string | null }[]): CiStatus | null {
  if (!runs.length) return null;
  if (runs.some((run) => run.conclusion && FAILED.has(run.conclusion))) return 'failure';
  if (runs.some((run) => run.status !== 'completed')) return 'pending';
  return 'success';
}

const links = new Map<PlatformApi, GitHubLink>();

export function linkFor(platform: PlatformApi): GitHubLink {
  let link = links.get(platform);
  if (!link) {
    link = new GitHubLink(platform);
    links.set(platform, link);
  }
  return link;
}

/** Stops all polling (ProjectModule.stop does not receive the platform). */
export function stopAllLinks(): void {
  for (const link of links.values()) {
    link.stopped = true;
    link.stopPolling();
  }
}
