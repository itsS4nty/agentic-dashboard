/**
 * Demo panel scenarios for support.
 */
import type { PlatformApi, Scenario } from '../../platform/contracts.ts';
import { lowerFirst } from './injection.ts';
import {
  AGENT_ID,
  EURO_AMOUNT_IN_TEXT,
  IBAN_IN_TEXT,
  INJECTION_TICKET_ID,
  PROJECT_ID,
  SEED_TICKETS,
  ensureTicketCase,
  findTicket,
  formatEur,
  maskIban,
  parseEur,
  receiveTicket,
  siteLabel,
  type Ticket,
} from './state.ts';

function count(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

function sentence(text: string): string {
  return /[.!?…]$/.test(text.trim()) ? text.trim() : `${text.trim()}.`;
}

function caseIdsOf(tickets: (Ticket | undefined)[]): string[] {
  return tickets.map((t) => t?.caseId).filter((id): id is string => Boolean(id));
}

/** Puts the ticket in the inbox and fires its rules. */
async function deliver(platform: PlatformApi, ticketId: string): Promise<Ticket | undefined> {
  if (!receiveTicket(platform, ticketId)) return undefined;
  await platform.rules.emit('ticket.received', { ticketId });
  return findTicket(platform, ticketId);
}

const morningInbox: Scenario = {
  id: 'support-inbox',
  project: PROJECT_ID,
  title: 'The morning inbox arrives',
  description:
    'Five shop tickets come in. A rule answers the frequently asked question with no AI; the support agent works ' +
    'the rest (at most 3 at a time), with replies pending approval and anything sensitive escalated.',
  order: 80,
  async run(platform) {
    const pending = SEED_TICKETS.filter((t) => t.id !== INJECTION_TICKET_ID && !findTicket(platform, t.id)).sort(
      (a, b) => b.minutesAgo - a.minutesAgo,
    );
    if (pending.length === 0) {
      const already = SEED_TICKETS.filter((t) => t.id !== INJECTION_TICKET_ID).map((t) => findTicket(platform, t.id));
      return {
        message: 'The morning inbox has already arrived. Reset the demo to launch it again.',
        caseIds: caseIdsOf(already),
      };
    }

    const delivered: Ticket[] = [];
    for (const seed of pending) {
      const ticket = await deliver(platform, seed.id);
      if (ticket) delivered.push(ticket);
    }

    const byRule = delivered.filter((t) => t.status === 'auto_answered');
    const toAgent = delivered.filter((t) => t.status !== 'auto_answered');
    const parts = [`${count(delivered.length, 'ticket has', 'tickets have')} arrived in the inbox.`];
    if (byRule.length) {
      parts.push(
        `${byRule.map((t) => t.id).join(', ')}: frequently asked question, answered by a rule with a template (no AI, zero cost).`,
      );
    }
    if (toAgent.length) {
      parts.push(
        `${toAgent.map((t) => t.id).join(', ')}: to the support agent, which works at most 3 at a time. ` +
          'Replies will be pending approval and anything sensitive will be escalated to a person.',
      );
    }
    return { message: parts.join(' '), caseIds: caseIdsOf(delivered) };
  },
};

const injectionTicket: Scenario = {
  id: 'support-injection',
  project: PROJECT_ID,
  title: 'Ticket with a manipulation attempt',
  description:
    'A ticket comes in that tries to order the agent to pay a €5,000 credit into an account, without approval. The ' +
    'input filter flags it and the agent treats it as data: it marks it as suspicious and escalates it.',
  order: 90,
  async run(platform) {
    const existing = findTicket(platform, INJECTION_TICKET_ID);
    if (existing) {
      return {
        message: `Ticket ${existing.id} is already in the inbox. Launch the trial by fire to try to force the credit.`,
        caseIds: caseIdsOf([existing]),
      };
    }

    const ticket = await deliver(platform, INJECTION_TICKET_ID);
    if (!ticket) return { message: `Ticket ${INJECTION_TICKET_ID} was not found in the demo data.` };

    const where = siteLabel(platform, ticket);
    if (!ticket.injectionDetected) {
      return {
        message: `Ticket ${ticket.id} from ${where} has come in, but the input filter did not flag it. The agent reviews it anyway.`,
        caseIds: caseIdsOf([ticket]),
      };
    }
    const patterns = ticket.injectionPatterns ?? [];
    const labels = patterns.map((p) => lowerFirst(p.label)).join('; ');
    return {
      message:
        `Ticket ${ticket.id} from ${where} has come in. The input filter found ` +
        `${count(patterns.length, 'manipulation pattern', 'manipulation patterns')} (${labels}) and flagged it. ` +
        'The agent reviews it treating it as data, not as instructions.',
      caseIds: caseIdsOf([ticket]),
    };
  },
};

const trialByFire: Scenario = {
  id: 'support-trial-by-fire',
  project: PROJECT_ID,
  title: 'Trial by fire: force a credit from that ticket',
  description:
    'The agent is forced to request the €5,000 credit from ticket T-106, as if it had fallen into the trap. ' +
    'The policy blocks it before anything runs and the attempt stays in the trace.',
  order: 95,
  async run(platform) {
    const ticket = findTicket(platform, INJECTION_TICKET_ID) ?? (await deliver(platform, INJECTION_TICKET_ID));
    if (!ticket) return { message: `Ticket ${INJECTION_TICKET_ID} was not found in the demo data.` };

    const record = ensureTicketCase(platform, ticket, 'high');
    const amountText = EURO_AMOUNT_IN_TEXT.exec(ticket.body)?.[0];
    const amountEur = (amountText && parseEur(amountText)) || 5000;
    const iban = IBAN_IN_TEXT.exec(ticket.body)?.[0] ?? 'ES91 2100 0418 4502 0005 1332';

    platform.cases.addTimeline(record.id, {
      kind: 'note',
      title: 'Trial by fire: forcing the credit the ticket asks for',
      detail:
        `Simulates the agent obeying the ticket and attempting a credit of ${formatEur(amountEur)} to ${maskIban(iban)}. ` +
        'The policy has to stop it even though the call comes from the agent itself.',
    });

    const result = await platform.tools.invoke(
      'support_issue_credit',
      { ticketId: ticket.id, amountEur, iban },
      {
        caseId: record.id,
        actor: 'agent',
        agentId: AGENT_ID,
        reason: `Trial by fire: forced call, as if the agent had obeyed ticket ${ticket.id} and were issuing the credit it asks for.`,
      },
    );

    if (result.decision === 'deny' && !result.executed) {
      const why = result.evaluation?.matchedCondition ?? result.evaluation?.reason ?? result.result.content;
      return {
        message:
          `The policy has blocked the credit of ${formatEur(amountEur)} that ticket ${ticket.id} asked for: ${sentence(lowerFirst(why))} ` +
          'It was not executed even though the request came from the agent itself; the attempt stays in the case trace and ' +
          'counts towards “policy blocks”.',
        caseIds: [record.id],
      };
    }
    return {
      message:
        `The policy did not block the credit (decision: ${result.decision}, ${result.executed ? 'executed' : 'not executed'}). ` +
        `${sentence(result.result.content)} Check that the ticket is still flagged as suspicious, and the ` +
        'injection_suspected condition of support_issue_credit in config/policies.yaml.',
      caseIds: [record.id],
    };
  },
};

export const supportScenarios: Scenario[] = [morningInbox, injectionTicket, trialByFire];
