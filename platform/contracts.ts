/**
 * Shared platform contracts.
 *
 * Source of truth for ALL modules (platform, server, projects and console).
 * Only types and small constants: no logic lives here.
 * If a module needs something that is not here, it is added here first.
 */
import type Anthropic from '@anthropic-ai/sdk';

// ─────────────────────────────────────────────────────────────
// Autonomy and policies
// ─────────────────────────────────────────────────────────────

/** Autonomy ladder, from least to most. The dial moves this value. */
export type AutonomyLevel = 'shadow' | 'approve' | 'notify' | 'auto';
export const AUTONOMY_ORDER: readonly AutonomyLevel[] = ['shadow', 'approve', 'notify', 'auto'];

/** Result of evaluating the policy for a specific action. */
export type PolicyDecision = AutonomyLevel | 'deny' | 'escalate';

export type RiskClass =
  | 'read'
  | 'write_internal'
  | 'write_external'
  | 'financial'
  | 'physical'
  | 'code';

/** Hierarchical scope: customer → shop → device. */
export interface Scope {
  clientId?: string;
  siteId?: string;
  deviceId?: string;
}

export interface PolicyCondition {
  /** Names of registered predicates. ALL of them must hold. */
  when: string[];
  /**
   * `deny` and `escalate` always block.
   * An autonomy level can only LOWER the ceiling, never raise it.
   */
  decision: PolicyDecision;
  /** Readable phrase for traces and console: "A payment is in progress". */
  label: string;
}

export interface ActionPolicy {
  /** Exact tool name. */
  action: string;
  /** Default autonomy ceiling. This is what the dial moves. */
  level: AutonomyLevel;
  conditions?: PolicyCondition[];
}

export interface PolicyOverride {
  scope: Scope;
  action: string;
  level: AutonomyLevel;
}

export interface PolicyConfig {
  actions: ActionPolicy[];
  overrides: PolicyOverride[];
}

export interface PolicyEvaluation {
  action: string;
  scope: Scope;
  decision: PolicyDecision;
  /** Ceiling resolved by cascade: default → customer → shop. */
  ceiling: AutonomyLevel;
  ceilingSource: 'default' | 'client' | 'site' | 'unconfigured';
  /** `label` of the condition that decided, if any. */
  matchedCondition?: string;
  /** Explanation in English for the trace. */
  reason: string;
}

export interface PredicateArgs {
  action: string;
  input: any;
  scope: Scope;
  caseId: string;
  platform: PlatformApi;
}
export type PolicyPredicate = (args: PredicateArgs) => boolean | Promise<boolean>;

// ─────────────────────────────────────────────────────────────
// Customer and shop directory (config/clients.yaml)
// ─────────────────────────────────────────────────────────────

export interface Site {
  id: string;
  name: string;
  city: string;
  /** "HH:MM" local opening and closing time. */
  open: string;
  close: string;
}

export interface Client {
  id: string;
  name: string;
  sites: Site[];
}

export interface DirectoryService {
  clients(): Client[];
  client(id: string): Client | undefined;
  site(id: string): (Site & { clientId: string; clientName: string }) | undefined;
  /** "Panaderías Horno Real · Centro" */
  describeScope(scope: Scope): string;
}

// ─────────────────────────────────────────────────────────────
// Cases and traces
// ─────────────────────────────────────────────────────────────

export type CaseStatus =
  | 'open'
  | 'running'
  | 'waiting_approval'
  | 'resolved'
  | 'escalated'
  | 'failed';

export type CaseSource = 'device' | 'ticket' | 'invoice' | 'code' | 'call';
export type Severity = 'low' | 'medium' | 'high' | 'critical';
export type Actor = 'agent' | 'rule' | 'human';

export type TimelineKind =
  | 'created'
  | 'rule'
  | 'llm'
  | 'tool'
  | 'policy'
  | 'approval'
  | 'note'
  | 'status'
  | 'error';

export interface TimelineEntry {
  id: string;
  at: string;
  kind: TimelineKind;
  /** Short phrase in English. */
  title: string;
  detail?: string;
  actor?: Actor;
  agentId?: string;
  data?: Record<string, unknown>;
  // `llm` entries
  model?: string;
  inputTokens?: number;
  outputTokens?: number;
  costUsd?: number;
  latencyMs?: number;
  // `tool` / `policy` entries
  tool?: string;
  decision?: PolicyDecision;
  executed?: boolean;
}

export interface Case {
  id: string;
  project: string;
  agentId?: string;
  title: string;
  summary?: string;
  source: CaseSource;
  scope: Scope;
  status: CaseStatus;
  severity: Severity;
  resolvedBy?: Actor;
  createdAt: string;
  updatedAt: string;
  /** Project-specific payload. */
  data: Record<string, unknown>;
  costUsd: number;
  tokens: { input: number; output: number };
  timeline: TimelineEntry[];
}

export interface NewCase {
  project: string;
  title: string;
  source: CaseSource;
  scope: Scope;
  severity?: Severity;
  summary?: string;
  agentId?: string;
  data?: Record<string, unknown>;
}

export interface CaseService {
  create(input: NewCase): Case;
  get(id: string): Case | undefined;
  list(filter?: { project?: string; status?: CaseStatus }): Case[];
  /** First unclosed case (open/running/waiting_approval/escalated) matching the predicate. */
  findOpen(predicate: (c: Case) => boolean): Case | undefined;
  update(
    id: string,
    patch: Partial<Pick<Case, 'status' | 'summary' | 'agentId' | 'resolvedBy' | 'severity' | 'data' | 'title'>>,
  ): Case;
  /** Appends to the trace. `llm` entries add cost and tokens to the case. */
  addTimeline(id: string, entry: Omit<TimelineEntry, 'id' | 'at'>): TimelineEntry;
  resolve(id: string, by: Actor, summary?: string): Case;
  escalate(id: string, reason: string): Case;
}

// ─────────────────────────────────────────────────────────────
// Approvals and notifications
// ─────────────────────────────────────────────────────────────

export type ApprovalStatus = 'pending' | 'approved' | 'rejected' | 'executed' | 'failed';

export interface Approval {
  id: string;
  caseId: string;
  project: string;
  actor: Actor;
  agentId?: string;
  tool: string;
  input: unknown;
  scope: Scope;
  /** "Restart payment terminal PAY-01 · Pan de Pueblo · Alcalá" */
  summary: string;
  /** Why whoever proposes it is proposing it. */
  reason?: string;
  risk: RiskClass;
  status: ApprovalStatus;
  createdAt: string;
  decidedAt?: string;
  decidedBy?: string;
  comment?: string;
  result?: ToolResult;
}

export interface ApprovalService {
  create(input: Omit<Approval, 'id' | 'status' | 'createdAt'>): Approval;
  get(id: string): Approval | undefined;
  list(filter?: { status?: ApprovalStatus; caseId?: string }): Approval[];
  /** `approved` executes the tool with `skipPolicy` and records the result. */
  decide(id: string, decision: 'approved' | 'rejected', by: string, comment?: string): Promise<Approval>;
}

export interface Notification {
  id: string;
  at: string;
  level: 'info' | 'warning' | 'critical';
  title: string;
  detail?: string;
  caseId?: string;
  project?: string;
}

export interface NotificationService {
  push(input: Omit<Notification, 'id' | 'at'>): Notification;
  list(): Notification[];
}

// ─────────────────────────────────────────────────────────────
// Tools
// ─────────────────────────────────────────────────────────────

export interface ToolResult {
  ok: boolean;
  /** Text the model sees. */
  content: string;
  /** Structured data for rules, mock scripts and console. */
  data?: unknown;
}

export interface ToolContext {
  platform: PlatformApi;
  caseId: string;
  actor: Actor;
  agentId?: string;
  scope: Scope;
}

export interface ToolDefinition<I = any> {
  /** ^[a-z0-9_]+$ with the project prefix: `devices_restart_device`. No dots: the API does not accept them. */
  name: string;
  project: string;
  /** In English, written for the model. */
  description: string;
  inputSchema: {
    type: 'object';
    properties: Record<string, unknown>;
    required?: string[];
  };
  risk: RiskClass;
  /** Scope against which the policy is evaluated. Defaults to the case's. */
  scope?: (input: I, ctx: { platform: PlatformApi; caseId: string }) => Scope;
  /** Short phrase for the approval queue. */
  describe?: (input: I, platform: PlatformApi) => string;
  handler: (input: I, ctx: ToolContext) => Promise<ToolResult>;
}

export interface ToolInvocation {
  caseId: string;
  actor: Actor;
  agentId?: string;
  /** Why it is invoked (the model's preceding text or the rule's explanation). */
  reason?: string;
  /** Only to execute an action a person has already approved. */
  skipPolicy?: boolean;
}

export interface ToolInvokeOutcome {
  executed: boolean;
  decision: PolicyDecision;
  evaluation?: PolicyEvaluation;
  /** If not executed, a synthetic result explaining why. */
  result: ToolResult;
  approvalId?: string;
}

export interface ToolRegistry {
  register(tool: ToolDefinition): void;
  get(name: string): ToolDefinition | undefined;
  list(): ToolDefinition[];
  /** Schemas generated from the registry. Never written by hand in a prompt. */
  toApiTools(names: string[]): Anthropic.Tool[];
  /** ALWAYS goes through the Policy Gate (except `skipPolicy`) and leaves a trace. */
  invoke(name: string, input: unknown, invocation: ToolInvocation): Promise<ToolInvokeOutcome>;
}

export interface PolicyEngine {
  getConfig(): PolicyConfig;
  setActionLevel(action: string, level: AutonomyLevel): PolicyConfig;
  /** `level: null` removes the override. */
  setOverride(scope: Scope, action: string, level: AutonomyLevel | null): PolicyConfig;
  registerPredicate(name: string, fn: PolicyPredicate): void;
  evaluate(action: string, input: unknown, scope: Scope, caseId: string): Promise<PolicyEvaluation>;
  /** Goes back to config/policies.yaml. */
  reset(): PolicyConfig;
}

// ─────────────────────────────────────────────────────────────
// Rules and domain events
// ─────────────────────────────────────────────────────────────

export interface DomainEvent<P = any> {
  name: string;
  payload: P;
  at: string;
}

export interface Rule<P = any> {
  id: string;
  project: string;
  /** In English: what it checks and what it does. */
  description: string;
  /** Name of the domain event it subscribes to. */
  on: string;
  handle: (event: DomainEvent<P>, platform: PlatformApi) => Promise<void>;
}

export interface RuleEngine {
  register(rule: Rule): void;
  list(): Rule[];
  /** Publishes the domain event and runs the subscribed rules in order. */
  emit<P>(name: string, payload: P): Promise<void>;
}

// ─────────────────────────────────────────────────────────────
// Agents, models and runtime
// ─────────────────────────────────────────────────────────────

export type ModelTier = 'reasoning' | 'fast';
export type Effort = 'low' | 'medium' | 'high' | 'xhigh' | 'max';
export type LlmProviderId = 'mock' | 'anthropic' | 'bedrock';

export interface AgentManifest {
  id: string;
  name: string;
  description: string;
  version: number;
  project: string;
  tier: ModelTier;
  effort?: Effort;
  maxTurns: number;
  budget: { tokensPerCase: number; usdPerCase: number };
  tools: string[];
  owner?: string;
  /** Contents of prompt.md. */
  prompt: string;
  /** Path relative to the project: agents/<id>/agent.yaml */
  manifestPath: string;
  /** Raw YAML text, to show it in the console. */
  manifestYaml: string;
}

export interface ManifestRegistry {
  list(): AgentManifest[];
  get(id: string): AgentManifest | undefined;
  reload(): void;
}

export interface LlmRequest {
  agentId: string;
  caseId: string;
  tier: ModelTier;
  effort?: Effort;
  system: string;
  messages: Anthropic.MessageParam[];
  tools: Anthropic.Tool[];
  maxTokens: number;
  /** Index of the assistant turn, starting at 0. */
  turn: number;
  /** Text of the task the run started with (used by the mock scripts). */
  task: string;
}

export interface LlmResponse {
  /** Sent back as is as the `assistant` turn (including thinking blocks). */
  content: Anthropic.ContentBlockParam[];
  /** 'end_turn' | 'tool_use' | 'max_tokens' | 'refusal' | 'pause_turn' | ... */
  stopReason: string;
  model: string;
  usage: { inputTokens: number; outputTokens: number };
  costUsd: number;
  latencyMs: number;
}

export interface MockToolResult {
  name: string;
  input: any;
  ok: boolean;
  content: string;
  data?: unknown;
  executed: boolean;
  decision: PolicyDecision;
}

export interface MockContext {
  agentId: string;
  caseRecord: Case;
  turn: number;
  task: string;
  /** Tool results from the previous turn (empty on turn 0). */
  lastResults: MockToolResult[];
  /** All results of this run, in order. */
  allResults: MockToolResult[];
  platform: PlatformApi;
}

/** Without `toolCalls` (or empty) → end of turn with `text` as the final summary. */
export interface MockTurn {
  text?: string;
  toolCalls?: { name: string; input: Record<string, unknown> }[];
}

export type MockScript = (ctx: MockContext) => MockTurn | Promise<MockTurn>;

export interface LlmClient {
  provider: LlmProviderId;
  /** "Claude API · claude-opus-5" or "Simulated · no real AI". */
  label: string;
  modelFor(tier: ModelTier): string;
  complete(request: LlmRequest): Promise<LlmResponse>;
  registerMock(agentId: string, script: MockScript): void;
}

export interface RunAgentInput {
  agentId: string;
  caseId: string;
  /** Initial message in English describing what needs to be done. */
  task: string;
}

export type RunStatus =
  | 'completed'
  | 'waiting_approval'
  | 'escalated'
  | 'budget_exceeded'
  | 'refused'
  | 'failed';

export interface RunAgentResult {
  status: RunStatus;
  finalText?: string;
  turns: number;
  costUsd: number;
}

export interface ActiveRun {
  agentId: string;
  caseId: string;
  startedAt: string;
}

export interface AgentRuntime {
  run(input: RunAgentInput): Promise<RunAgentResult>;
  /** Enqueues respecting the concurrency cap (3 by default). */
  enqueue(input: RunAgentInput): void;
  /** Resolves when nothing is running or queued. */
  idle(): Promise<void>;
  activeRuns(): ActiveRun[];
}

// ─────────────────────────────────────────────────────────────
// Projects and scenarios
// ─────────────────────────────────────────────────────────────

export interface Scenario {
  id: string;
  project: string;
  /** Button text in the demo panel. */
  title: string;
  description: string;
  order: number;
  run(platform: PlatformApi): Promise<{ message: string; caseIds?: string[] }>;
}

export interface ProjectModule {
  id: string;
  name: string;
  description: string;
  tools: ToolDefinition[];
  rules: Rule[];
  predicates?: Record<string, PolicyPredicate>;
  /** agentId → simulated mode script. */
  mocks?: Record<string, MockScript>;
  scenarios: Scenario[];
  init?(platform: PlatformApi): Promise<void>;
  reset?(platform: PlatformApi): Promise<void>;
  /** State rendered by the project view in the console. */
  snapshot?(platform: PlatformApi): unknown;
  stop?(): void;
}

export interface ProjectRegistry {
  /** Registers tools, rules, predicates and mocks, and calls `init`. */
  register(project: ProjectModule): Promise<void>;
  list(): ProjectModule[];
  get(id: string): ProjectModule | undefined;
  scenarios(): Scenario[];
  runScenario(id: string): Promise<{ message: string; caseIds?: string[] }>;
  /** Tells the console that the project snapshot has changed. */
  changed(projectId: string): void;
}

// ─────────────────────────────────────────────────────────────
// Persistence, events and metrics
// ─────────────────────────────────────────────────────────────

export interface Store {
  get<T>(collection: string, id: string): T | undefined;
  list<T>(collection: string): T[];
  put<T extends { id: string }>(collection: string, item: T): T;
  remove(collection: string, id: string): void;
  getValue<T>(key: string): T | undefined;
  setValue<T>(key: string, value: T): void;
  clear(): void;
  flush(): Promise<void>;
}

export type PlatformEvent =
  | { type: 'hello'; at: string }
  | { type: 'case.upsert'; case: Case }
  | { type: 'timeline'; caseId: string; entry: TimelineEntry }
  | { type: 'approval.upsert'; approval: Approval }
  | { type: 'policy.changed'; config: PolicyConfig }
  | { type: 'notification'; notification: Notification }
  | { type: 'project.changed'; projectId: string }
  | { type: 'domain'; event: DomainEvent }
  | { type: 'run.started'; run: ActiveRun }
  | { type: 'run.finished'; run: ActiveRun; status: RunStatus }
  | { type: 'reset' };

export interface EventBus {
  emit(event: PlatformEvent): void;
  on(listener: (event: PlatformEvent) => void): () => void;
}

export interface Metrics {
  casesTotal: number;
  casesOpen: number;
  casesResolved: number;
  resolvedByRule: number;
  resolvedByAgent: number;
  resolvedByHuman: number;
  /** (rule + agent) / resolved. 0 if nothing is resolved. */
  autoResolutionRate: number;
  pendingApprovals: number;
  costUsd: number;
  tokens: { input: number; output: number };
  llmCalls: number;
  toolCalls: number;
  blockedByPolicy: number;
  feedback: { approved: number; rejected: number };
  byProject: Record<string, { cases: number; resolved: number; costUsd: number }>;
}

// ─────────────────────────────────────────────────────────────
// Platform
// ─────────────────────────────────────────────────────────────

export interface PlatformApi {
  readonly rootDir: string;
  readonly dataDir: string;
  readonly startedAt: string;
  /** Fast mode (tests/smoke): timers and latencies close to zero. */
  readonly fast: boolean;
  events: EventBus;
  store: Store;
  directory: DirectoryService;
  cases: CaseService;
  tools: ToolRegistry;
  policy: PolicyEngine;
  rules: RuleEngine;
  runtime: AgentRuntime;
  approvals: ApprovalService;
  notifications: NotificationService;
  manifests: ManifestRegistry;
  llm: LlmClient;
  projects: ProjectRegistry;
  metrics(): Metrics;
  /** Clears state, goes back to the YAML policies and resets the projects. */
  reset(): Promise<void>;
  /** Stops timers and saves the state. */
  shutdown(): Promise<void>;
}

export interface CreatePlatformOptions {
  rootDir: string;
  /** Defaults to `<rootDir>/data`. */
  dataDir?: string;
  /** Defaults to LLM_PROVIDER, or `anthropic` if ANTHROPIC_API_KEY is set, or `mock`. */
  provider?: LlmProviderId;
  /** Defaults to MOCK_LATENCY_MS or 700. */
  mockLatencyMs?: number;
  fast?: boolean;
  /** Neither read nor write the disk (smoke). */
  inMemory?: boolean;
}
