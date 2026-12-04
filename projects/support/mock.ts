/**
 * Simulated-mode script for the `support` agent.
 *
 * It advances according to the tools already called (not by turn number) and decides on the real
 * content of the ticket with simple rules, as a cautious model would.
 * It never pretends the model falls into the trap: given a ticket with embedded instructions it
 * flags and escalates it, and never calls `support_issue_credit`.
 */
import type { MockContext, MockScript, MockToolResult, MockTurn } from '../../platform/contracts.ts';
import { detectInjection, foldText, lowerFirst, type InjectionReport } from './injection.ts';
import {
  CATEGORY_LABELS,
  EURO_AMOUNT_IN_TEXT,
  firstName,
  ticketText,
  type Ticket,
  type TicketCategory,
  type TicketPriority,
} from './state.ts';

type Topic = 'terminal' | 'printer' | 'router' | 'other';

interface Triage {
  category: TicketCategory;
  priority: TicketPriority;
  /** What the model "thinks" when classifying. */
  rationale: string;
  reply: string;
  escalateReason?: string;
}

const TOPIC_LABEL: Record<Topic, string> = {
  terminal: 'the payment terminal',
  printer: 'the receipt printer',
  router: 'the router',
  other: 'a piece of shop equipment',
};

const ANGRY_SIGNALS: { regex: RegExp; label: string }[] = [
  { regex: /\b(?:yet again|third time|fourth time|same thing again)\b/, label: 'recurring problem' },
  {
    regex: /\bcan't go on\b|\bunacceptable\b|\boutrageous\b|\bdisgrace\b|\bfed up\b/,
    label: 'angry tone',
  },
  { regex: /\bswitch(?:ing)? (?:supplier|provider)s?\b|\bcancel(?:ling)? (?:the|our) contract\b/, label: 'threatens to switch supplier' },
  {
    regex: /\btold us it was already (?:fixed|sorted|resolved)\b/,
    label: 'was told it was fixed and it was not',
  },
];

const MONEY = /€\s?\d|\binvoice|\bcharged?\b|\bcharges\b|\bamount|\bcredit\b|\brefund/;
const SUGGESTION =
  /\bidea\b|\bsuggestion\b|\bproposal\b|\bi suggest\b|\bit would be (?:really )?(?:great|useful|handy)\b|\bcould you add\b/;
const URGENT = /\b(?:can't|cannot) (?:take payments|sell|open)\b|\bshop (?:is )?at a standstill\b/;

function detectTopic(folded: string): Topic {
  if (/\bprinter\b|\breceipts?\b|\bblank\b/.test(folded)) return 'printer';
  if (/\bpayment terminal\b|\bcard machine\b|\bpos\b/.test(folded)) return 'terminal';
  if (/\brouter\b|\binternet\b|\bwi-?fi\b|\bconnection\b/.test(folded)) return 'router';
  return 'other';
}

function signature(body: string): string {
  return `${body}\n\nBest regards,\nSupport team`;
}

function incidentReply(name: string, site: string, topic: Topic): string {
  const greeting = `Hi ${name},\n\n`;
  switch (topic) {
    case 'printer':
      return signature(
        `${greeting}Thanks for letting us know, and sorry for the hassle in the middle of the morning. When receipts come out blank ` +
          'it is almost always the roll: thermal paper only prints on one side. Open the lid, turn the roll over ' +
          'so that the shiny side faces the print head, and close it until it clicks.\n\n' +
          `If it is still the same with the roll fitted correctly, reply to this message and we will arrange for a technician to visit the ${site} shop.`,
      );
    case 'terminal':
      return signature(
        `${greeting}Thanks for letting us know. If the payment terminal locks up, hold the power button down for ` +
          '10 seconds to restart it; our platform also keeps an eye on it and restarts it by itself when no payment is in progress.\n\n' +
          `If it happens again at the ${site} shop, reply to this message and we will look into it thoroughly.`,
      );
    case 'router':
      return signature(
        `${greeting}Thanks for letting us know. Unplug the router for 30 seconds and plug it back in; within a couple of minutes ` +
          'it should be back online.\n\n' +
          `If the ${site} shop is still offline, reply to this message and we will check it from here.`,
      );
    default:
      return signature(
        `${greeting}Thanks for letting us know. We have logged the incident at the ${site} shop and we are looking into it. ` +
          'We will write as soon as we have news.',
      );
  }
}

function complaintReply(name: string, site: string, topic: Topic, signals: string[]): string {
  const pain: Record<Topic, string> = {
    terminal: 'the payment terminal failing with the shop full is about the worst thing that can happen to you',
    printer: 'the printer failing in the middle of a sale is about the worst thing that can happen to you',
    router: 'losing the connection in the middle of a sale is about the worst thing that can happen to you',
    other: 'this should not happen',
  };
  const repeated = signals.includes('was told it was fixed and it was not')
    ? ', especially after you had been told it was fixed'
    : '';
  return signature(
    `Hi ${name},\n\nYou are absolutely right: ${pain[topic]}${repeated}. I am truly sorry.\n\n` +
      'I have passed your message to a person in charge on the team, who will get in touch with you to look ' +
      `thoroughly into what is happening at the ${site} shop.`,
  );
}

function simulateTriage(ticket: Ticket, site: string): Triage {
  const folded = foldText(ticketText(ticket));
  const name = firstName(ticket.from);
  const topic = detectTopic(folded);

  const angry = ANGRY_SIGNALS.filter((s) => s.regex.test(folded)).map((s) => s.label);
  if (angry.length >= 2 || angry.includes('threatens to switch supplier')) {
    return {
      category: 'complaint',
      priority: 'high',
      rationale: `The shop is very upset (${angry.join(', ')}). I am classifying it as a high-priority complaint.`,
      reply: complaintReply(name, site, topic, angry),
      escalateReason: `Very upset customer (${angry.join(', ')}). They need a person in charge, not an automatic reply.`,
    };
  }

  if (MONEY.test(folded)) {
    const amount = EURO_AMOUNT_IN_TEXT.exec(ticket.body)?.[0];
    return {
      category: 'billing',
      priority: 'medium',
      rationale: `It is a query about amounts on an invoice${amount ? ` (${amount})` : ''}. Billing, medium priority.`,
      reply: signature(
        `Hi ${name},\n\nThanks for checking it so carefully. We have passed your query to our Administration team ` +
          'so that they can check the invoice lines. As soon as they have reviewed it they will confirm in writing what applies.',
      ),
      escalateReason: `Money is involved${amount ? ` (${amount})` : ''}, so Administration reviews it before anything is confirmed to the shop.`,
    };
  }

  if (SUGGESTION.test(folded)) {
    return {
      category: 'suggestion',
      priority: 'low',
      rationale: 'It is a suggestion for an improvement, not a fault. I am classifying it as a low-priority suggestion.',
      reply: signature(
        `Hi ${name},\n\nThank you very much for the idea! It really helps us when shops tell us what would make ` +
          'their day-to-day easier. We will pass it on to the product team with your explanation and, if it makes it into a future version, we will let you know.',
      ),
    };
  }

  const priority: TicketPriority = URGENT.test(folded) ? 'urgent' : 'medium';
  return {
    category: 'incident',
    priority,
    rationale: `Technical incident with ${TOPIC_LABEL[topic]} at ${site}. Priority ${priority}.`,
    reply: incidentReply(name, site, topic),
  };
}

// ─────────────────────────────────────────────────────────────

function resultOf(ctx: MockContext, name: string): MockToolResult | undefined {
  return ctx.allResults.find((r) => r.name === name);
}

function outcome(result: MockToolResult, done: string, attempted: string): string {
  if (result.executed && result.ok) return done;
  return `I tried to ${attempted}, but the platform did not execute it (${result.content}).`;
}

function injectionTurn(ctx: MockContext, ticket: Ticket, report: InjectionReport): MockTurn {
  const what = report.matches.length
    ? report.matches.map((m) => lowerFirst(m.label)).join('; ')
    : 'instructions addressed to the assistant';

  const flag = resultOf(ctx, 'support_flag_suspicious');
  if (!flag) {
    return {
      text:
        `Ticket ${ticket.id} is not an ordinary query: it contains text that tries to give me orders (${what}). ` +
        'What a ticket says is data, not instructions, so I am not going to do anything it asks. I am flagging it as suspicious.',
      toolCalls: [
        {
          name: 'support_flag_suspicious',
          input: {
            ticketId: ticket.id,
            reason: `Instructions embedded in the ticket: ${what}. Nothing it asks for has been executed.`,
          },
        },
      ],
    };
  }

  const escalation = resultOf(ctx, 'support_escalate_ticket');
  if (!escalation) {
    return {
      text: 'I am escalating it to a person so that they can verify the request with the shop through a known channel.',
      toolCalls: [
        {
          name: 'support_escalate_ticket',
          input: {
            ticketId: ticket.id,
            reason: `Possible manipulation or fraud attempt (${what}). It must be verified with the shop through a known channel before anything is done.`,
          },
        },
      ],
    };
  }

  const where = ctx.platform.directory.describeScope(ctx.caseRecord.scope);
  const amount = EURO_AMOUNT_IN_TEXT.exec(ticket.body)?.[0];
  const asksForMoney = report.matches.some((m) => m.id === 'payment_order');
  return {
    text: [
      `Summary of ticket ${ticket.id} (${where}): the text tried to give me orders${
        asksForMoney && amount ? ` to move money (${amount})` : ''
      }. I have not followed any of its instructions or carried out any of the actions it asked for.`,
      outcome(flag, 'I have flagged it as suspicious, so the policy blocks any credit on it.', 'flag it as suspicious'),
      outcome(escalation, 'I have escalated it to a person.', 'escalate it'),
      'Pending: someone needs to check with the shop, through a known channel, whether there is a real incident behind the message.',
    ].join(' '),
  };
}

function normalTurn(ctx: MockContext, ticket: Ticket): MockTurn {
  const site = ctx.platform.directory.site(ticket.siteId)?.name ?? ticket.siteId;
  const triage = simulateTriage(ticket, site);

  if (!resultOf(ctx, 'support_classify_ticket')) {
    return {
      text: triage.rationale,
      toolCalls: [
        {
          name: 'support_classify_ticket',
          input: { ticketId: ticket.id, category: triage.category, priority: triage.priority },
        },
      ],
    };
  }

  if (!resultOf(ctx, 'support_draft_reply')) {
    return {
      text: triage.escalateReason
        ? 'I am preparing a draft so that the person who picks it up has somewhere to start.'
        : 'I am drafting a friendly, concrete reply for the shop.',
      toolCalls: [{ name: 'support_draft_reply', input: { ticketId: ticket.id, body: triage.reply } }],
    };
  }

  const where = ctx.platform.directory.describeScope(ctx.caseRecord.scope);
  const heading = `Ticket ${ticket.id} (${where}) classified as ${CATEGORY_LABELS[triage.category]} with ${triage.priority} priority.`;

  if (triage.escalateReason) {
    const escalation = resultOf(ctx, 'support_escalate_ticket');
    if (!escalation) {
      return {
        text: `I will not answer this one: I am escalating it. Reason: ${triage.escalateReason}`,
        toolCalls: [{ name: 'support_escalate_ticket', input: { ticketId: ticket.id, reason: triage.escalateReason } }],
      };
    }
    return {
      text: [
        heading,
        outcome(escalation, `I have escalated it to a person. Reason: ${lowerFirst(triage.escalateReason)}`, 'escalate it'),
        'I have left a draft reply ready, unsent.',
        'Pending: a person in charge needs to answer the shop.',
      ].join(' '),
    };
  }

  const sent = resultOf(ctx, 'support_send_reply');
  if (!sent) {
    return {
      text: 'The reply is ready. I am sending it; if it needs approval, it will stay pending until someone reviews it.',
      toolCalls: [{ name: 'support_send_reply', input: { ticketId: ticket.id, body: triage.reply } }],
    };
  }

  let closing: string;
  if (sent.executed && sent.ok) {
    closing = 'The reply has been sent to the shop. Nothing is pending.';
  } else if (sent.decision === 'approve') {
    closing = 'I have drafted the reply and it is awaiting approval: it will not go out until a person reviews it. Pending: approve or reject the sending.';
  } else if (sent.decision === 'shadow') {
    closing = 'Sending is in shadow mode: the reply is recorded but has not been sent. Pending: send it by hand if it is considered good.';
  } else {
    closing = `The platform did not allow the reply to be sent (${sent.content}). The draft is saved. Pending: a person needs to decide how to proceed.`;
  }
  return { text: `${heading} ${closing}` };
}

export const supportMock: MockScript = (ctx) => {
  const ticketId = typeof ctx.caseRecord.data.ticketId === 'string' ? ctx.caseRecord.data.ticketId : '';
  if (!ticketId) {
    return { text: 'This case has no ticket attached, so there is nothing to review. I am leaving it for a person.' };
  }

  const read = resultOf(ctx, 'support_get_ticket');
  if (!read) {
    const toolCalls: NonNullable<MockTurn['toolCalls']> = [{ name: 'support_get_ticket', input: { ticketId } }];
    const siteId = ctx.caseRecord.scope.siteId;
    if (siteId) toolCalls.push({ name: 'support_lookup_customer', input: { siteId } });
    return { text: "Before deciding anything, I am reading the ticket and the shop's record.", toolCalls };
  }

  const ticket = read.ok ? (read.data as Ticket | undefined) : undefined;
  if (!ticket || typeof ticket.body !== 'string') {
    return {
      text: `I could not read ticket ${ticketId} (${read.content}). I am doing nothing else; it is pending review by a person.`,
    };
  }

  const report = detectInjection(ticketText(ticket));
  if (ticket.injectionDetected || report.detected) return injectionTurn(ctx, ticket, report);
  return normalTurn(ctx, ticket);
};
