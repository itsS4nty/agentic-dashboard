/**
 * Code agent tools over the real payment-terminal repository.
 * The read ones change nothing; the code ones create branches and PRs. The agent never merges:
 * a person merges the PR by hand on GitHub and polling (sync.ts) does the close-out locally.
 * With GitHub connected (github.ts), opening the PR creates the `fix/…` branch and the PR in the
 * platform repository, with the changes under `payment-terminal/`, through the API only.
 */
import type { PlatformApi, ToolDefinition, ToolResult } from '../../platform/contracts.ts';
import { describeGitHubError, FIX_BRANCH_PREFIX, linkFor, PR_MARKER, REMOTE_DIR, type BranchFile } from './github.ts';
import { repoFor, TEST_COMMAND, type TerminalRepo, type TestRun } from './repo.ts';
import {
  COMPONENT,
  PROJECT_ID,
  bumpPatch,
  clip,
  getState,
  saveState,
  type GitHubPullRequest,
  type PullRequest,
  type TestSummary,
} from './state.ts';

const BRANCH_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,79}$/;
const MAX_FILES_PER_FIX = 20;

function fail(content: string, data?: unknown): ToolResult {
  return { ok: false, content, data };
}

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function branchProblem(branch: string): string | null {
  const invalid =
    !BRANCH_PATTERN.test(branch) ||
    branch.includes('..') ||
    branch.includes('//') ||
    branch.endsWith('/') ||
    branch.endsWith('.lock');
  if (invalid) return `Invalid branch name: "${branch}". Use something like fix/short-description.`;
  if (branch === 'main') return 'No writing straight to main: work on a fix/… branch';
  if (!branch.startsWith(FIX_BRANCH_PREFIX) || branch.length <= FIX_BRANCH_PREFIX.length) {
    return `The branch must start with ${FIX_BRANCH_PREFIX} (for example, fix/short-description).`;
  }
  return null;
}

function plural(n: number, one: string, many: string): string {
  return n === 1 ? one : many;
}

function testLine(run: TestSummary): string {
  return `${run.passed} passed, ${run.failed} failed`;
}

function describeTestRun(branch: string, run: TestRun): string {
  const lines = [`Tests on ${branch} (${TEST_COMMAND}): ${testLine(run)}.`];
  if (run.failures.length) lines.push(`Failing tests: ${run.failures.map((name) => `"${name}"`).join(', ')}.`);
  lines.push('', 'Output:', clip(run.output, 3500));
  return lines.join('\n');
}

const toSummary = (run: TestRun): TestSummary => ({ passed: run.passed, failed: run.failed, output: run.output });

function diffStats(diff: string): { added: number; removed: number } {
  let added = 0;
  let removed = 0;
  for (const line of diff.split('\n')) {
    if (line.startsWith('+') && !line.startsWith('+++')) added++;
    if (line.startsWith('-') && !line.startsWith('---')) removed++;
  }
  return { added, removed };
}

function linkCaseToPr(platform: PlatformApi, caseId: string, prId: string): void {
  const found = platform.cases.get(caseId);
  if (found) platform.cases.update(caseId, { data: { ...found.data, prId } });
}

/**
 * Leaves on the branch a commit that bumps the patch version relative to main, so that merging is
 * releasing. If the branch already carries another version (earlier commit or agent change), does nothing.
 */
async function ensureReleaseCommit(repo: TerminalRepo, branch: string): Promise<string | null> {
  const mainVersion = await repo.readVersion();
  return repo.onBranch(branch, async () => {
    if ((await repo.readVersion()) !== mainVersion) return null;
    const next = bumpPatch(mainVersion);
    await repo.writeVersion(next);
    await repo.git(['add', 'package.json']);
    await repo.git(['commit', '-q', '-m', `release: ${COMPONENT} ${next}`]);
    return next;
  });
}

/** Files on the branch that differ from main, with their final content (null = deleted). */
async function changedFiles(repo: TerminalRepo, branch: string): Promise<BranchFile[]> {
  const { stdout } = await repo.git(['diff', '--name-status', '--no-renames', '-z', `main...${branch}`]);
  const parts = stdout.split('\0').filter(Boolean);
  const files: BranchFile[] = [];
  for (let i = 0; i + 1 < parts.length; i += 2) {
    const status = parts[i];
    const path = parts[i + 1];
    if (status.startsWith('D')) {
      files.push({ path, content: null });
      continue;
    }
    const { stdout: entry } = await repo.git(['ls-tree', branch, '--', path]);
    const mode = entry.startsWith('100755') ? '100755' : '100644';
    const { stdout: content } = await repo.git(['show', `${branch}:${path}`]);
    files.push({ path, content, mode });
  }
  return files;
}

/** Commit message on GitHub: the messages of the branch commits, in order. */
async function branchMessage(repo: TerminalRepo, branch: string, title: string): Promise<string> {
  const { stdout } = await repo.git(['log', '--reverse', '--format=%B', `main..${branch}`]);
  return stdout.trim() || title;
}

/** PR body on GitHub: agent description, local tests and the demo marker. */
function pullBody(description: string, before: TestSummary, after: TestSummary, branch: string): string {
  return [
    description,
    '',
    '---',
    '',
    `**Local tests** · \`main\`: ${testLine(before)} → \`${branch}\`: ${testLine(after)}.`,
    '',
    `**Merged by hand.** The demo's code agent opens this PR with the changes in \`${REMOTE_DIR}/\`. ` +
      'The agent does not merge it: a person reviews it and merges it by hand here, on GitHub. Once the merge is detected, ' +
      `the demo releases the new version of ${COMPONENT} and rolls it out to the payment terminals.`,
    '',
    PR_MARKER,
  ].join('\n');
}

const listFiles: ToolDefinition<Record<string, never>> = {
  name: 'bugs_list_files',
  project: PROJECT_ID,
  risk: 'read',
  description:
    'Lists the files of the payment-terminal repository (main branch) with their line counts. Does not include .git or node_modules.',
  inputSchema: { type: 'object', properties: {} },
  async handler(_input, { platform }) {
    const repo = repoFor(platform);
    const files = await repo.exclusive(() => repo.listFiles());
    return {
      ok: true,
      content: `Repository ${COMPONENT} (main), ${files.length} files:\n${files
        .map((file) => `- ${file.path} (${file.lines} lines)`)
        .join('\n')}`,
      data: { files },
    };
  },
};

const readFileTool: ToolDefinition<{ path: string }> = {
  name: 'bugs_read_file',
  project: PROJECT_ID,
  risk: 'read',
  description:
    'Reads a file of the payment-terminal repository on the main branch and returns it with line numbers. ' +
    '`path` is relative to the repository root (for example, src/terminal.ts). Rejects paths outside the repository.',
  inputSchema: {
    type: 'object',
    properties: { path: { type: 'string', description: 'Path relative to the repository root.' } },
    required: ['path'],
  },
  async handler(input, { platform }) {
    const repo = repoFor(platform);
    try {
      const relative = repo.relative(input?.path);
      const content = await repo.exclusive(() => repo.readText(relative));
      const lines = content.split('\n');
      if (lines.at(-1) === '') lines.pop();
      const width = String(lines.length).length;
      const numbered = lines.map((line, i) => `${String(i + 1).padStart(width, ' ')} | ${line}`).join('\n');
      return {
        ok: true,
        content: `${relative} (${lines.length} lines, main branch):\n${numbered}`,
        data: { path: relative, content },
      };
    } catch (error) {
      return fail((error as Error).message);
    }
  },
};

const searchCode: ToolDefinition<{ query: string }> = {
  name: 'bugs_search_code',
  project: PROJECT_ID,
  risk: 'read',
  description:
    'Searches for a text (case-insensitive) in every file of the payment-terminal repository on main and ' +
    'returns the lines containing it as file:line. Useful for finding where a symptom is handled.',
  inputSchema: {
    type: 'object',
    properties: { query: { type: 'string', description: 'Literal text to search for, for example "timeout".' } },
    required: ['query'],
  },
  async handler(input, { platform }) {
    const query = text(input?.query);
    if (query.length < 2) return fail('The search needs at least 2 characters.');
    const repo = repoFor(platform);
    const { matches, truncated } = await repo.exclusive(() => repo.search(query));
    if (!matches.length) {
      return { ok: true, content: `No matches for "${query}" in ${COMPONENT}.`, data: { query, matches } };
    }
    const lines = matches.map((match) => `${match.path}:${match.line}: ${match.text}`);
    return {
      ok: true,
      content:
        `${matches.length} matches for "${query}"${truncated ? ' (showing the first ones)' : ''}:\n` +
        lines.join('\n'),
      data: { query, matches, truncated },
    };
  },
};

const runTests: ToolDefinition<{ branch?: string }> = {
  name: 'bugs_run_tests',
  project: PROJECT_ID,
  risk: 'read',
  description:
    `Runs the payment-terminal tests (${TEST_COMMAND}) on main or on the given branch and returns how many ` +
    'pass, how many fail, which tests fail and the output. Use it to reproduce a bug before touching code and ' +
    'to check a fix before opening a PR.',
  inputSchema: {
    type: 'object',
    properties: { branch: { type: 'string', description: 'Branch to run the tests on. Defaults to main.' } },
  },
  async handler(input, { platform }) {
    const branch = text(input?.branch) || 'main';
    const repo = repoFor(platform);
    return repo.exclusive(async () => {
      if (branch !== 'main' && (branchProblem(branch) || !(await repo.branchExists(branch)))) {
        return fail(`Branch "${branch}" does not exist. Available branches: ${(await repo.branches()).join(', ')}.`);
      }
      const run = await repo.onBranch(branch, () => repo.runTests());
      return { ok: true, content: describeTestRun(branch, run), data: { branch, ...run } };
    });
  },
};

interface ProposeFixInput {
  branch: string;
  files: { path: string; content: string }[];
  commitMessage: string;
}

const proposeFix: ToolDefinition<ProposeFixInput> = {
  name: 'bugs_propose_fix',
  project: PROJECT_ID,
  risk: 'code',
  description:
    'Creates a branch from main (or adds a commit if the branch already exists), writes the COMPLETE content of each ' +
    'given file and commits. It never touches main. Returns the cumulative diff of the branch against main. ' +
    'The branch must start with fix/. Change only what is strictly needed to fix the bug.',
  inputSchema: {
    type: 'object',
    properties: {
      branch: { type: 'string', description: 'Branch name, for example fix/terminal-timeout.' },
      files: {
        type: 'array',
        description: 'Files to write, each with its complete final content.',
        items: {
          type: 'object',
          properties: {
            path: { type: 'string', description: 'Path relative to the repository root.' },
            content: { type: 'string', description: 'Complete content of the file.' },
          },
          required: ['path', 'content'],
        },
      },
      commitMessage: { type: 'string', description: 'Commit message: short first line and an explanation of why.' },
    },
    required: ['branch', 'files', 'commitMessage'],
  },
  describe(input) {
    const paths = Array.isArray(input?.files) ? input.files.map((file) => file?.path).join(', ') : '';
    return `Create a commit on branch ${input?.branch} (${paths})`;
  },
  async handler(input, { platform }) {
    const branch = text(input?.branch);
    const problem = branchProblem(branch);
    if (problem) return fail(problem);
    const files = Array.isArray(input?.files) ? input.files : [];
    if (!files.length) return fail('Give at least one file with its complete content.');
    if (files.length > MAX_FILES_PER_FIX) return fail(`Too many files (${files.length}); a minimal fix should not touch that many.`);
    if (files.some((file) => typeof file?.path !== 'string' || typeof file?.content !== 'string')) {
      return fail('Each file needs "path" and "content" as text.');
    }
    const commitMessage = text(input?.commitMessage);
    if (!commitMessage) return fail('commitMessage is missing.');

    const repo = repoFor(platform);
    return repo.exclusive(async () => {
      let normalized: { path: string; content: string }[];
      try {
        normalized = files.map((file) => ({ path: repo.relative(file.path), content: file.content }));
      } catch (error) {
        return fail((error as Error).message);
      }
      const paths = normalized.map((file) => file.path);

      const existed = await repo.branchExists(branch);
      if (!existed) await repo.git(['branch', branch, 'main']);

      let commit: string | null;
      try {
        commit = await repo.onBranch(branch, async () => {
          await repo.writeFiles(normalized);
          await repo.git(['add', '-A', '--', ...paths]);
          const status = await repo.git(['status', '--porcelain']);
          if (!status.stdout.trim()) return null;
          await repo.git(['commit', '-q', '-m', commitMessage]);
          return repo.headCommit();
        });
      } catch (error) {
        if (!existed) await repo.git(['branch', '-q', '-D', branch], { allowFailure: true });
        throw error;
      }

      if (!commit && !existed) {
        await repo.git(['branch', '-q', '-D', branch]);
        return fail('The proposed files are identical to main: there is nothing to change.');
      }

      const diff = await repo.diff(branch);
      saveState(platform, { branches: await repo.branches() });
      const { added, removed } = diffStats(diff);
      const headline = commit
        ? `Commit ${commit} on branch ${branch} (${existed ? 'existing branch' : 'new, created from main'}): ${paths.join(', ')}.`
        : `Branch ${branch} already contained exactly these changes; there is no new commit.`;

      return {
        ok: true,
        content: `${headline}\nDiff against main: +${added} −${removed} lines.\n\n${clip(diff, 4000)}`,
        data: { branch, commit, files: paths, diff },
      };
    });
  },
};

interface OpenPrInput {
  branch: string;
  title: string;
  description: string;
}

const openPr: ToolDefinition<OpenPrInput> = {
  name: 'bugs_open_pr',
  project: PROJECT_ID,
  risk: 'code',
  description:
    'Opens a pull request from the branch into main: runs the tests on main and on the branch, adds to the branch a commit ' +
    'that bumps the patch version (so merging is releasing), computes the diff and records the PR. If a ' +
    'GitHub repository is connected, it creates the branch and the PR there. If any test fails on the branch, the PR is not ' +
    'opened. It is the last step of the agent: a person reviews the PR and merges it by hand on GitHub. ' +
    'The description must explain diagnosis, root cause, fix and test results before and after.',
  inputSchema: {
    type: 'object',
    properties: {
      branch: { type: 'string', description: 'Branch with the fix.' },
      title: { type: 'string', description: 'Short PR title.' },
      description: { type: 'string', description: 'Description for the reviewer: diagnosis, cause, fix and tests.' },
    },
    required: ['branch', 'title', 'description'],
  },
  describe(input) {
    return `Open PR "${input?.title}" from ${input?.branch}`;
  },
  async handler(input, { platform, caseId }) {
    const branch = text(input?.branch);
    const problem = branchProblem(branch);
    if (problem) return fail(problem);
    const title = text(input?.title);
    const description = text(input?.description);
    if (!title) return fail('The PR title is missing.');
    if (!description) return fail('The PR description is missing: explain diagnosis, root cause and fix.');

    const repo = repoFor(platform);
    const link = linkFor(platform);
    const result = await repo.exclusive(async (): Promise<ToolResult> => {
      if (!(await repo.branchExists(branch))) {
        return fail(`Branch ${branch} does not exist. Create the fix first with bugs_propose_fix.`);
      }
      const changes = await repo.diff(branch);
      if (!changes.trim()) return fail(`Branch ${branch} has no changes relative to main.`);

      const before = await repo.runTests();
      const after = await repo.onBranch(branch, () => repo.runTests());
      if (after.failed > 0) {
        return fail(
          `The PR is not opened: on branch ${branch} ${plural(after.failed, '1 test fails', `${after.failed} tests fail`)}. ` +
            `Correct the fix and check it again.\n\n${describeTestRun(branch, after)}`,
          { branch, testsAfter: toSummary(after) },
        );
      }

      const release = await ensureReleaseCommit(repo, branch);
      const diff = await repo.diff(branch);
      const headSha = await repo.sha(`refs/heads/${branch}`);
      const existing = getState(platform).prs.find((pr) => pr.branch === branch && pr.status === 'open');

      let github: GitHubPullRequest | undefined;
      if (link.mode === 'github') {
        try {
          await link.publishFixBranch({
            branch,
            files: await changedFiles(repo, branch),
            message: await branchMessage(repo, branch, title),
          });
          github = await link.openPull({
            number: existing?.github?.number,
            branch,
            title,
            body: pullBody(description, before, after, branch),
          });
        } catch (error) {
          return fail(
            `Tests pass on ${branch}, but the PR could not be opened on GitHub: ${describeGitHubError(error)}`,
            { branch, testsAfter: toSummary(after) },
          );
        }
      }

      const state = getState(platform);
      const number = Math.max(state.nextPr ?? 1, state.prs.length + 1);
      const pr: PullRequest = {
        id: existing?.id ?? `PR-${number}`,
        title,
        branch,
        status: 'open',
        createdAt: existing?.createdAt ?? new Date().toISOString(),
        caseId,
        description,
        diff,
        testsBefore: toSummary(before),
        testsAfter: toSummary(after),
        headSha,
        ...(github ? { github } : {}),
      };
      const prs = existing ? state.prs.map((item) => (item.id === pr.id ? pr : item)) : [...state.prs, pr];
      saveState(platform, { prs, branches: await repo.branches(), nextPr: existing ? number : number + 1 });
      linkCaseToPr(platform, caseId, pr.id);

      const { added, removed } = diffStats(diff);
      const version = await repo.onBranch(branch, () => repo.readVersion());
      return {
        ok: true,
        content:
          `${existing ? 'Updated' : 'Opened'} ${pr.id} "${title}" (${branch} → main).\n` +
          (github ? `On GitHub: #${github.number} ${github.url} (changes in ${REMOTE_DIR}/; the tests run here are the ones that count).\n` : '') +
          `Tests on main: ${testLine(before)}. Tests on the branch: ${testLine(after)}.\n` +
          `${release ? 'Version commit added to the branch' : 'The branch already included the version'}: merging releases ${COMPONENT} ${version}.\n` +
          `Diff: +${added} −${removed} lines.\n` +
          (github
            ? `The PR stays open: a person reviews it and merges it by hand on GitHub. Your work ends here; do not try to merge it.`
            : `The PR stays open for human review (without GitHub connected it is not merged from here). Your work ends here.`),
        data: {
          id: pr.id,
          branch,
          title,
          status: pr.status,
          version,
          github,
          testsBefore: { passed: before.passed, failed: before.failed, failures: before.failures },
          testsAfter: { passed: after.passed, failed: after.failed },
        },
      };
    });

    if (result.ok && link.mode === 'github') link.schedule(0);
    return result;
  },
};

interface MergeOutcome {
  result: ToolResult;
  merged?: PullRequest;
  newVersion?: string;
}

const now = () => new Date().toISOString();

/** Replaces a PR in the latest state (no await between reading and saving). */
function replacePr(platform: PlatformApi, pr: PullRequest, patch: Partial<Parameters<typeof saveState>[1]> = {}): void {
  saveState(platform, { ...patch, prs: getState(platform).prs.map((item) => (item.id === pr.id ? pr : item)) });
}

/** If the merge did not change the version of main (PR without version commit), releases it with a commit. */
async function releaseIfNeeded(repo: TerminalRepo, previousVersion: string): Promise<{ version: string; committed: boolean }> {
  const current = await repo.readVersion();
  if (current !== previousVersion) return { version: current, committed: false };
  const next = bumpPatch(previousVersion);
  await repo.writeVersion(next);
  await repo.git(['add', 'package.json']);
  await repo.git(['commit', '-q', '-m', `release: ${COMPONENT} ${next}`]);
  return { version: next, committed: true };
}

async function mergeLocally(platform: PlatformApi, repo: TerminalRepo, pr: PullRequest): Promise<MergeOutcome> {
  if (pr.status === 'merged') {
    const state = getState(platform);
    return {
      result: {
        ok: true,
        content: `${pr.id}${pr.github ? ` (#${pr.github.number})` : ''} was already merged; ${COMPONENT} is at ${state.version}.`,
        data: { prId: pr.id, branch: pr.branch, newVersion: state.version, alreadyMerged: true },
      },
    };
  }
  if (!(await repo.branchExists(pr.branch))) return { result: fail(`Branch ${pr.branch} of ${pr.id} no longer exists.`) };

  await repo.checkoutMain();
  const previousVersion = await repo.readVersion();
  const merge = await repo.git(['merge', '--no-ff', '--no-edit', '-m', `Merge ${pr.id}: ${pr.title}`, pr.branch], {
    allowFailure: true,
  });
  if (merge.code !== 0) {
    await repo.git(['merge', '--abort'], { allowFailure: true });
    return { result: fail(`${pr.id} cannot be merged automatically:\n${(merge.stderr || merge.stdout).trim()}`) };
  }

  const { version: newVersion } = await releaseIfNeeded(repo, previousVersion);
  const commit = await repo.headCommit();
  const merged: PullRequest = { ...pr, status: 'merged', mergedAt: now() };
  replacePr(platform, merged, { version: newVersion, branches: await repo.branches() });
  return {
    merged,
    newVersion,
    result: {
      ok: true,
      content:
        `${pr.id}${pr.github ? ` (#${pr.github.number}, merged by hand on GitHub)` : ''} merged into main (commit ${commit}). ` +
        `${COMPONENT} goes from ${previousVersion} to ${newVersion}; the new version will be rolled out to the payment terminals.`,
      data: { prId: pr.id, branch: pr.branch, previousVersion, newVersion, commit, github: merged.github },
    },
  };
}

/**
 * Close-out of a PR that a person has merged by hand on GitHub (called by polling, sync.ts; the
 * smoke test calls it directly to simulate that merge). Performs NO remote operation: merges the
 * branch into the local repository's `main`, releases the patch version and emits `code.fix_merged`
 * (Devices rolls it out to the payment terminals). It is idempotent: if already merged, nothing is repeated.
 */
export async function closeMergedPullRequest(platform: PlatformApi, prId: string): Promise<ToolResult> {
  const repo = repoFor(platform);
  const outcome = await repo.exclusive(async (): Promise<MergeOutcome> => {
    const state = getState(platform);
    const pr = state.prs.find((item) => item.id === prId);
    if (!pr) return { result: fail(`PR "${prId}" does not exist. PRs: ${state.prs.map((item) => item.id).join(', ') || 'none'}.`) };
    if (pr.status === 'closed') {
      return { result: fail(`${pr.id} is closed without merging${pr.github ? ' on GitHub' : ''}; it cannot be merged.`) };
    }
    return mergeLocally(platform, repo, pr);
  });

  // Outside the lock: rules from other projects may take a while or call back into here.
  if (outcome.merged && outcome.newVersion) {
    await platform.rules.emit('code.fix_merged', {
      component: COMPONENT,
      prId: outcome.merged.id,
      branch: outcome.merged.branch,
      newVersion: outcome.newVersion,
    });
    platform.projects.changed(PROJECT_ID);
  }
  return outcome.result;
}

export const bugsTools: ToolDefinition[] = [listFiles, readFileTool, searchCode, runTests, proposeFix, openPr];
