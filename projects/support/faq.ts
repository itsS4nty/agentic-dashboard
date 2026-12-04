/**
 * Catalogue of frequently asked questions with pre-approved templates.
 * Matching is literal (on text without accents or punctuation): if the shop asks using one of
 * the catalogue's phrasings, a rule answers, with no AI.
 */
import { readFileSync } from 'node:fs';
import { foldText } from './injection.ts';

export interface FaqEntry {
  id: string;
  title: string;
  phrasings: string[];
  /** Accepts `{name}` and `{site}`. */
  answer: string;
}

export interface FaqMatch {
  entry: FaqEntry;
  phrasing: string;
}

export const FAQ_ENTRIES: FaqEntry[] = (
  JSON.parse(readFileSync(new URL('./data/faq.json', import.meta.url), 'utf8')) as { faqs: FaqEntry[] }
).faqs;

function normalize(text: string): string {
  return foldText(text).replace(/[^a-z0-9]+/g, ' ').trim();
}

export function matchFaq(subject: string, body: string): FaqMatch | undefined {
  const haystack = ` ${normalize(`${subject}\n${body}`)} `;
  for (const entry of FAQ_ENTRIES) {
    for (const phrasing of entry.phrasings) {
      if (haystack.includes(` ${normalize(phrasing)} `)) return { entry, phrasing };
    }
  }
  return undefined;
}

export function renderFaqAnswer(entry: FaqEntry, vars: { name: string; site: string }): string {
  return entry.answer.replace(/\{(name|site)\}/g, (_, key: 'name' | 'site') => vars[key]);
}
