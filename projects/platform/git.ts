/**
 * Git and GitHub for the agent creator. It works on agent/<id> branches of THIS repo, in working
 * copies (git worktree) under <dataDir>/worktrees. On the remote: it only pushes agent/* branches,
 * never force-pushes or pushes to the base branch; PR and merge go through the API.
 */
import { execFile } from 'node:child_process';
import { Buffer } from 'node:buffer';
import { promisify } from 'node:util';
import { Octokit } from '@octokit/rest';
import { childEnv, redact, registerSecret } from '../bugs/redact.ts';

const run = promisify(execFile);

export async function git(cwd: string, args: string[], extraEnv: NodeJS.ProcessEnv = {}): Promise<string> {
  try {
    const { stdout } = await run(
      'git',
      ['-c', 'user.name=Agent creator', '-c', 'user.email=creator@demo.local', ...args],
      { cwd, env: { ...childEnv(), GIT_TERMINAL_PROMPT: '0', ...extraEnv }, maxBuffer: 20_000_000 },
    );
    return stdout.trim();
  } catch (err) {
    const e = err as { stderr?: string; message: string };
    throw new Error(redact((e.stderr || e.message).trim()));
  }
}

export interface GitHubTarget {
  owner: string;
  repo: string;
  token: string;
}

/** GitHub if origin points to github.com, there is a GITHUB_TOKEN and it is not switched off. */
export async function githubTarget(rootDir: string): Promise<GitHubTarget | null> {
  if (process.env.DEMO_GITHUB === 'off' || process.env.CREATOR_GITHUB === 'off') return null;
  const token = process.env.GITHUB_TOKEN?.trim();
  if (!token) return null;
  const url = await git(rootDir, ['remote', 'get-url', 'origin']).catch(() => '');
  const m = url.match(/github\.com[/:]([^/\s]+)\/([^/\s]+?)(?:\.git)?$/);
  if (!m) return null;
  registerSecret(token);
  return { owner: m[1], repo: m[2], token };
}

/** Authentication header through git environment variables: never in arguments or in the URL. */
export function authEnv(token: string): NodeJS.ProcessEnv {
  const header = `AUTHORIZATION: basic ${Buffer.from(`x-access-token:${token}`).toString('base64')}`;
  return {
    GIT_CONFIG_COUNT: '2',
    GIT_CONFIG_KEY_0: 'http.https://github.com/.extraheader',
    GIT_CONFIG_VALUE_0: header,
    GIT_CONFIG_KEY_1: 'credential.helper',
    GIT_CONFIG_VALUE_1: '',
  };
}

export async function pushBranch(worktree: string, branch: string, target: GitHubTarget): Promise<void> {
  if (!branch.startsWith('agent/')) throw new Error(`Only agent/* branches are pushed: ${branch}`);
  await git(worktree, ['push', 'origin', `${branch}:refs/heads/${branch}`], authEnv(target.token));
}

export function octokit(target: GitHubTarget): Octokit {
  return new Octokit({ auth: target.token, userAgent: 'agents-demo' });
}

export function clean(text: string): string {
  return redact(text);
}
