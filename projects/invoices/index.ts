/**
 * Invoices project: detecting errors in the monthly batch.
 * Layer 1 (rules, zero cost) for the repetitive work; the `billing` agent only for what needs judgement.
 */
import type { PlatformApi, ProjectModule, Scenario } from '../../platform/contracts.ts';
import { AGENT_ID, PROJECT_ID, findInvoice, getState, resetState, round2 } from './data.ts';
import { billingMock } from './mock.ts';
import { invoicesRules } from './rules.ts';
import { invoicesTools } from './tools.ts';
import type { InvoicesSnapshot, InvoiceBatchPayload } from './types.ts';

const BATCH_ID = 'BATCH-2026-09';

const batchScenario: Scenario = {
  id: 'invoices-batch',
  project: PROJECT_ID,
  title: 'Review the September invoice batch',
  description:
    'The 30 September invoices arrive, issued and draft. The rules detect price, VAT, duplicate, total and ' +
    'unbilled service errors at zero cost; the agent only reviews those that need judgement.',
  order: 70,
  run: async (platform) => {
    const invoiceIds = getState(platform).invoices.map((i) => i.id);
    await platform.rules.emit<InvoiceBatchPayload>('invoice.batch_received', { batchId: BATCH_ID, invoiceIds });
    const batch = getState(platform).lastBatch;
    if (!batch || batch.batchId !== BATCH_ID) {
      return { message: `Batch ${BATCH_ID} sent, but the rules have left no result. Check the server console.` };
    }
    const judgment = batch.judgmentCaseIds.length;
    return {
      message:
        `Batch ${BATCH_ID} received: ${invoiceIds.length} invoices. The rules have recorded ` +
        `${batch.ruleFindingIds.length} findings at zero cost and ` +
        (judgment === 0
          ? 'routed no new invoices to the agent.'
          : `routed ${judgment} ${judgment === 1 ? 'invoice' : 'invoices'} to the billing agent.`),
      caseIds: [batch.caseId, ...batch.judgmentCaseIds],
    };
  },
};

function snapshot(platform: PlatformApi): InvoicesSnapshot {
  const state = getState(platform);
  const countFor = (invoiceId: string) => state.findings.filter((f) => f.invoiceId === invoiceId).length;
  const ruleFindings = state.findings.filter((f) => f.layer === 'rule');
  const llmFindings = state.findings.filter((f) => f.layer === 'llm');
  const sum = (list: { amountImpact: number }[]) => round2(list.reduce((s, f) => s + f.amountImpact, 0));
  const llmCostUsd = platform.cases.list({ project: PROJECT_ID }).reduce((s, c) => s + c.costUsd, 0);

  return {
    invoices: state.invoices.map((inv) => ({
      id: inv.id,
      number: inv.number,
      clientId: inv.clientId,
      clientName: platform.directory.client(inv.clientId)?.name ?? inv.clientId,
      siteId: inv.siteId,
      siteName: platform.directory.site(inv.siteId)?.name ?? inv.siteId,
      date: inv.date,
      status: inv.status,
      total: inv.total,
      findings: countFor(inv.id),
    })),
    findings: state.findings.map(({ id, invoiceId, invoiceNumber, layer, check, title, detail, amountImpact, status, caseId }) => ({
      id,
      invoiceId,
      invoiceNumber,
      layer,
      check,
      title,
      detail,
      amountImpact,
      status,
      caseId,
    })),
    stats: {
      invoicesChecked: state.checkedInvoiceIds.length,
      ruleFindings: ruleFindings.length,
      llmFindings: llmFindings.length,
      ruleCostUsd: 0,
      llmCostUsd: Math.round(llmCostUsd * 1e6) / 1e6,
      ruleImpactEur: sum(ruleFindings),
      llmImpactEur: sum(llmFindings),
    },
  };
}

export const invoicesProject: ProjectModule = {
  id: PROJECT_ID,
  name: 'Invoices',
  description: 'Detecting errors in the month\'s invoices: deterministic rules at zero cost and an agent for what needs judgement.',
  tools: invoicesTools,
  rules: invoicesRules,
  predicates: {
    /** The invoice in the input (or in the case) has already been issued. */
    invoice_issued: ({ input, caseId, platform }) => {
      const invoiceId = input?.invoiceId ?? platform.cases.get(caseId)?.data?.invoiceId;
      return typeof invoiceId === 'string' && findInvoice(platform, invoiceId)?.status === 'issued';
    },
  },
  mocks: { [AGENT_ID]: billingMock },
  scenarios: [batchScenario],
  init: async (platform) => {
    getState(platform);
  },
  reset: async (platform) => {
    resetState(platform);
  },
  snapshot,
};
