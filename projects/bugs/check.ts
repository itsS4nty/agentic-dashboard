/**
 * End-to-end check of the code project, in simulated fast mode.
 *
 *   npx tsx projects/bugs/check.ts
 *
 * Registers only `bugs`, runs `bugs-analyse`, waits for the agent to finish and checks the PR with
 * green tests and that the agent does not merge; simulates the manual merge on GitHub with the
 * polling close-out and checks version 2.14.3.
 * Uses its own data directory, which it deletes when done.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { DomainEvent } from '../../platform/contracts.ts';
import { createPlatform } from '../../platform/index.ts';
import { bugsProject } from './index.ts';
import type { BugsState } from './state.ts';
import { closeMergedPullRequest } from './tools.ts';

// Always local mode: a .env with GITHUB_TOKEN must not make this check call GitHub.
process.env.DEMO_GITHUB = 'off';

const rootDir = fileURLToPath(new URL('../../', import.meta.url));
const dataDir = join(rootDir, 'data', 'check-bugs');

let failures = 0;
function check(condition: unknown, label: string, detail?: unknown): void {
  if (condition) {
    console.log(`  OK     ${label}`);
  } else {
    failures++;
    console.log(`  FAIL   ${label}${detail === undefined ? '' : `\n         ${JSON.stringify(detail)}`}`);
  }
}

await rm(dataDir, { recursive: true, force: true });
const platform = await createPlatform({ rootDir, dataDir, provider: 'mock', fast: true, inMemory: true });
const domainEvents: DomainEvent[] = [];
platform.events.on((event) => {
  if (event.type === 'domain') domainEvents.push(event.event);
});

try {
  await platform.projects.register(bugsProject);
  const snapshot = () => bugsProject.snapshot!(platform) as BugsState & { repoPath: string };

  console.log('\n1. Initial state');
  check(snapshot().version === '2.14.2', 'initial version 2.14.2', snapshot().version);
  check(platform.manifests.get('bugs')?.maxTurns === 14, 'bugs manifest loaded (max_turns 14)');
  const outside = await platform.tools.invoke('bugs_read_file', { path: '../../package.json' }, { caseId: 'none', actor: 'agent' });
  check(!outside.result.ok && outside.result.content.includes('outside the repository'), 'bugs_read_file rejects paths outside the repo', outside.result.content);

  console.log('\n2. Scenario bugs-analyse');
  const { message, caseIds } = await platform.projects.runScenario('bugs-analyse');
  console.log(`  ${message}`);
  const caseId = caseIds?.[0];
  check(caseId, 'the scenario opens a code case');
  await platform.runtime.idle();

  const record = platform.cases.get(caseId!);
  const pr = snapshot().prs[0];
  check(record?.status === 'resolved' && record.resolvedBy === 'agent', 'the agent finishes on opening the PR', record?.status);
  check(pr?.status === 'open', 'PR opened', pr?.status);
  check(pr?.testsBefore.failed === 1 && pr.testsBefore.passed === 5, 'tests before: 5 pass, 1 fails', pr?.testsBefore);
  check(pr?.testsAfter.failed === 0 && pr.testsAfter.passed === 6, 'tests after: 6 pass, 0 fail', pr?.testsAfter);
  check(pr?.testsBefore.output.includes('Terminal busy'), 'the original failure is "Terminal busy"');
  check(pr?.diff.includes('+      this.finish();'), 'the diff adds this.finish() in the timeout branch', pr?.diff);
  check(snapshot().branches.includes(pr?.branch ?? '-'), 'the PR branch appears in the snapshot', snapshot().branches);

  const pending = platform.approvals.list({ caseId: caseId!, status: 'pending' });
  check(pending.length === 0, 'no approvals: the agent does not merge', pending.map((a) => a.tool));

  console.log('\n3. Manual merge on GitHub (simulated with the polling close-out)');
  const closed = await closeMergedPullRequest(platform, pr!.id);
  check(closed.ok, 'close-out after the manual merge', closed.content);
  const merged = snapshot().prs[0];
  check(merged.status === 'merged' && merged.mergedAt, 'PR merged');
  check(snapshot().version === '2.14.3', 'version 2.14.3 in the snapshot', snapshot().version);
  const repoDir = join(dataDir, 'repos', 'payment-terminal');
  const pkg = JSON.parse(readFileSync(join(repoDir, 'package.json'), 'utf8')) as { version: string };
  check(pkg.version === '2.14.3', 'package.json on main at 2.14.3', pkg.version);
  const log = execFileSync('git', ['log', '--oneline', 'main'], { cwd: repoDir, encoding: 'utf8' });
  check(log.includes('release: payment-terminal 2.14.3') && log.includes(`Merge ${merged.id}`), 'merge and version commits on main', log);
  const fixMerged = domainEvents.find((e) => e.name === 'code.fix_merged');
  check(fixMerged?.payload?.newVersion === '2.14.3' && fixMerged.payload.prId === merged.id, 'code.fix_merged emitted with 2.14.3', fixMerged?.payload);
  const mainTests = await platform.tools.invoke('bugs_run_tests', {}, { caseId: caseId!, actor: 'human', skipPolicy: true });
  const mainData = mainTests.result.data as { passed: number; failed: number };
  check(mainData.failed === 0 && mainData.passed === 6, 'tests on main after merging: 6 pass', mainData);

  console.log('\n4. Second suspicion with the fix already on main');
  const second = await platform.projects.runScenario('bugs-analyse');
  await platform.runtime.idle();
  const secondCase = platform.cases.get(second.caseIds?.[0] ?? '');
  check(secondCase?.status === 'resolved' && secondCase.resolvedBy === 'agent', 'the agent closes it without changes', secondCase?.status);
  check(secondCase?.summary?.includes('not look like our code'), 'concludes it is not a bug in the current code', secondCase?.summary);
  check(snapshot().prs.length === 1, 'no second PR is opened', snapshot().prs.length);

  console.log('\n5. Reset');
  await platform.reset();
  check(snapshot().version === '2.14.2' && snapshot().prs.length === 0, 'reset goes back to 2.14.2 with no PRs', snapshot());

  const summary = record?.summary ?? '';
  console.log(`\nAgent final summary (first case):\n${summary.replace(/^/gm, '  ')}`);
} catch (error) {
  failures++;
  console.error('\nUnexpected error:', error);
} finally {
  await platform.shutdown();
  await rm(dataDir, { recursive: true, force: true });
}

console.log(failures === 0 ? '\nAll good.' : `\n${failures} checks failed.`);
process.exit(failures === 0 ? 0 : 1);
