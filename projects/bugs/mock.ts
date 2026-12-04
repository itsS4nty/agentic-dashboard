/**
 * Simulated-mode script for the `bugs` agent.
 *
 * Each turn decides the next step from the REAL result of the previous tool: it searches,
 * reads, reproduces with tests, builds the fix from the file it read, verifies it on the branch
 * and opens the PR. It ends there: a person merges the PR by hand on GitHub. If the policy does
 * not allow something to run, it stops and explains; it never tries to get around it.
 */
import type { MockContext, MockScript, MockToolResult, MockTurn } from '../../platform/contracts.ts';
import { bumpPatch, clip, COMPONENT, getState } from './state.ts';

const TARGET_FILE = 'src/terminal.ts';
const FIX_BRANCH = 'fix/release-terminal-after-timeout';
const PR_TITLE = 'Release the terminal after a payment timeout';
const FAILING_SYMPTOM = 'Terminal busy';

const COMMIT_MESSAGE = [
  'fix(terminal): release the terminal after a payment timeout',
  '',
  'In PaymentTerminal.charge, the timeout branch cancelled the operation on',
  'the reader but did not go back to idle or clear the pending transaction.',
  'The next payment failed with "Terminal busy" and the payment terminal',
  'stayed locked until it was restarted.',
].join('\n');

interface TestData {
  branch?: string;
  passed: number;
  failed: number;
  output?: string;
  failures?: string[];
}

/**
 * Minimal, deterministic fix: adds `this.finish();` right before the `return` of the
 * timeout branch. Returns null if the code does not have that shape or is already fixed.
 */
export function buildTimeoutFix(original: string): string | null {
  const timeoutReturn = /^([ \t]*)return \{ status: 'timeout'/m.exec(original);
  if (!timeoutReturn) return null;
  const head = original.slice(0, timeoutReturn.index);
  const branchStart = head.lastIndexOf('if (response === TIMEOUT)');
  if (branchStart === -1 || head.slice(branchStart).includes('this.finish()')) return null;
  return `${head}${timeoutReturn[1]}this.finish();\n${original.slice(timeoutReturn.index)}`;
}

function lastOk(ctx: MockContext, name: string, match: (r: MockToolResult) => boolean = () => true) {
  return [...ctx.allResults].reverse().find((r) => r.name === name && r.ok && r.executed && match(r));
}

function testsOn(ctx: MockContext, branch: string): TestData | undefined {
  const found = lastOk(ctx, 'bugs_run_tests', (r) => ((r.data as TestData | undefined)?.branch ?? 'main') === branch);
  return found?.data as TestData | undefined;
}

function countLine(run: TestData): string {
  return `${run.passed} passed and ${run.failed} failed`;
}

function nextVersion(ctx: MockContext): string {
  return bumpPatch(getState(ctx.platform).version);
}

function prDescription(ctx: MockContext, before: TestData, after: TestData, branch: string): string {
  const reported = String(ctx.caseRecord.data.softwareVersion ?? getState(ctx.platform).version);
  const failing = before.failures?.[0];
  return [
    '## Diagnosis',
    `Payment terminals running ${COMPONENT} ${reported} stay locked after a payment in which the card reader ` +
      'times out: any later payment answers "Terminal busy" until the device is restarted.',
    '',
    '## Root cause',
    'In `PaymentTerminal.charge` (`src/terminal.ts`), when the reader does not answer within `timeoutMs`, the ' +
      "timeout branch cancels the operation with `device.cancel()` and returns `status: 'timeout'`, but does not call " +
      '`finish()`. The state stays in `processing` and `pendingTransaction` keeps the cancelled operation, so ' +
      'the next `charge()` throws `TerminalBusyError`. The success, decline and error exits do go through `finish()`.',
    '',
    'It matches what is seen on the devices: it affects every shop on the same version, appears right after a ' +
      'payment timeout, and a restart relieves it because it starts a new terminal in `idle`.',
    '',
    '## Fix',
    'One line: call `finish()` in the timeout branch before returning the result. Nothing else changes.',
    '',
    '## Tests',
    `- Before, on \`main\`: ${countLine(before)}${failing ? ` ("${failing}")` : ''}.`,
    `- After, on \`${branch}\`: ${countLine(after)}.`,
    '',
    '## Risk and rollout',
    `Low: the change only affects the timeout branch. Merging releases ${COMPONENT} ${nextVersion(ctx)} ` +
      'and rolls it out to the payment terminals. A person merges it by hand on GitHub after reviewing the PR.',
  ].join('\n');
}

function stoppedReport(result: MockToolResult): string {
  switch (result.decision) {
    case 'approve':
      return `The action ${result.name} is pending human approval and has not been executed yet. I am stopping here; once it is decided, the next step can go ahead.`;
    case 'shadow':
      return `The dial has ${result.name} in shadow mode: the action has been recorded but not executed. I am stopping here without trying to get around it.`;
    case 'deny':
    case 'escalate':
      return `The policy has blocked ${result.name}: ${result.content}\nI respect the decision and leave the case to a person.`;
    default:
      return `The tool ${result.name} has failed:\n${clip(result.content, 600)}\nI am stopping and leaving the case for review.`;
  }
}

function notReproducedReport(ctx: MockContext, tests: TestData): string {
  const repoVersion = getState(ctx.platform).version;
  const reported = ctx.caseRecord.data.softwareVersion ? String(ctx.caseRecord.data.softwareVersion) : undefined;
  return [
    `Diagnosis: I cannot find a bug in ${COMPONENT} that explains the locks.`,
    '',
    'Checked:',
    `- On main (version ${repoVersion}) all ${tests.passed} tests pass, including the one for recovery after a payment timeout.`,
    '- The timeout branch of PaymentTerminal.charge already returns the terminal to idle.',
    ...(reported && reported !== repoVersion
      ? [`- The evidence refers to version ${reported}, but the current code is ${repoVersion}.`]
      : []),
    '',
    'Conclusion: it does not look like our code. If the payment terminals keep locking, they are probably not running the ' +
      'latest version or the cause lies elsewhere (shop network, card reader or rollout). I have not created branches or PRs.',
    '',
    'Outstanding: device operations should verify the version deployed on the affected payment terminals.',
  ].join('\n');
}

function finalReport(ctx: MockContext, open: MockToolResult): string {
  const pr = open.data as { id: string; branch: string; version?: string; github?: { number: number; url: string } } | undefined;
  const prId = pr?.id ?? 'the PR';
  const branch = pr?.branch ?? FIX_BRANCH;
  const before = testsOn(ctx, 'main');
  const after = testsOn(ctx, branch);
  const version = pr?.version ?? nextVersion(ctx);
  const where = pr?.github ? `on GitHub (#${pr.github.number}, ${pr.github.url})` : 'in the console';

  return [
    `Diagnosis: bug confirmed in ${COMPONENT}.`,
    '',
    'Root cause: in PaymentTerminal.charge (src/terminal.ts), the timeout branch cancels the operation on the reader ' +
      'but does not call finish(). The terminal stays in "processing" with the transaction pending and the next ' +
      'payment fails with "Terminal busy": that is the locked payment terminal Devices sees. A restart starts a new ' +
      'terminal in idle, which is why it only helps until the next timeout.',
    '',
    'Done:',
    before ? `- Reproduced on main: ${countLine(before)}.` : '- Reproduced on main with the tests.',
    `- One-line fix on branch ${branch}: call finish() in the timeout branch too.`,
    after ? `- ${prId} opened ${where} with green tests: ${countLine(after)}.` : `- ${prId} opened ${where}.`,
    '',
    `Outstanding: a person reviews ${prId} and merges it by hand on GitHub; I do not merge it. Merging it releases ` +
      `${COMPONENT} ${version} and rolls it out to the payment terminals. Afterwards, check in the shops that the locks do not return.`,
  ].join('\n');
}

export const bugsMock: MockScript = (ctx): MockTurn => {
  const last = ctx.lastResults.at(-1);

  if (!last) {
    return {
      text: 'The evidence points to what happens after a payment timeout. I will start by finding where the code handles the timeout.',
      toolCalls: [{ name: 'bugs_search_code', input: { query: 'timeout' } }],
    };
  }

  if (!last.executed || !last.ok) return { text: stoppedReport(last) };

  switch (last.name) {
    case 'bugs_search_code': {
      const matches = (last.data as { matches?: { path: string }[] } | undefined)?.matches ?? [];
      const inTarget = matches.filter((m) => m.path === TARGET_FILE).length;
      return {
        text: `Searching for "timeout" gives ${matches.length} matches and ${inTarget} are in ${TARGET_FILE}, where the payment state machine lives. I will read the whole file before drawing conclusions.`,
        toolCalls: [{ name: 'bugs_read_file', input: { path: TARGET_FILE } }],
      };
    }

    case 'bugs_read_file': {
      const content = (last.data as { content?: string } | undefined)?.content ?? '';
      const text = buildTimeoutFix(content)
        ? 'The `if (response === TIMEOUT)` branch cancels the operation on the reader and returns `timeout`, but does not call `finish()` as the other exits do. Before touching anything, I will run the tests on main to reproduce it.'
        : 'The timeout branch seems to return the terminal to idle. I will run the tests on main to confirm it with evidence.';
      return { text, toolCalls: [{ name: 'bugs_run_tests', input: {} }] };
    }

    case 'bugs_run_tests': {
      const tests = last.data as TestData;
      const branch = tests.branch ?? 'main';

      if (branch === 'main') {
        if (tests.failed === 0) return { text: notReproducedReport(ctx, tests) };
        const original = (lastOk(ctx, 'bugs_read_file', (r) => r.input?.path === TARGET_FILE)?.data as { content?: string } | undefined)
          ?.content;
        const fixed = original ? buildTimeoutFix(original) : null;
        if (!fixed) {
          return {
            text: `On main ${countLine(tests)}, but the code does not have the shape I expected and I cannot build a reliable minimal fix. I am leaving the case for a person to review.`,
          };
        }
        const failing = tests.failures?.[0];
        const symptom = tests.output?.includes(FAILING_SYMPTOM) ? ` with "TerminalBusyError: ${FAILING_SYMPTOM}"` : '';
        return {
          text: `Reproduced on main: ${countLine(tests)}.${failing ? ` "${failing}" fails${symptom}, which is exactly the lock Devices sees.` : ''} I propose the minimal fix: call finish() in the timeout branch too.`,
          toolCalls: [
            {
              name: 'bugs_propose_fix',
              input: { branch: FIX_BRANCH, files: [{ path: TARGET_FILE, content: fixed }], commitMessage: COMMIT_MESSAGE },
            },
          ],
        };
      }

      if (tests.failed > 0) {
        return {
          text: `With the fix, on ${branch} ${countLine(tests)}. I will not open the PR with failing tests; I am leaving the case for review.`,
        };
      }
      const before = testsOn(ctx, 'main') ?? { passed: 0, failed: 0 };
      return {
        text: `Tests green on ${branch}: ${countLine(tests)}. Opening the PR with the diagnosis.`,
        toolCalls: [
          { name: 'bugs_open_pr', input: { branch, title: PR_TITLE, description: prDescription(ctx, before, tests, branch) } },
        ],
      };
    }

    case 'bugs_propose_fix': {
      const branch = (last.data as { branch?: string } | undefined)?.branch ?? FIX_BRANCH;
      return {
        text: `Change saved on branch ${branch}. I will run the tests on the branch before opening the PR.`,
        toolCalls: [{ name: 'bugs_run_tests', input: { branch } }],
      };
    }

    // Opening the PR is the last step: a person does the merge by hand on GitHub.
    case 'bugs_open_pr':
      return { text: finalReport(ctx, last) };

    default:
      return { text: 'I have finished the investigation without a clear next step. I am leaving the case for review.' };
  }
};
