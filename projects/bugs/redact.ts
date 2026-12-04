/**
 * Secrets of the code project (the GitHub token) and text clean-up.
 *
 * The token only lives in `process.env` and in memory. Any text going from git, the tests or the
 * GitHub API to traces, notifications, snapshots or the model goes through `redact` first, and
 * child processes (git, tests) get an environment without variables holding secrets.
 */
import { Buffer } from 'node:buffer';

const HIDDEN = '[hidden]';
const secrets = new Set<string>();

/** Registers a secret to be hidden, along with its usual encoded forms. */
export function registerSecret(value: string | undefined): void {
  const secret = value?.trim();
  if (!secret || secret.length < 6) return;
  secrets.add(secret);
  secrets.add(encodeURIComponent(secret));
  secrets.add(Buffer.from(`x-access-token:${secret}`).toString('base64'));
  secrets.add(Buffer.from(secret).toString('base64'));
}

/** Hides registered secrets, authorisation headers and GitHub-shaped tokens. */
export function redact(text: string): string {
  if (!text) return text;
  let out = text;
  // Longest first, so no leftovers of an encoded form remain.
  for (const secret of [...secrets].sort((a, b) => b.length - a.length)) out = out.split(secret).join(HIDDEN);
  return out
    .replace(/(authorization:\s*(?:basic|bearer|token)\s+)[^\s'"]+/gi, `$1${HIDDEN}`)
    .replace(/(extraheader\s*[=:]\s*)[^\n]*/gi, `$1${HIDDEN}`)
    .replace(/(GIT_CONFIG_VALUE_\d+\s*[=:]\s*)[^\n]*/g, `$1${HIDDEN}`)
    .replace(/\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})\b/g, HIDDEN);
}

const SECRET_ENV_NAME = /TOKEN|SECRET|PASSWORD|PASSWD|API_KEY|ACCESS_KEY|PRIVATE_KEY|CREDENTIAL/i;

/**
 * Copy of the environment without variables holding secrets, for child processes (git and tests).
 * The code the tests run is written by an agent: it must not be able to read the GitHub token or other keys.
 */
export function childEnv(extra: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [name, value] of Object.entries(process.env)) {
    if (SECRET_ENV_NAME.test(name)) continue;
    if (value !== undefined && [...secrets].some((secret) => value.includes(secret))) continue;
    env[name] = value;
  }
  return { ...env, ...extra };
}
