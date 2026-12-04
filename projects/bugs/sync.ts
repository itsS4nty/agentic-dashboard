/**
 * Follow-up of PRs opened on GitHub: status (open, merged, closed) and, if the repository
 * has CI, its result.
 *
 * The agent never merges: a person merges PRs by hand on GitHub. When polling sees a merged PR,
 * it does the close-out locally without touching GitHub (`closeMergedPullRequest`: merge into the
 * local `main`, new version and `code.fix_merged`). If it is closed without merging, the PR stays closed.
 */
import type { PlatformApi } from '../../platform/contracts.ts';
import { describeGitHubError, linkFor, type RemotePull } from './github.ts';
import { getState, saveState, type PullRequest } from './state.ts';
import { closeMergedPullRequest } from './tools.ts';

function noteOnCase(platform: PlatformApi, pr: PullRequest, title: string, detail?: string): void {
  if (!platform.cases.get(pr.caseId)) return;
  platform.cases.addTimeline(pr.caseId, { kind: 'note', actor: 'human', title, detail, data: { prId: pr.id, github: pr.github } });
}

async function closeMerged(platform: PlatformApi, pr: PullRequest): Promise<void> {
  const result = await closeMergedPullRequest(platform, pr.id);
  noteOnCase(
    platform,
    pr,
    `${pr.id} (#${pr.github?.number}) merged by hand on GitHub`,
    result.ok ? result.content : `The close-out did not complete: ${result.content}`,
  );
}

async function closeUnmerged(platform: PlatformApi, pr: PullRequest): Promise<void> {
  const current = getState(platform).prs.find((item) => item.id === pr.id);
  if (!current || current.status !== 'open') return;
  const closed: PullRequest = { ...current, status: 'closed', closedAt: new Date().toISOString() };
  saveState(platform, { prs: getState(platform).prs.map((item) => (item.id === closed.id ? closed : item)) });
  noteOnCase(platform, pr, `${pr.id} (#${pr.github?.number}) closed on GitHub without merging`);
}

/**
 * One poll: checks each PR open on GitHub. Returns whether there are open PRs left to follow.
 * The server calls it every ~10 s; checks can call it manually.
 */
export async function syncGitHub(platform: PlatformApi): Promise<boolean> {
  const link = linkFor(platform);
  if (link.mode !== 'github') return false;

  const open = getState(platform).prs.filter((pr) => pr.status === 'open' && pr.github);
  for (const pr of open) {
    let remote: RemotePull;
    try {
      remote = await link.getPull(pr.github!.number);
    } catch (error) {
      console.warn(`[bugs] Cannot query ${pr.id} on GitHub: ${describeGitHubError(error)}`);
      continue;
    }

    if (remote.merged) {
      await closeMerged(platform, pr);
      continue;
    }
    if (remote.state === 'closed') {
      await closeUnmerged(platform, pr);
      continue;
    }

    const ci = await link.ciStatus(remote.headSha);
    const current = getState(platform).prs.find((item) => item.id === pr.id);
    if (current?.github && current.status === 'open' && current.github.ci !== ci) {
      const updated: PullRequest = { ...current, github: { ...current.github, ci } };
      saveState(platform, { prs: getState(platform).prs.map((item) => (item.id === updated.id ? updated : item)) });
    }
  }

  // Merged with CI still running: its result is followed until it finishes. With no CI in the
  // repository (`none`, the norm in the demo) there is nothing to follow and polling stops.
  for (const pr of getState(platform).prs.filter((item) => item.status === 'merged' && item.github?.ci === 'pending' && item.headSha)) {
    const ci = await link.ciStatus(pr.headSha!);
    const current = getState(platform).prs.find((item) => item.id === pr.id);
    if (current?.github && current.github.ci !== ci) {
      const updated: PullRequest = { ...current, github: { ...current.github, ci } };
      saveState(platform, { prs: getState(platform).prs.map((item) => (item.id === updated.id ? updated : item)) });
    }
  }

  return getState(platform).prs.some((pr) => pr.github && (pr.status === 'open' || (pr.status === 'merged' && pr.github.ci === 'pending')));
}
