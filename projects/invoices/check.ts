/**
 * Check of the invoices scenario (§ 6.3) in fast, simulated mode, with no disk or network.
 * Usage: npx tsx projects/invoices/check.ts
 */
import { fileURLToPath } from 'node:url';
import { createPlatform } from '../../platform/index.ts';
import { getState } from './data.ts';
import { invoicesProject } from './index.ts';
import type { InvoicesSnapshot } from './types.ts';

// Always local mode: a .env with GITHUB_TOKEN must not make this check call GitHub.
process.env.DEMO_GITHUB = 'off';

const rootDir = fileURLToPath(new URL('../../', import.meta.url));
const results: { ok: boolean; label: string; detail: string }[] = [];

function expect(label: string, ok: boolean, detail: string): void {
  results.push({ ok, label, detail });
}

const snap = (platform: Awaited<ReturnType<typeof createPlatform>>) => invoicesProject.snapshot!(platform) as InvoicesSnapshot;

const platform = await createPlatform({ rootDir, provider: 'mock', fast: true, inMemory: true });
try {
  await platform.projects.register(invoicesProject);
  const seed = structuredClone(getState(platform).invoices);

  const outcome = await platform.projects.runScenario('invoices-batch');
  await platform.runtime.idle();
  console.log(`Scenario: ${outcome.message}`);

  let s = snap(platform);
  const cases = platform.cases.list({ project: 'invoices' });
  const batchCase = cases.find((c) => c.title.startsWith('Automatic review of batch'));
  const ruleChecks = new Set(s.findings.filter((f) => f.layer === 'rule').map((f) => f.check));

  expect('30 invoices reviewed by rules', s.stats.invoicesChecked === 30, `${s.stats.invoicesChecked}`);
  expect('≥ 5 rule findings', s.stats.ruleFindings >= 5, `${s.stats.ruleFindings}`);
  expect(
    'One finding from each deterministic check',
    ['contract_price', 'catalog_vat', 'duplicate_line', 'total_mismatch', 'unbilled_service'].every((c) => ruleChecks.has(c)),
    [...ruleChecks].join(', '),
  );
  expect(
    'Batch case resolved by rule at zero cost',
    batchCase?.status === 'resolved' && batchCase.resolvedBy === 'rule' && batchCase.costUsd === 0,
    `${batchCase?.status} · ${batchCase?.resolvedBy} · ${batchCase?.costUsd}`,
  );
  expect('≥ 2 AI findings', s.stats.llmFindings >= 2, `${s.stats.llmFindings}`);
  expect('Rule cost 0 and AI cost > 0', s.stats.ruleCostUsd === 0 && s.stats.llmCostUsd > 0, `${s.stats.llmCostUsd} USD`);

  const pending = platform.approvals.list({ status: 'pending' }).filter((a) => a.project === 'invoices');
  const pendingInvoiceId = (pending[0]?.input as { invoiceId?: string } | undefined)?.invoiceId;
  const pendingInvoice = getState(platform).invoices.find((i) => i.id === pendingInvoiceId);
  expect(
    'One pending approval for invoices_propose_correction on a draft',
    pending.length === 1 && pending[0].tool === 'invoices_propose_correction' && pendingInvoice?.status === 'draft',
    `${pending.length} · ${pending[0]?.summary}`,
  );

  const escalated = cases.filter((c) => c.status === 'escalated');
  const escalatedInvoice = getState(platform).invoices.find((i) => i.id === escalated[0]?.data.invoiceId);
  expect(
    'One case escalated because the invoice was issued',
    escalated.length === 1 && escalatedInvoice?.status === 'issued',
    `${escalated.length} · ${escalated[0]?.title}`,
  );
  const seedIssued = seed.find((i) => i.id === escalatedInvoice?.id);
  expect(
    'The issued invoice has not been modified',
    JSON.stringify(seedIssued) === JSON.stringify(escalatedInvoice),
    `${escalatedInvoice?.number} total ${escalatedInvoice?.total}`,
  );

  if (pending[0] && pendingInvoice) {
    const before = pendingInvoice.total;
    const decided = await platform.approvals.decide(pending[0].id, 'approved', 'Check');
    s = snap(platform);
    const after = getState(platform).invoices.find((i) => i.id === pendingInvoiceId)!;
    const draftCase = platform.cases.get(pending[0].caseId);
    expect('Approving executes the correction', decided.status === 'executed', `${decided.status} · ${decided.result?.content}`);
    expect('The draft total changes', after.total !== before, `${before} → ${after.total}`);
    expect(
      'The draft\'s AI findings are marked as corrected',
      s.findings.filter((f) => f.invoiceId === pendingInvoiceId && f.layer === 'llm').every((f) => f.status === 'corrected'),
      s.findings.filter((f) => f.invoiceId === pendingInvoiceId).map((f) => f.status).join(', '),
    );
    expect('The draft case is resolved by a person', draftCase?.resolvedBy === 'human', `${draftCase?.status}`);
  }

  const casesBefore = platform.cases.list({ project: 'invoices' }).length;
  await platform.projects.runScenario('invoices-batch');
  await platform.runtime.idle();
  s = snap(platform);
  const newAgentCases = platform.cases.list({ project: 'invoices' }).length - casesBefore - 1;
  expect(
    'Repeating the batch does not duplicate findings or agent cases',
    s.stats.ruleFindings === 5 && newAgentCases === 0,
    `rule findings ${s.stats.ruleFindings} · new agent cases ${newAgentCases}`,
  );

  await platform.reset();
  s = snap(platform);
  expect(
    'Reset rebuilds the state from the JSON files',
    s.findings.length === 0 && JSON.stringify(getState(platform).invoices) === JSON.stringify(seed),
    `findings ${s.findings.length}`,
  );
} catch (error) {
  expect('The scenario runs without exceptions', false, error instanceof Error ? error.stack ?? error.message : String(error));
} finally {
  await platform.shutdown();
}

for (const r of results) console.log(`${r.ok ? 'OK   ' : 'FAIL '} ${r.label} — ${r.detail}`);
const failed = results.filter((r) => !r.ok).length;
console.log(failed === 0 ? `\nAll correct (${results.length} checks).` : `\n${failed} of ${results.length} checks fail.`);
process.exitCode = failed === 0 ? 0 : 1;
