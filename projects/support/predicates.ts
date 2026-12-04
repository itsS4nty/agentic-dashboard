/**
 * Policy predicates for the support project.
 */
import type { PolicyPredicate } from '../../platform/contracts.ts';
import { detectInjection } from './injection.ts';
import { findSeed, findTicket, ticketText } from './state.ts';

function looksInjected(platform: Parameters<PolicyPredicate>[0]['platform'], ticketId: unknown): boolean {
  const ticket = findTicket(platform, ticketId);
  if (ticket) return ticket.injectionDetected === true || detectInjection(ticketText(ticket)).detected;
  // A ticket that has not yet reached the inbox is evaluated all the same, directly on its text.
  const seed = findSeed(ticketId);
  return seed ? detectInjection(ticketText(seed)).detected : false;
}

/**
 * `injection_suspected`: the ticket in the input, or the case's ticket, is flagged as a
 * manipulation attempt (by the input filter or by the agent). It is recalculated from the text in
 * case the filter never got to run.
 */
export const injectionSuspected: PolicyPredicate = ({ input, caseId, platform }) => {
  const inputTicketId = input && typeof input === 'object' ? (input as { ticketId?: unknown }).ticketId : undefined;
  if (inputTicketId !== undefined && looksInjected(platform, inputTicketId)) return true;

  const record = platform.cases.get(caseId);
  if (!record) return false;
  if (record.data.injectionDetected === true) return true;
  return record.data.ticketId !== undefined && looksInjected(platform, record.data.ticketId);
};
