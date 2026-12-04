/**
 * Tool registry. Every invocation goes through the Policy Gate (except `skipPolicy`,
 * used only by human approvals) and leaves a trace on the case.
 */
import type Anthropic from '@anthropic-ai/sdk';
import type {
  Actor,
  PlatformApi,
  PolicyDecision,
  Scope,
  TimelineEntry,
  ToolContext,
  ToolDefinition,
  ToolInvokeOutcome,
  ToolRegistry,
  ToolResult,
} from './contracts.ts';
import { errorMessage, truncate } from './util.ts';

const NAME_PATTERN = /^[a-z0-9_]+$/;
const EXCERPT_CHARS = 500;

const DECISION_TITLE: Record<PolicyDecision, string> = {
  auto: 'Allowed',
  notify: 'Allowed with notice',
  approve: 'Sent for approval',
  shadow: 'Shadow mode',
  deny: 'Blocked by policy',
  escalate: 'Escalated by policy',
};

export function createToolRegistry(platform: PlatformApi): ToolRegistry {
  const tools = new Map<string, ToolDefinition>();

  function trace(caseId: string, entry: Omit<TimelineEntry, 'id' | 'at'>): void {
    if (platform.cases.get(caseId)) platform.cases.addTimeline(caseId, entry);
  }

  function describe(tool: ToolDefinition, input: unknown): string {
    if (tool.describe) {
      try {
        const text = tool.describe(input, platform);
        if (text) return text;
      } catch (err) {
        console.warn(`[tools] describe() of ${tool.name} failed: ${errorMessage(err)}`);
      }
    }
    return tool.name;
  }

  function resolveScope(tool: ToolDefinition, input: unknown, caseId: string): Scope {
    let scope: Scope | undefined;
    if (tool.scope) {
      try {
        scope = tool.scope(input, { platform, caseId });
      } catch (err) {
        console.warn(`[tools] scope() of ${tool.name} failed; using the case scope. ${errorMessage(err)}`);
      }
    }
    const out: Scope = { ...(scope ?? platform.cases.get(caseId)?.scope ?? {}) };
    if (out.siteId && !out.clientId) {
      const site = platform.directory.site(out.siteId);
      if (site) out.clientId = site.clientId;
    }
    return out;
  }

  /** Runs the handler and never throws. `threw` means it did not complete. */
  async function execute(
    tool: ToolDefinition,
    input: unknown,
    ctx: ToolContext,
    label: string,
  ): Promise<{ result: ToolResult; threw: boolean }> {
    try {
      const raw = await tool.handler(input, ctx);
      if (!raw || typeof raw !== 'object') throw new Error('the tool did not return a result');
      return { result: { ...raw, ok: Boolean(raw.ok), content: String(raw.content ?? '') }, threw: false };
    } catch (err) {
      const message = errorMessage(err);
      trace(ctx.caseId, {
        kind: 'error',
        title: `Error while executing: ${label}`,
        detail: message,
        actor: ctx.actor,
        agentId: ctx.agentId,
        tool: tool.name,
      });
      return { result: { ok: false, content: `Error: ${message}` }, threw: true };
    }
  }

  function toolEntry(
    tool: ToolDefinition,
    input: unknown,
    result: ToolResult,
    label: string,
    actor: Actor,
    agentId: string | undefined,
    decision: PolicyDecision,
    afterApproval = false,
  ): Omit<TimelineEntry, 'id' | 'at'> {
    const prefix = !result.ok ? 'Failed' : afterApproval ? 'Executed after approval' : 'Executed';
    return {
      kind: 'tool',
      title: `${prefix}: ${label}`,
      detail: truncate(result.content, EXCERPT_CHARS),
      actor,
      agentId,
      tool: tool.name,
      decision,
      executed: true,
      data: { ok: result.ok, input },
    };
  }

  const registry: ToolRegistry = {
    register(tool) {
      if (!NAME_PATTERN.test(tool.name)) {
        throw new Error(`Invalid tool name: "${tool.name}" (only a-z, 0-9 and _)`);
      }
      tools.set(tool.name, tool);
    },

    get: (name) => tools.get(name),

    list: () => [...tools.values()],

    toApiTools(names) {
      const out: Anthropic.Tool[] = [];
      for (const name of names) {
        const tool = tools.get(name);
        if (!tool) {
          console.warn(`[tools] ${name} is not registered; it is not offered to the model.`);
          continue;
        }
        out.push({ name: tool.name, description: tool.description, input_schema: tool.inputSchema });
      }
      return out;
    },

    async invoke(name, rawInput, invocation): Promise<ToolInvokeOutcome> {
      const { caseId, actor, agentId, reason } = invocation;
      const input = rawInput ?? {};
      const tool = tools.get(name);

      if (!tool) {
        const content = `Unknown tool: ${name}`;
        trace(caseId, { kind: 'error', title: content, actor, agentId, tool: name });
        return { executed: false, decision: 'deny', result: { ok: false, content } };
      }

      const scope = resolveScope(tool, input, caseId);
      const label = describe(tool, input);
      const ctx: ToolContext = { platform, caseId, actor, agentId, scope };

      // Action already approved by a person: executed without evaluating again.
      if (invocation.skipPolicy) {
        const { result, threw } = await execute(tool, input, ctx, label);
        if (!threw) trace(caseId, toolEntry(tool, input, result, label, 'human', undefined, 'auto', true));
        return { executed: !threw, decision: 'auto', result };
      }

      const evaluation = await platform.policy.evaluate(name, input, scope, caseId);
      const { decision } = evaluation;
      const scopeText = platform.directory.describeScope(scope);

      const policyEntry = (executed: boolean, extra: Record<string, unknown> = {}) =>
        trace(caseId, {
          kind: 'policy',
          title: `${DECISION_TITLE[decision]}: ${label}`,
          detail: evaluation.reason,
          actor,
          agentId,
          tool: name,
          decision,
          executed,
          data: {
            ceiling: evaluation.ceiling,
            ceilingSource: evaluation.ceilingSource,
            matchedCondition: evaluation.matchedCondition,
            scope: scopeText,
            risk: tool.risk,
            input,
            ...extra,
          },
        });

      switch (decision) {
        case 'auto':
        case 'notify': {
          if (!(tool.risk === 'read' && decision === 'auto')) policyEntry(true);
          const { result, threw } = await execute(tool, input, ctx, label);
          if (!threw) trace(caseId, toolEntry(tool, input, result, label, actor, agentId, decision));
          if (decision === 'notify' && !threw) {
            platform.notifications.push({
              level: 'info',
              title: `Executed and notified: ${label}`,
              detail: `${scopeText} · ${truncate(result.content, 200)}`,
              caseId,
              project: tool.project,
            });
          }
          return { executed: !threw, decision, evaluation, result };
        }

        case 'approve': {
          const approval = platform.approvals.create({
            caseId,
            project: tool.project,
            actor,
            agentId,
            tool: name,
            input,
            scope,
            summary: scopeText === 'Global' ? label : `${label} · ${scopeText}`,
            reason,
            risk: tool.risk,
          });
          policyEntry(false, { approvalId: approval.id });
          const record = platform.cases.get(caseId);
          if (record && record.status !== 'escalated' && record.status !== 'waiting_approval') {
            platform.cases.update(caseId, { status: 'waiting_approval' });
          }
          return {
            executed: false,
            decision,
            evaluation,
            approvalId: approval.id,
            result: { ok: true, content: `Action sent for human approval (${approval.id}). It has not been executed yet.` },
          };
        }

        case 'shadow':
          policyEntry(false);
          return {
            executed: false,
            decision,
            evaluation,
            result: { ok: true, content: `[shadow mode] Action recorded but NOT executed: ${label}` },
          };

        case 'deny':
          policyEntry(false);
          return {
            executed: false,
            decision,
            evaluation,
            result: { ok: false, content: `Blocked by policy: ${evaluation.reason}` },
          };

        case 'escalate':
          policyEntry(false);
          if (platform.cases.get(caseId)) platform.cases.escalate(caseId, evaluation.reason);
          return {
            executed: false,
            decision,
            evaluation,
            result: { ok: false, content: `Escalated to a person: ${evaluation.reason}` },
          };
      }
    },
  };

  return registry;
}
