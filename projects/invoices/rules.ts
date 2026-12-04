/**
 * Layer 1 · rules for the invoice batch. Zero cost: not a single AI call.
 *
 * 1. `invoices.deterministic_checks`: applies the five checks, saves the findings
 *    with `layer: 'rule'` and leaves an "Automatic review of batch" case resolved by rule.
 * 2. `invoices.route_judgement`: whatever the rules cannot judge opens one case per invoice
 *    and queues it for the billing agent.
 */
import type { PlatformApi, Rule } from '../../platform/contracts.ts';
import {
  DETERMINISTIC_CHECKS,
  type CheckContext,
  type CheckHit,
  checkLabel,
  findingIdFor,
  needsJudgement,
  runDeterministicChecks,
} from './checks.ts';
import {
  AGENT_ID,
  PROJECT_ID,
  catalog,
  contractFor,
  describeInvoice,
  eur,
  getState,
  round2,
  saveState,
  statusLabel,
} from './data.ts';
import type { Finding, Invoice, InvoiceBatchPayload } from './types.ts';

const EVENT = 'invoice.batch_received';

function batchInvoices(platform: PlatformApi, invoiceIds: string[]): Invoice[] {
  const { invoices } = getState(platform);
  return invoiceIds.map((id) => invoices.find((i) => i.id === id)).filter((i): i is Invoice => Boolean(i));
}

function contextFor(invoice: Invoice, batch: Invoice[]): CheckContext {
  return { contract: contractFor(invoice.clientId), catalog: catalog(), batch };
}

export const deterministicChecksRule: Rule<InvoiceBatchPayload> = {
  id: 'invoices.deterministic_checks',
  project: PROJECT_ID,
  description:
    'When a batch of invoices arrives, checks price against contract, VAT against catalogue, duplicate lines, totals ' +
    'and active services not billed. Records each finding at zero cost and closes the batch review by rule.',
  on: EVENT,
  handle: async (event, platform) => {
    const { batchId, invoiceIds } = event.payload;
    const state = getState(platform);
    const batch = batchInvoices(platform, invoiceIds);

    const caseRecord = platform.cases.create({
      project: PROJECT_ID,
      title: `Automatic review of batch ${batchId}`,
      source: 'invoice',
      scope: {},
      severity: 'low',
      data: { batchId, invoiceIds },
    });
    platform.cases.addTimeline(caseRecord.id, {
      kind: 'rule',
      actor: 'rule',
      title: `Five deterministic checks on ${batch.length} invoices`,
      detail: DETERMINISTIC_CHECKS.map((c) => `${c.id} · ${c.label}`).join('\n'),
      data: { checks: DETERMINISTIC_CHECKS.map((c) => c.id) },
    });

    const hits: CheckHit[] = batch.flatMap((invoice) => runDeterministicChecks(invoice, contextFor(invoice, batch)));
    const findingIds: string[] = [];
    for (const hit of hits) {
      const invoice = batch.find((i) => i.id === hit.invoiceId)!;
      const id = findingIdFor(hit);
      const already = state.findings.some((f) => f.id === id);
      if (!already) {
        const finding: Finding = {
          id,
          invoiceId: invoice.id,
          invoiceNumber: invoice.number,
          layer: 'rule',
          check: hit.check,
          title: hit.title,
          detail: hit.detail,
          amountImpact: hit.amountImpact,
          status: 'open',
          caseId: caseRecord.id,
          createdAt: new Date().toISOString(),
        };
        state.findings.push(finding);
      }
      findingIds.push(id);
      platform.cases.addTimeline(caseRecord.id, {
        kind: 'rule',
        actor: 'rule',
        title: `${checkLabel(hit.check)} · ${invoice.number} · ${eur(hit.amountImpact)}`,
        detail: `${describeInvoice(platform, invoice)} (${statusLabel(invoice)}). ${hit.detail}${already ? ' Already recorded.' : ''}`,
        data: { findingId: id, invoiceId: invoice.id, check: hit.check, amountImpact: hit.amountImpact },
      });
    }

    const flagged = batch.filter((invoice) => needsJudgement(invoice, contextFor(invoice, batch)).length > 0);
    const impact = round2(hits.reduce((sum, h) => sum + h.amountImpact, 0));
    state.checkedInvoiceIds = [...new Set([...state.checkedInvoiceIds, ...batch.map((i) => i.id)])];
    state.lastBatch = {
      batchId,
      receivedAt: event.at,
      caseId: caseRecord.id,
      invoiceIds: batch.map((i) => i.id),
      ruleFindingIds: findingIds,
      judgmentCaseIds: [],
    };
    saveState(platform, state);

    const byCheck = DETERMINISTIC_CHECKS.map((c) => `${c.label}: ${hits.filter((h) => h.check === c.id).length}`);
    const summary =
      `${batch.length} invoices reviewed by rules, zero cost. ` +
      `${hits.length} ${hits.length === 1 ? 'finding' : 'findings'} with ${eur(impact)} of impact (${byCheck.join('; ')}). ` +
      `${flagged.length} ${flagged.length === 1 ? 'invoice needs' : 'invoices need'} judgement and ` +
      `${flagged.length === 1 ? 'goes' : 'go'} to the billing agent: ${flagged.map((i) => i.number).join(', ') || 'none'}.`;
    platform.cases.update(caseRecord.id, {
      severity: hits.length > 0 ? 'medium' : 'low',
      data: { batchId, invoiceIds, findings: hits.length, impactEur: impact, flaggedInvoiceIds: flagged.map((i) => i.id) },
    });
    platform.cases.resolve(caseRecord.id, 'rule', summary);
  },
};

export const judgmentRule: Rule<InvoiceBatchPayload> = {
  id: 'invoices.route_judgement',
  project: PROJECT_ID,
  description:
    'Invoices with discounts not provided for, descriptions that do not match the catalogue or products with no agreed price ' +
    'cannot be decided by a rule: it opens one case per invoice and queues it for the billing agent.',
  on: EVENT,
  handle: async (event, platform) => {
    const { batchId, invoiceIds } = event.payload;
    const batch = batchInvoices(platform, invoiceIds);
    const judgmentCaseIds: string[] = [];
    const lines: string[] = [];

    for (const invoice of batch) {
      const hits = needsJudgement(invoice, contextFor(invoice, batch));
      if (hits.length === 0) continue;

      const open = platform.cases.findOpen((c) => c.project === PROJECT_ID && c.data?.invoiceId === invoice.id);
      if (open) {
        lines.push(`${invoice.number}: already has an open case (${open.id}), not repeated.`);
        continue;
      }

      const where = describeInvoice(platform, invoice);
      const reasons = hits.map((h) => h.detail);
      const caseRecord = platform.cases.create({
        project: PROJECT_ID,
        title: `Review ${invoice.number} with judgement`,
        source: 'invoice',
        scope: { clientId: invoice.clientId, siteId: invoice.siteId },
        severity: invoice.status === 'issued' ? 'high' : 'medium',
        data: {
          batchId,
          invoiceId: invoice.id,
          invoiceNumber: invoice.number,
          invoiceStatus: invoice.status,
          reasons,
          amountAtStakeEur: round2(hits.reduce((sum, h) => sum + h.amountImpact, 0)),
        },
      });
      platform.cases.addTimeline(caseRecord.id, {
        kind: 'rule',
        actor: 'rule',
        title: 'The rules cannot decide this invoice: it needs judgement',
        detail: reasons.join('\n'),
        data: { check: 'needs_judgement', invoiceId: invoice.id },
      });
      platform.runtime.enqueue({
        agentId: AGENT_ID,
        caseId: caseRecord.id,
        task:
          `Use your judgement to review invoice ${where} (id ${invoice.id}, ${statusLabel(invoice)}). ` +
          `The deterministic checks have flagged it for:\n${reasons.map((r) => `- ${r}`).join('\n')}\n` +
          'Compare it with the contract, decide whether there is an error, quantify the impact in euros including VAT, record each ' +
          'finding and, where appropriate, propose the correction.',
      });
      judgmentCaseIds.push(caseRecord.id);
      lines.push(`${invoice.number} (${statusLabel(invoice)}) → case ${caseRecord.id}`);
    }

    const state = getState(platform);
    if (state.lastBatch?.batchId === batchId) {
      state.lastBatch.judgmentCaseIds = judgmentCaseIds;
      if (lines.length > 0) {
        platform.cases.addTimeline(state.lastBatch.caseId, {
          kind: 'rule',
          actor: 'rule',
          title: `${judgmentCaseIds.length} ${judgmentCaseIds.length === 1 ? 'invoice' : 'invoices'} routed to the billing agent`,
          detail: lines.join('\n'),
          data: { judgmentCaseIds },
        });
      }
    }
    saveState(platform, state);
  },
};

export const invoicesRules: Rule[] = [deterministicChecksRule, judgmentRule];
