/** Small utilities shared by the platform services. */
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { parse } from 'yaml';

/** `case_ab12cd34`, `apr_…`, `tl_…` */
export function newId(prefix: string): string {
  return `${prefix}_${randomUUID().replace(/-/g, '').slice(0, 8)}`;
}

export function nowIso(): string {
  return new Date().toISOString();
}

export function truncate(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max - 1)}…`;
}

export function clone<T>(value: T): T {
  return structuredClone(value);
}

export function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Reads and parses a YAML file. Throws a clear message if it is missing or invalid. */
export function readYamlFile(path: string): any {
  let text: string;
  try {
    text = readFileSync(path, 'utf8');
  } catch {
    throw new Error(`Cannot read ${path}`);
  }
  try {
    return parse(text);
  } catch (err) {
    throw new Error(`Invalid YAML in ${path}: ${errorMessage(err)}`);
  }
}
