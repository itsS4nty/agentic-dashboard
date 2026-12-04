/**
 * State of the code project: released version, branches and pull requests.
 * Lives in the store under the `bugs` key and is what the "Code" view renders.
 */
import type { PlatformApi } from '../../platform/contracts.ts';

export const PROJECT_ID = 'bugs';
export const AGENT_ID = 'bugs';
export const COMPONENT = 'payment-terminal';

const STATE_KEY = 'bugs';

export interface TestSummary {
  passed: number;
  failed: number;
  output: string;
}

/**
 * Result of the repository CI for the last commit of the PR. `none` is the norm in the demo:
 * it adds no CI, so the commit has no checks. It is never `failure` just for having none.
 */
export type CiStatus = 'none' | 'pending' | 'success' | 'failure';

/** PR data on GitHub (GitHub mode only). */
export interface GitHubPullRequest {
  number: number;
  url: string;
  ci: CiStatus;
}

export interface PullRequest {
  id: string;
  title: string;
  branch: string;
  /** `closed`: closed without merging (from GitHub). */
  status: 'open' | 'merged' | 'closed';
  createdAt: string;
  mergedAt?: string;
  closedAt?: string;
  caseId: string;
  description: string;
  diff: string;
  testsBefore: TestSummary;
  testsAfter: TestSummary;
  /** Commit of the local branch that was reviewed when the PR was opened. */
  headSha?: string;
  github?: GitHubPullRequest;
}

export interface BugsState {
  version: string;
  branches: string[];
  prs: PullRequest[];
  /**
   * GitHub repository and product folder (`owner/name/payment-terminal`) where the PRs of this
   * state are opened. Unset means local mode. The local repository never has a remote.
   */
  boundRepo?: string;
  /**
   * Number of the next PR. Identifiers are not reused even if the list is emptied on a mode
   * change: an old approval for "PR-1" must never merge another PR with the same name.
   */
  nextPr?: number;
}

export function hasState(platform: PlatformApi): boolean {
  return platform.store.getValue<BugsState>(STATE_KEY) !== undefined;
}

export function getState(platform: PlatformApi): BugsState {
  return platform.store.getValue<BugsState>(STATE_KEY) ?? { version: '2.14.2', branches: ['main'], prs: [] };
}

/** Saves the state and notifies the console. */
export function saveState(platform: PlatformApi, patch: Partial<BugsState>): BugsState {
  const next: BugsState = { ...getState(platform), ...patch };
  platform.store.setValue(STATE_KEY, next);
  platform.projects.changed(PROJECT_ID);
  return next;
}

/** 2.14.2 → 2.14.3 */
export function bumpPatch(version: string): string {
  const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(version.trim());
  if (!match) throw new Error(`Unrecognised version: ${version}`);
  return `${match[1]}.${match[2]}.${Number(match[3]) + 1}`;
}

/** Trims long text for the model or the trace. */
export function clip(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max)}\n… (trimmed, ${text.length - max} more characters)`;
}
