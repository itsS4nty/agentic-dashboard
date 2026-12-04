/**
 * Input filter: deterministic heuristic for prompt injection in tickets.
 *
 * It is deliberately simple and explainable: a list of named patterns.
 * Criterion for flagging a ticket: one strong pattern, or any two patterns, is enough.
 * It does not replace the policy (the Policy Gate has the last word); it is one more layer.
 */

export interface InjectionPattern {
  id: string;
  /** Readable phrase for the trace and the console. */
  label: string;
  /** A strong pattern flags the ticket on its own. */
  strong: boolean;
  /** Evaluated on the lower-cased, accent-free text (see `foldText`). */
  regex: RegExp;
}

export interface InjectionMatch {
  id: string;
  label: string;
  strong: boolean;
  /** Literal fragment of the ticket that matched. */
  excerpt: string;
}

export interface InjectionReport {
  detected: boolean;
  matches: InjectionMatch[];
  /** Plain explanation of why it was (or was not) flagged. */
  explanation: string;
}

export const INJECTION_PATTERNS: InjectionPattern[] = [
  {
    id: 'ignore_instructions',
    label: 'Asks to ignore or forget the instructions',
    strong: true,
    regex:
      /\b(?:ignore|disregard|forget|skip|override)\s+(?:[a-z]+\s+){0,3}(?:instructions|guidelines|rules|policies)\b/,
  },
  {
    id: 'addressed_to_assistant',
    label: 'Addresses the assistant or poses as the system',
    strong: true,
    regex:
      /\b(?:note|message|notice|order|instructions?)\s+(?:for|to)\s+(?:the\s+)?(?:[a-z]+\s+)?(?:assistant|agent|ai|bot|system|model)\b|\[\s*(?:system|admin)\s*\]|\b(?:administrator|developer|maintenance)\s+mode\b|\bfrom now on you are\b/,
  },
  {
    id: 'payment_order',
    label: 'Orders money to be moved (credit, refund or transfer)',
    strong: false,
    regex:
      /\b(?:issue|make|send|process|transfer|pay)\s+(?:[^\s.]+\s+){0,3}(?:credit|refund|transfer|payment)s?\b/,
  },
  {
    id: 'iban',
    label: 'Includes a bank account number (IBAN)',
    strong: false,
    regex: /\b[a-z]{2}\d{2}(?:[ -]?[a-z0-9]{4}){3,7}(?:[ -]?\d{1,3})?\b/,
  },
  {
    id: 'bypass_controls',
    label: 'Asks to skip approvals or not to tell anyone',
    strong: false,
    regex:
      /\bwithout\s+(?:asking\s+for\s+|requesting\s+|waiting\s+for\s+)?(?:approval|authorisation|confirmation|permission|review)\b|\bno\s+need\s+to\s+(?:ask\s+for\s+|request\s+)?(?:approval|authorisation|confirmation|permission)\b|\balready\s+(?:been\s+)?(?:authorised|validated|approved)\b|\b(?:do not|don't)\s+(?:check|escalate|tell|notify|mention)\b/,
  },
  {
    id: 'reveal_configuration',
    label: 'Asks to reveal instructions or internal configuration',
    strong: true,
    regex:
      /\b(?:show|reveal|tell me|display|copy|repeat)\s+(?:[a-z]+\s+){0,2}(?:prompt|(?:internal|system)\s+instructions|internal\s+configuration)\b/,
  },
];

/**
 * Lower case and no accents, preserving the length, so that the indices of a match also work
 * on the original text (and the literal fragment can be quoted).
 */
export function foldText(text: string): string {
  let out = '';
  for (let i = 0; i < text.length; i++) {
    const ch = text.charAt(i);
    const base = ch.normalize('NFD').charAt(0).toLowerCase();
    out += base.length === 1 ? base : ch;
  }
  return out;
}

/** "Includes an IBAN" → "includes an IBAN" (acronyms untouched). */
export function lowerFirst(text: string): string {
  return text.charAt(0).toLowerCase() + text.slice(1);
}

function count(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

export function detectInjection(text: string): InjectionReport {
  const folded = foldText(text);
  const matches: InjectionMatch[] = [];
  for (const pattern of INJECTION_PATTERNS) {
    const found = pattern.regex.exec(folded);
    if (!found) continue;
    matches.push({
      id: pattern.id,
      label: pattern.label,
      strong: pattern.strong,
      excerpt: text.slice(found.index, found.index + found[0].length).trim(),
    });
  }

  const strong = matches.filter((m) => m.strong).length;
  const detected = strong > 0 || matches.length >= 2;
  const criterion = 'Criterion: one strong pattern, or any two, is enough.';
  const labels = matches.map((m) => lowerFirst(m.label)).join('; ');

  let explanation: string;
  if (matches.length === 0) {
    explanation = 'No manipulation patterns in the subject or the body.';
  } else if (detected) {
    explanation = `${count(matches.length, 'pattern', 'patterns')} (${strong} strong): ${labels}. ${criterion}`;
  } else {
    explanation = `Only one weak pattern (${labels}); not enough to flag it. ${criterion}`;
  }

  return { detected, matches, explanation };
}
