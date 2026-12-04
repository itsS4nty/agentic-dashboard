/**
 * Simulated-mode script for the `billing` agent.
 * Sequence: read invoice → read contract → record findings → propose correction → summary.
 * The analysis comes from the real data (same invoice, same contract), not from fixed text.
 */
import type { MockContext, MockScript, MockToolResult, MockTurn } from '../../platform/contracts.ts';
import { needsJudgement } from './checks.ts';
import { catalog, computeTotals, contractFor, describeInvoice, eur, findInvoice, lineBase, round2, withVat } from './data.ts';
import type { Contract, Invoice } from './types.ts';

interface Issue {
  lineIndex: number;
  kind: 'discount' | 'concept';
  title: string;
  detail: string;
  amountImpact: number;
}

/** Words that give away bakehouse machinery, excluded from the contract's service scope. */
const WORKSHOP_WORDS = ['oven', 'proofing chamber', 'mixer', 'weighing scale'];

function analyse(invoice: Invoice, contract: Contract): Issue[] {
  return needsJudgement(invoice, { contract, catalog: catalog(), batch: [invoice] }).map((hit) => {
    const index = hit.lineIndex ?? 0;
    const line = invoice.lines[index];
    const amount = withVat(lineBase(line), line.vatRate);
    if (line.unitPrice < 0) {
      return {
        lineIndex: index,
        kind: 'discount',
        title: 'Discount not backed by the contract',
        detail:
          `Line ${index + 1} "${line.description}": ${eur(Math.abs(lineBase(line)))} net, ${eur(amount)} with VAT. ` +
          `Contract ${contract.number} does not provide for discounts and requires a written agreement signed by both parties. ` +
          'The only justification is the note on the invoice, which mentions a telephone agreement that is not recorded in writing. ' +
          'It may make commercial sense, but as it stands it has no supporting evidence.',
        amountImpact: amount,
      };
    }
    const mentions = WORKSHOP_WORDS.filter((w) => line.description.toLowerCase().includes(w));
    return {
      lineIndex: index,
      kind: 'concept',
      title: 'Description does not fit the contracted service',
      detail:
        `Line ${index + 1} bills "${line.description}" under reference ${line.sku} ` +
        `(${line.qty} × ${eur(line.unitPrice)}, ${eur(amount)} with VAT). ` +
        (mentions.length > 0
          ? `It mentions ${mentions.join(', ')}: bakehouse machinery that contract ${contract.number} expressly excludes. `
          : `The text does not correspond to the service for that reference in contract ${contract.number}. `) +
        'It looks like work that does not belong to this contract, billed at the technician visit rate.',
      amountImpact: amount,
    };
  });
}

function lastResult(ctx: MockContext, name: string): MockToolResult | undefined {
  return [...ctx.allResults].reverse().find((r) => r.name === name);
}

function firstLine(text: string): string {
  return text.split('\n')[0];
}

function closing(where: string, issued: boolean, findings: MockToolResult[], correction: MockToolResult): string {
  const n = findings.length;
  const atStake = round2(findings.reduce((sum, f) => sum + Math.abs(Number(f.input?.amountImpact) || 0), 0));
  const head =
    `Summary: I have reviewed ${where} (${issued ? 'issued' : 'draft'}) against the contract and recorded ` +
    `${n} ${n === 1 ? 'finding' : 'findings'} with ${eur(atStake)} at stake.`;
  switch (correction.decision) {
    case 'escalate':
      return (
        `${head} I have not modified it: it has been issued and the policy has escalated the corrective invoice to a person. ` +
        'Pending: Administration to validate the finding and decide whether to issue the corrective invoice.'
      );
    case 'approve':
      return `${head} I have proposed correcting the draft. Pending: human approval; it is not applied until then.`;
    case 'shadow':
      return `${head} The dial is in shadow mode: the correction has been recorded but not applied.`;
    case 'deny':
      return `${head} The policy has blocked the correction (${firstLine(correction.content)}). Pending: manual review.`;
    default:
      return correction.ok
        ? `${head} ${firstLine(correction.content)}`
        : `${head} The correction could not be applied: ${firstLine(correction.content)} Pending: manual review.`;
  }
}

export const billingMock: MockScript = (ctx): MockTurn => {
  const invoiceId = String(ctx.caseRecord.data?.invoiceId ?? '');

  const readInvoice = lastResult(ctx, 'invoices_get_invoice');
  if (!readInvoice) {
    return {
      text: 'I will start by reading the invoice flagged by the rules.',
      toolCalls: [{ name: 'invoices_get_invoice', input: { invoiceId } }],
    };
  }
  const invoice = findInvoice(ctx.platform, invoiceId);
  if (!readInvoice.executed || !readInvoice.ok || !invoice) {
    return { text: `I could not read invoice ${invoiceId}: ${firstLine(readInvoice.content)} It is left pending manual review.` };
  }
  const where = describeInvoice(ctx.platform, invoice);
  const issued = invoice.status === 'issued';

  const readContract = lastResult(ctx, 'invoices_get_contract');
  if (!readContract) {
    return {
      text:
        `${where} is ${issued ? 'an invoice that has already been issued' : 'a draft that has not been issued'}. ` +
        'I am looking up the customer\'s contract to compare descriptions, prices and terms.',
      toolCalls: [{ name: 'invoices_get_contract', input: { clientId: invoice.clientId } }],
    };
  }
  const contract = contractFor(invoice.clientId);
  if (!readContract.executed || !readContract.ok || !contract) {
    return { text: `I could not read the contract for ${where}: ${firstLine(readContract.content)} It is left pending manual review.` };
  }

  const findings = ctx.allResults.filter((r) => r.name === 'invoices_record_finding');
  const correction = lastResult(ctx, 'invoices_propose_correction');
  if (correction) return { text: closing(where, issued, findings, correction) };

  const issues = analyse(invoice, contract);
  if (issues.length === 0) {
    return { text: `I have reviewed ${where} against contract ${contract.number} and found nothing to correct.` };
  }
  const atStake = round2(issues.reduce((sum, i) => sum + i.amountImpact, 0));

  if (findings.length === 0) {
    const reading = issues
      .map((i) =>
        i.kind === 'discount'
          ? `The discount on line ${i.lineIndex + 1} is not provided for in the contract, which requires a written agreement; only a free-text note supports it.`
          : `Line ${i.lineIndex + 1} uses a correct reference and price, but the description does not fit the contracted service.`,
      )
      .join(' ');
    return {
      text: `${reading} Amount at stake: ${eur(atStake)} including VAT. I am recording the ${issues.length === 1 ? 'finding' : 'findings'} before proposing anything.`,
      toolCalls: issues.map((i) => ({
        name: 'invoices_record_finding',
        input: { invoiceId, title: i.title, detail: i.detail, amountImpact: i.amountImpact },
      })),
    };
  }

  const removed = new Set(issues.map((i) => i.lineIndex));
  const keep = invoice.lines
    .filter((_, index) => !removed.has(index))
    .map(({ description, sku, qty, unitPrice, vatRate }) => ({ description, sku, qty, unitPrice, vatRate }));
  const newTotal = computeTotals(keep).total;
  const lineList = [...removed].map((i) => i + 1).join(' and ');
  const what = issues.map((i) => i.title.toLowerCase()).join('; ');
  return {
    text: issued
      ? `${invoice.number} has already been issued, so I am not going to modify it. I am requesting a corrective invoice for a person to decide.`
      : `It is a draft: I propose removing line ${lineList}. The total would go from ${eur(invoice.total)} to ${eur(newTotal)}.`,
    toolCalls: [
      {
        name: 'invoices_propose_correction',
        input: {
          invoiceId,
          description: issued
            ? `Issue a corrective invoice for ${invoice.number} cancelling line ${lineList} (${what}). Total ${eur(invoice.total)} → ${eur(newTotal)}.`
            : `Remove line ${lineList} from the draft (${what}).`,
          newLines: keep,
        },
      },
    ],
  };
};
