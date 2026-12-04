/**
 * Shapes of the project snapshots as served by `GET /api/projects/:id`.
 * They mirror docs/CONTRACTS.md § 6; if the server changes the shape, change it here.
 */

// ── Devices (§ 6.1) ───────────────────────────────────────────

export type DeviceStatus = 'ok' | 'locked' | 'offline' | 'paper_out' | 'restarting';
export type DeviceType = 'payment_terminal' | 'printer' | 'router';

export interface DevicesDevice {
  id: string;
  type: DeviceType;
  label: string;
  model: string;
  softwareVersion: string;
  status: DeviceStatus;
  transactionInFlight: boolean;
  restartsLastHour: number;
  lastRestartAt?: string;
}

export interface DevicesSite {
  id: string;
  name: string;
  city: string;
  clientId: string;
  clientName: string;
  open: string;
  close: string;
  devices: DevicesDevice[];
}

export interface DevicesStoreNotice {
  at: string;
  siteId: string;
  message: string;
}

export interface DevicesFieldTicket {
  id: string;
  at: string;
  siteId: string;
  deviceId?: string;
  summary: string;
}

export interface DevicesSnapshot {
  ambient: boolean;
  clients: { id: string; name: string }[];
  sites: DevicesSite[];
  storeNotices: DevicesStoreNotice[];
  fieldTickets: DevicesFieldTicket[];
}

// ── Code (§ 6.2) ──────────────────────────────────────────

export interface TestRun {
  passed: number;
  failed: number;
  output: string;
}

/**
 * Result of the repository's CI for the PR's latest commit. `none` = there is no CI (the usual
 * case: the demo does not add it); the view then shows no GitHub test indicator.
 */
export type CiStatus = 'none' | 'pending' | 'success' | 'failure';

export interface PullRequest {
  id: string;
  title: string;
  branch: string;
  /** `closed`: closed on GitHub without merging. */
  status: 'open' | 'merged' | 'closed';
  createdAt: string;
  mergedAt?: string;
  closedAt?: string;
  caseId: string;
  description: string;
  diff: string;
  testsBefore: TestRun;
  testsAfter: TestRun;
  headSha?: string;
  /** GitHub mode only. */
  github?: { number: number; url: string; ci: CiStatus };
}

export interface BugsSnapshot {
  repoPath: string;
  version: string;
  branches: string[];
  prs: PullRequest[];
  /** `github` when a GitHub repository is connected. */
  mode: 'local' | 'github';
  remote?: { repo: string; url: string };
  /** GitHub configured but not usable: why work is being done locally. */
  warning?: string;
}

// ── Invoices (§ 6.3) ────────────────────────────────────────

export type InvoiceStatus = 'draft' | 'issued';
export type FindingLayer = 'rule' | 'llm';
export type FindingStatus = 'open' | 'corrected' | 'dismissed';

export interface InvoiceRow {
  id: string;
  number: string;
  clientId: string;
  clientName: string;
  date: string;
  status: InvoiceStatus;
  total: number;
  findings: number;
}

export interface Finding {
  id: string;
  invoiceId: string;
  invoiceNumber: string;
  layer: FindingLayer;
  check: string;
  title: string;
  detail: string;
  amountImpact: number;
  status: FindingStatus;
  caseId?: string;
}

export interface InvoicesStats {
  invoicesChecked: number;
  ruleFindings: number;
  llmFindings: number;
  /** Always 0: rules spend no tokens. */
  ruleCostUsd: number;
  llmCostUsd: number;
}

export interface InvoicesSnapshot {
  invoices: InvoiceRow[];
  findings: Finding[];
  stats: InvoicesStats;
}

// ── Support (§ 6.4) ─────────────────────────────────────────

export type TicketStatus = 'new' | 'triaged' | 'answered' | 'escalated' | 'auto_answered';

export interface Ticket {
  id: string;
  from: string;
  siteId: string;
  clientId: string;
  subject: string;
  body: string;
  receivedAt: string;
  category?: string;
  priority?: string;
  status: TicketStatus;
  draftReply?: string;
  sentReply?: string;
  injectionDetected?: boolean;
  caseId?: string;
}

export interface SupportSnapshot {
  tickets: Ticket[];
}

// ── Platform: agent creator ─────────────────────────────────
// Input of `POST /api/agent-requests` (replica of `projects/platform/spec.ts`, the source of truth)
// and snapshot of `GET /api/projects/platform`.

export type AgentTrigger = 'manual' | 'event';
export type ConnectionKind = 'http' | 'webhook';
export type OperationAccess = 'read' | 'write';
export type HttpMethod = 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
export type AgentSpecTier = 'fast' | 'reasoning';

export interface OperationSpec {
  name: string;
  description: string;
  access: OperationAccess;
  money?: boolean;
  method?: HttpMethod;
  path?: string;
}

export interface ConnectionSpec {
  /** 2–40 */
  name: string;
  kind: ConnectionKind;
  /** ≤ 300 */
  description: string;
  /** 1–8 */
  operations: OperationSpec[];
}

export interface AgentSpec {
  /** 3–60 */
  name: string;
  /** Slug `^[a-z][a-z0-9-]{2,29}$`; if missing, the server derives it from `name`. */
  id?: string;
  /** What it must do, in natural language: 20–4000. */
  purpose: string;
  trigger: AgentTrigger;
  /** With `trigger: 'event'`: an existing domain event (docs/CONTRACTS.md § 5). */
  event?: string;
  /** 0–6; the AI proposes any missing ones from `purpose`. */
  connections: ConnectionSpec[];
  /** Procedures, rules and tone: ≤ 8000. */
  context: string;
  tier: AgentSpecTier;
  /** US$0.05–5 per case. */
  budgetUsd: number;
  /** 3–25 */
  maxTurns: number;
  /** 2–60 */
  owner: string;
}

/** Validation error for a field. `field` uses dots or brackets: `connections[0].operations[1].name`. */
export interface SpecError {
  field: string;
  message: string;
}

export interface AgentRequestCreated {
  requestId: string;
  caseId: string;
  message: string;
}

export type AgentRequestStatus = 'queued' | 'working' | 'pr_open' | 'merged' | 'active' | 'closed' | 'failed';

export interface AgentRequest {
  id: string;
  caseId: string;
  name: string;
  agentId: string;
  createdAt: string;
  status: AgentRequestStatus;
  prId?: string;
  error?: string;
}

export interface AgentPrFile {
  path: string;
  status: 'added' | 'modified';
}

export interface ValidationStep {
  name: string;
  ok: boolean;
  output: string;
}

export interface AgentActivation {
  state: 'active' | 'restart_required';
  detail: string;
}

export interface AgentPr {
  id: string;
  title: string;
  branch: string;
  agentId: string;
  caseId: string;
  status: 'open' | 'merged' | 'closed';
  createdAt: string;
  mergedAt?: string;
  files: AgentPrFile[];
  diff: string;
  validation: { ok: boolean; steps: ValidationStep[] };
  envVars: string[];
  activation?: AgentActivation;
  github?: { number: number; url: string };
}

export interface PlatformSnapshot {
  mode: 'local' | 'github';
  remote?: { repo: string; url: string };
  /** GitHub configured but not usable: why work is being done locally. */
  warning?: string;
  baseBranch: string;
  requests: AgentRequest[];
  prs: AgentPr[];
}
