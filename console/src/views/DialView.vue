<script setup lang="ts">
/**
 * The dial (docs/DESIGN.md § 6).
 *
 * One card per project with a table of actions: readable name and id, risk, level
 * (segmented control), conditions and exceptions. Below, the exceptions per customer with their
 * creation and removal. Changes apply on the fly: an action's level changes instantly and
 * rolls back with a message if the server rejects it; what you see is what the server
 * confirms (and what arrives through `live.policy` via `catalog`).
 *
 * The table folds according to the card's width: from 1180px, five columns; below
 * that, risk moves next to the name and exceptions under the conditions; below
 * 840px, each action is a block.
 */
import { computed, nextTick, onMounted, reactive, ref } from 'vue';
import type { ActionPolicy, AutonomyLevel, PolicyOverride, RiskClass, Scope } from '../../../platform/contracts.ts';
import { api } from '../api.ts';
import {
  catalog,
  clientName,
  clients,
  describeScope,
  loadPolicies,
  projectName,
  projectOrder,
  setPolicyConfig,
} from '../components/catalog.ts';
import { LEVEL_HINT, LEVEL_LABEL, LEVELS, conditionEffect, errorMessage } from '../components/format.ts';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  PageHeader,
  SegmentedControl,
  StatusDot,
  decisionBadge,
  riskPresentation,
  type SegmentedOption,
} from '../ui/index.ts';
import LoadState from './project/LoadState.vue';

onMounted(() => void loadPolicies());

// ── Readable names ──────────────────────────────────────
// The API only gives the technical name; the table shows a short readable name.
const ACTION_NAME: Record<string, string> = {
  devices_get_fleet_status: 'Check the status of the devices',
  devices_get_device: 'View a device record',
  devices_get_device_history: 'View a device history',
  devices_restart_device: 'Restart a device',
  devices_notify_store: 'Notify the shop',
  devices_open_field_ticket: 'Request a technician visit',
  devices_report_suspected_bug: 'Report a possible bug',
  bugs_list_files: 'List the repository files',
  bugs_read_file: 'Read a file',
  bugs_search_code: 'Search the code',
  bugs_run_tests: 'Run the tests',
  bugs_propose_fix: 'Propose a fix',
  bugs_open_pr: 'Open a pull request',
  invoices_get_invoice: 'Read an invoice',
  invoices_get_contract: 'Read a contract',
  invoices_record_finding: 'Record a finding',
  invoices_propose_correction: 'Propose a correction',
  support_get_ticket: 'Read a ticket',
  support_lookup_customer: 'Look up the shop record',
  support_classify_ticket: 'Classify a ticket',
  support_draft_reply: 'Write a draft',
  support_send_reply: 'Send the reply',
  support_escalate_ticket: 'Escalate to a person',
  support_flag_suspicious: 'Flag as suspicious',
  support_issue_credit: 'Issue a credit',
  platform_get_request: 'Read the agent request',
  platform_write_file: 'Write an agent file',
  platform_validate: 'Validate the agent',
  platform_open_pr: "Open the agent's pull request",
};

function readableName(name: string, description: string): string {
  const known = ACTION_NAME[name];
  if (known) return known;
  const phrase = description.split(/[.(:;]/)[0]?.trim();
  if (phrase && phrase.length <= 60) return phrase;
  const withoutProject = name.includes('_') ? name.slice(name.indexOf('_') + 1) : name;
  const text = withoutProject.replace(/_/g, ' ');
  return text.charAt(0).toUpperCase() + text.slice(1);
}

const lowerFirst = (text: string) => text.charAt(0).toLowerCase() + text.slice(1);

/** “Pan de Pueblo · Asks first”. If it does not fit, it breaks before “· level”, never inside it. */
const exceptionLabel = (o: PolicyOverride) =>
  `${describeScope(o.scope)} ·\u00a0${LEVEL_LABEL[o.level].replace(/ /g, '\u00a0')}`;

/** Pieces of a technical name cut after each underscore, so the line can break there. */
const idParts = (name: string) => name.split(/(?<=_)/);

const levelOptions: SegmentedOption<AutonomyLevel>[] = LEVELS.map((level) => ({
  value: level,
  label: LEVEL_LABEL[level],
  title: LEVEL_HINT[level],
}));

// ── Announcements for screen readers ────────────────────
const announcement = ref('');
function announce(text: string) {
  announcement.value = '';
  void nextTick(() => (announcement.value = text));
}

// ── Rows ────────────────────────────────────────────────
interface ActionRow {
  name: string;
  label: string;
  project: string;
  description: string;
  risk?: RiskClass;
  policy?: ActionPolicy;
  level: AutonomyLevel;
  configured: boolean;
  overrides: PolicyOverride[];
}

const config = computed(() => catalog.policies?.config);

const rows = computed<ActionRow[]>(() => {
  const info = catalog.policies;
  if (!info) return [];
  const registry = new Map(info.actions.map((a) => [a.name, a]));
  const names = [
    ...info.actions.map((a) => a.name),
    ...info.config.actions.map((p) => p.action).filter((name) => !registry.has(name)),
  ];
  return names.map((name) => {
    const tool = registry.get(name);
    const policy = info.config.actions.find((p) => p.action === name);
    const risk = tool?.risk;
    const description = tool?.description ?? '';
    return {
      name,
      label: readableName(name, description),
      project: tool?.project ?? name.split('_')[0],
      description,
      risk,
      policy,
      level: policy?.level ?? (risk === 'read' ? 'auto' : 'approve'),
      configured: !!policy,
      overrides: info.config.overrides.filter((o) => o.action === name),
    };
  });
});

function groupByProject(list: ActionRow[]) {
  const order = projectOrder();
  const rank = (p: string) => (order.indexOf(p) < 0 ? 99 : order.indexOf(p));
  const byProject = new Map<string, ActionRow[]>();
  for (const row of list) {
    const items = byProject.get(row.project) ?? [];
    items.push(row);
    byProject.set(row.project, items);
  }
  return [...byProject.entries()]
    .sort(([a], [b]) => rank(a) - rank(b))
    .map(([project, items]) => ({ project, name: projectName(project), items }));
}

// ── Filter and groups ───────────────────────────────────
const showReads = ref(false);
const readCount = computed(() => rows.value.filter((r) => r.risk === 'read').length);
const groups = computed(() => groupByProject(rows.value.filter((r) => showReads.value || r.risk !== 'read')));
const actionOptions = computed(() => groupByProject(rows.value));
const labelOf = (action: string) => rows.value.find((r) => r.name === action)?.label ?? action;

// ── “Applied” confirmation ──────────────────────────────
const saving = reactive<Record<string, boolean>>({});
const saved = reactive<Record<string, boolean>>({});
const rowErrors = reactive<Record<string, string>>({});
const requestSeq: Record<string, number> = {};
const savedTimers: Record<string, ReturnType<typeof setTimeout>> = {};

function flashSaved(key: string) {
  clearTimeout(savedTimers[key]);
  saved[key] = true;
  savedTimers[key] = setTimeout(() => delete saved[key], 2200);
}

// ── Change an action's level ────────────────────────────
async function setLevel(action: string, level: AutonomyLevel) {
  const cfg = config.value;
  if (!cfg) return;
  const existing = cfg.actions.find((p) => p.action === action);
  const previous = existing?.level;
  // Optimistic change: the control changes instantly and rolls back if the server fails.
  if (existing) existing.level = level;
  else cfg.actions.push({ action, level });

  const seq = (requestSeq[action] ?? 0) + 1;
  requestSeq[action] = seq;
  saving[action] = true;
  delete rowErrors[action];
  delete saved[action];
  try {
    const next = await api.setActionLevel(action, level);
    if (requestSeq[action] !== seq) return;
    setPolicyConfig(next);
    flashSaved(action);
    announce(`${labelOf(action)}: ${LEVEL_LABEL[level]}. Applied.`);
  } catch (err) {
    if (requestSeq[action] !== seq) return;
    const current = catalog.policies?.config;
    const entry = current?.actions.find((p) => p.action === action);
    if (entry && previous) entry.level = previous;
    else if (current && !previous) current.actions = current.actions.filter((p) => p.action !== action);
    rowErrors[action] = errorMessage(err);
    announce(`The change to ${labelOf(action)} was not applied: ${rowErrors[action]}`);
  } finally {
    if (requestSeq[action] === seq) saving[action] = false;
  }
}

// ── Exceptions per customer or shop ─────────────────────
const overrideKey = (scope: Scope, action: string) => `${scope.clientId ?? ''}|${scope.siteId ?? ''}|${action}`;

const overrideRows = computed(() =>
  (config.value?.overrides ?? [])
    .map((o) => ({
      ...o,
      key: overrideKey(o.scope, o.action),
      kind: o.scope.siteId ? 'Shop' : 'Customer',
      defaultLevel: rows.value.find((r) => r.name === o.action)?.level,
    }))
    .sort((a, b) => describeScope(a.scope).localeCompare(describeScope(b.scope)) || a.action.localeCompare(b.action)),
);

const overrideBusy = reactive<Record<string, boolean>>({});
const removing = reactive<Record<string, boolean>>({});
const overrideError = ref('');
/** Where to show the last failure: in that exception's row or in the creation form. */
const overrideErrorAt = ref('');

async function saveOverride(scope: Scope, action: string, level: AutonomyLevel | null) {
  const key = overrideKey(scope, action);
  overrideBusy[key] = true;
  overrideError.value = '';
  overrideErrorAt.value = '';
  try {
    setPolicyConfig(await api.setOverride(scope, action, level));
    flashSaved(key);
    announce(
      level
        ? `Exception for ${describeScope(scope)}: ${LEVEL_LABEL[level]}. Applied.`
        : `Exception for ${describeScope(scope)} removed.`,
    );
    return true;
  } catch (err) {
    overrideError.value = errorMessage(err);
    overrideErrorAt.value = key;
    announce(`The exception could not be saved: ${overrideError.value}`);
    return false;
  } finally {
    overrideBusy[key] = false;
  }
}

/** Level of an exception: while saving, it ignores new changes without taking away its focus. */
function turnOverride(o: { scope: Scope; action: string; key: string }, level: AutonomyLevel) {
  if (overrideBusy[o.key]) return;
  void saveOverride(o.scope, o.action, level);
}

async function removeOverride(o: { scope: Scope; action: string; key: string }) {
  if (overrideBusy[o.key]) return;
  removing[o.key] = true;
  try {
    await saveOverride(o.scope, o.action, null);
  } finally {
    delete removing[o.key];
  }
}

const draft = reactive({ clientId: '', siteId: '', action: '', level: 'approve' as AutonomyLevel });
const draftSites = computed(() => clients().find((c) => c.id === draft.clientId)?.sites ?? []);
const draftDefault = computed(() => rows.value.find((r) => r.name === draft.action)?.level);
const draftScopeName = computed(() => {
  if (!draft.clientId) return 'this scope';
  return draft.siteId ? describeScope({ siteId: draft.siteId }) : clientName(draft.clientId);
});
const adding = ref(false);

async function addOverride() {
  if (!draft.clientId || !draft.action || adding.value) return;
  // A shop exception is identified by the shop; a customer one, by the customer.
  const scope: Scope = draft.siteId ? { siteId: draft.siteId } : { clientId: draft.clientId };
  adding.value = true;
  const ok = await saveOverride(scope, draft.action, draft.level);
  adding.value = false;
  if (!ok) overrideErrorAt.value = 'add';
  if (ok) {
    draft.action = '';
    draft.siteId = '';
  }
}

// ── Back to policies.yaml ───────────────────────────────
const resetting = ref(false);
const resetDone = ref(false);
const resetError = ref('');
let resetTimer: ReturnType<typeof setTimeout> | undefined;

async function resetConfig() {
  resetting.value = true;
  resetError.value = '';
  resetDone.value = false;
  try {
    setPolicyConfig(await api.resetPolicies());
    resetDone.value = true;
    announce('Configuration restored.');
    clearTimeout(resetTimer);
    resetTimer = setTimeout(() => (resetDone.value = false), 2500);
  } catch (err) {
    resetError.value = errorMessage(err);
    announce(`The configuration could not be restored: ${resetError.value}`);
  } finally {
    resetting.value = false;
  }
}
</script>

<template>
  <div class="dial">
    <PageHeader title="The dial" description="The level is a ceiling: conditions can only lower it or block.">
      <template #actions>
        <StatusDot v-if="resetDone" class="header-note" status="success" muted label="Configuration restored" />
        <StatusDot
          v-else-if="resetError"
          class="header-note"
          status="danger"
          :label="`Could not be restored: ${resetError}`"
        />
        <Button
          :loading="resetting"
          :disabled="!catalog.policies"
          title="Restores config/policies.yaml: levels and exceptions"
          @click="resetConfig"
        >
          Revert to configuration
        </Button>
      </template>
    </PageHeader>

    <p class="sr-only" aria-live="polite">{{ announcement }}</p>

    <div v-if="!catalog.policies" class="policies-load">
      <LoadState
        :loading="!catalog.policiesError"
        :error="catalog.policiesError || null"
        :has-data="false"
        what="the policy"
      />
      <div v-if="catalog.policiesError">
        <Button size="sm" @click="loadPolicies(true)">Retry</Button>
      </div>
    </div>

    <template v-else>
      <div class="stack">
        <div class="toolbar">
          <button
            type="button"
            role="switch"
            class="switch"
            :aria-checked="showReads"
            @click="showReads = !showReads"
          >
            <span class="switch__track" aria-hidden="true"><span class="switch__thumb"></span></span>
            <span class="switch__label">Show read-only actions</span>
            <span class="switch__count">{{ readCount }}</span>
          </button>
        </div>

        <!-- One card per project -->
        <Card v-for="group in groups" :key="group.project" :title="group.name" :padded="false">
          <div class="dial-table">
            <table class="table">
              <thead>
                <tr>
                  <th scope="col" class="col-action">Action</th>
                  <th scope="col" class="col-risk">Risk</th>
                  <th scope="col" class="col-level">Level</th>
                  <th scope="col" class="col-cond">
                    <span class="only-wide">Conditions</span>
                    <span class="only-fold">Conditions and exceptions</span>
                  </th>
                  <th scope="col" class="col-exc">Exceptions</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="row in group.items" :key="row.name">
                  <td class="col-action">
                    <div class="line line--action">
                      <span :id="`action-${row.name}`" class="name" :title="row.description || undefined">
                        {{ row.label }}
                      </span>
                      <span v-if="row.risk" class="fold-risk only-fold">
                        <Badge
                          v-if="riskPresentation(row.risk).badge"
                          variant="outline"
                          :label="riskPresentation(row.risk).label"
                        />
                        <span v-else class="risk-text">{{ riskPresentation(row.risk).label }}</span>
                      </span>
                    </div>
                    <div class="meta">
                      <code class="tech"><template v-for="(part, i) in idParts(row.name)" :key="i">{{ part }}<wbr /></template></code>
                    </div>
                  </td>

                  <td class="col-risk">
                    <div class="line">
                      <template v-if="row.risk">
                        <Badge
                          v-if="riskPresentation(row.risk).badge"
                          variant="outline"
                          :label="riskPresentation(row.risk).label"
                        />
                        <span v-else class="risk-text">{{ riskPresentation(row.risk).label }}</span>
                      </template>
                      <span v-else class="none">—</span>
                    </div>
                  </td>

                  <td class="col-level">
                    <div class="line">
                      <SegmentedControl
                        size="sm"
                        :options="levelOptions"
                        :model-value="row.level"
                        :aria-label="`Level of ${row.label}`"
                        @update:model-value="setLevel(row.name, $event)"
                      />
                    </div>
                    <div class="meta">
                      <StatusDot v-if="saving[row.name]" status="pending" muted label="Saving…" />
                      <StatusDot
                        v-else-if="rowErrors[row.name]"
                        status="danger"
                        :label="`Not applied: ${rowErrors[row.name]}. Back to “${LEVEL_LABEL[row.level]}”.`"
                      />
                      <StatusDot
                        v-else-if="saved[row.name]"
                        status="success"
                        muted
                        label="Applied"
                        title="Applied on the fly: valid from the next action"
                      />
                      <span
                        v-else-if="!row.configured"
                        title="No entry in config/policies.yaml: the default level is used"
                      >
                        By default
                      </span>
                    </div>
                  </td>

                  <td class="col-cond">
                    <ul v-if="row.policy?.conditions?.length" class="conds">
                      <li
                        v-for="cond in row.policy.conditions"
                        :key="cond.label"
                        class="cond"
                        :title="`${conditionEffect(cond.decision)} · Predicates: ${cond.when.join(' and ')}`"
                      >
                        If {{ lowerFirst(cond.label) }}
                        <span class="cond__effect">
                          <span class="cond__arrow" aria-hidden="true">→</span>
                          <Badge
                            class="cond__badge"
                            :variant="decisionBadge(cond.decision).variant"
                            :label="decisionBadge(cond.decision).label"
                          />
                        </span>
                      </li>
                    </ul>
                    <div v-else class="line cond-empty" :class="{ 'only-wide': row.overrides.length }">
                      <span class="none">—</span>
                    </div>
                    <div v-if="row.overrides.length" class="line excs only-fold">
                      <Badge
                        v-for="o in row.overrides"
                        :key="overrideKey(o.scope, o.action)"
                        class="exc-badge"
                        variant="outline"
                        :label="exceptionLabel(o)"
                        :title="`${describeScope(o.scope)}: “${LEVEL_LABEL[o.level]}” instead of “${LEVEL_LABEL[row.level]}”`"
                      />
                    </div>
                  </td>

                  <td class="col-exc">
                    <div class="line excs">
                      <template v-if="row.overrides.length">
                        <Badge
                          v-for="o in row.overrides"
                          :key="overrideKey(o.scope, o.action)"
                          class="exc-badge"
                          variant="outline"
                          :label="exceptionLabel(o)"
                          :title="`${describeScope(o.scope)}: “${LEVEL_LABEL[o.level]}” instead of “${LEVEL_LABEL[row.level]}”`"
                        />
                      </template>
                      <span v-else class="none">—</span>
                    </div>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </Card>
      </div>

      <!-- Exceptions per customer -->
      <Card
        title="Exceptions per customer"
        description="They replace the default level for a customer or a shop."
        :padded="false"
      >
        <div v-if="overrideRows.length" class="dial-table">
          <table class="table">
            <thead>
              <tr>
                <th scope="col" class="col-scope">Scope</th>
                <th scope="col" class="col-x-action">Action</th>
                <th scope="col" class="col-level">Level</th>
                <th scope="col" class="col-remove"><span class="sr-only">Remove</span></th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="o in overrideRows" :key="o.key">
                <td class="col-scope">
                  <div class="line">
                    <span class="name">{{ describeScope(o.scope) }}</span>
                  </div>
                  <div class="meta">{{ o.kind }}</div>
                </td>

                <td class="col-x-action">
                  <div class="line">
                    <span class="action-label">{{ labelOf(o.action) }}</span>
                  </div>
                  <div class="meta">
                    <code class="tech"><template v-for="(part, i) in idParts(o.action)" :key="i">{{ part }}<wbr /></template></code>
                  </div>
                </td>

                <td class="col-level">
                  <div class="line">
                    <SegmentedControl
                      size="sm"
                      :options="levelOptions"
                      :model-value="o.level"
                      :aria-label="`Level of ${labelOf(o.action)} for ${describeScope(o.scope)}`"
                      @update:model-value="turnOverride(o, $event)"
                    />
                  </div>
                  <div class="meta">
                    <StatusDot v-if="overrideBusy[o.key]" status="pending" muted label="Saving…" />
                    <StatusDot
                      v-else-if="overrideError && overrideErrorAt === o.key"
                      status="danger"
                      :label="`Could not be saved: ${overrideError}. Still on “${LEVEL_LABEL[o.level]}”.`"
                    />
                    <StatusDot v-else-if="saved[o.key]" status="success" muted label="Applied" />
                    <span v-else-if="o.defaultLevel">By default: {{ LEVEL_LABEL[o.defaultLevel] }}</span>
                  </div>
                </td>

                <td class="col-remove">
                  <div class="line line--end">
                    <Button
                      size="sm"
                      :loading="removing[o.key]"
                      :aria-label="`Remove the exception for ${labelOf(o.action)} for ${describeScope(o.scope)}`"
                      @click="removeOverride(o)"
                    >
                      Remove
                    </Button>
                  </div>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <div v-else class="no-exceptions">
          <EmptyState compact title="No exceptions: every customer uses the default level." />
        </div>

        <template #footer>
          <div class="add-wrap">
          <form class="add" aria-label="Add exception" @submit.prevent="addOverride">
            <label class="field">
              <span class="field__label">Customer</span>
              <select v-model="draft.clientId" required @change="draft.siteId = ''">
                <option value="" disabled>Choose a customer</option>
                <option v-for="c in clients()" :key="c.id" :value="c.id">{{ c.name }}</option>
              </select>
            </label>
            <label class="field">
              <span class="field__label">Shop</span>
              <select v-model="draft.siteId" :disabled="!draft.clientId">
                <option value="">All their shops</option>
                <option v-for="s in draftSites" :key="s.id" :value="s.id">{{ s.name }} ({{ s.city }})</option>
              </select>
            </label>
            <label class="field field--wide">
              <span class="field__label">Action</span>
              <select v-model="draft.action" required>
                <option value="" disabled>Choose an action</option>
                <optgroup v-for="g in actionOptions" :key="g.project" :label="g.name">
                  <option v-for="r in g.items" :key="r.name" :value="r.name">{{ r.label }}</option>
                </optgroup>
              </select>
            </label>
            <label class="field">
              <span class="field__label">Level</span>
              <select v-model="draft.level">
                <option v-for="level in LEVELS" :key="level" :value="level">{{ LEVEL_LABEL[level] }}</option>
              </select>
            </label>
            <div class="add__submit">
              <Button type="submit" variant="primary" :loading="adding" :disabled="!draft.clientId || !draft.action">
                Add exception
              </Button>
            </div>

            <p v-if="overrideError && overrideErrorAt === 'add'" class="add__note">
              <StatusDot status="danger" :label="`The exception could not be saved: ${overrideError}`" />
            </p>
            <p v-else-if="draftDefault" class="add__note">
              Replaces “{{ LEVEL_LABEL[draftDefault] }}” for {{ draftScopeName }}.
            </p>
          </form>
          </div>
        </template>
      </Card>
    </template>
  </div>
</template>

<style scoped>
.dial {
  display: flex;
  flex-direction: column;
  gap: 24px;
  min-width: 0;
}
.stack {
  display: flex;
  flex-direction: column;
  gap: 16px;
  min-width: 0;
}

.header-note {
  font-size: var(--text-sm);
}

.policies-load {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 12px;
}
.policies-load > :first-child {
  align-self: stretch;
}

/* ── Read-only switch ───────────────────────── */
.toolbar {
  display: flex;
  align-items: center;
  min-height: 32px;
}
.switch {
  appearance: none;
  display: inline-flex;
  align-items: center;
  gap: 8px;
  margin: 0;
  padding: 4px 0;
  border: 0;
  border-radius: var(--radius);
  background: transparent;
  color: var(--fg);
  font-size: var(--text-sm);
  line-height: 20px;
  cursor: pointer;
}
.switch__track {
  position: relative;
  flex: none;
  width: 28px;
  height: 16px;
  border: 1px solid var(--fg-subtle);
  border-radius: 8px;
  background: var(--bg-muted);
  transition:
    background-color 150ms var(--ease),
    border-color 150ms var(--ease);
}
.switch__thumb {
  position: absolute;
  top: 2px;
  left: 2px;
  width: 10px;
  height: 10px;
  border-radius: 50%;
  background: var(--fg-subtle);
  transition:
    transform 150ms var(--ease),
    background-color 150ms var(--ease);
}
.switch[aria-checked='true'] .switch__track {
  border-color: var(--primary);
  background: var(--primary);
}
.switch[aria-checked='true'] .switch__thumb {
  transform: translateX(12px);
  background: var(--primary-fg);
}
.switch:hover .switch__track {
  border-color: var(--fg);
}
.switch[aria-checked='true']:hover .switch__track {
  border-color: var(--primary);
}
.switch__count {
  color: var(--fg-subtle);
  font-size: var(--text-xs);
  font-variant-numeric: tabular-nums;
}

/* ── Tables ────────────────────────────────────────────── */
.dial-table {
  container: dial-table / inline-size;
  min-width: 0;
}
.dial-table table.table {
  table-layout: fixed;
}
.dial-table table.table td {
  vertical-align: top;
}

/* First line of each cell at 28px (the control's height) and a 20px metadata line below. */
.line {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px;
  min-width: 0;
  min-height: 28px;
  line-height: 20px;
}
.line--end {
  justify-content: flex-end;
}
/* Action name: it wraps on its own; the folded risk stays on the right. */
.line--action {
  flex-wrap: nowrap;
  align-items: flex-start;
  gap: 8px;
  padding-top: 4px;
}
.line--action .name {
  flex: 1 1 auto;
  min-width: 0;
}
.fold-risk {
  flex: none;
  font-size: var(--text-xs);
}
.meta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  column-gap: 8px;
  min-width: 0;
  min-height: 20px;
  font-size: var(--text-xs);
  line-height: 20px;
  color: var(--fg-subtle);
}

.name {
  font-weight: 500;
  color: var(--fg);
  overflow-wrap: anywhere;
}
.action-label {
  color: var(--fg);
  overflow-wrap: anywhere;
}
.tech {
  font-family: var(--font-mono);
  font-size: var(--text-xs);
  color: var(--fg-subtle);
}
.risk-text {
  color: var(--fg-muted);
}
.none {
  color: var(--fg-subtle);
}

.conds {
  list-style: none;
  margin: 0;
  padding: 0;
}
.cond {
  padding: 4px 0;
  line-height: 20px;
  color: var(--fg-muted);
  text-wrap: pretty;
}
/* The arrow and the decision stay together: if they do not fit, both drop to the next line. */
.cond__effect {
  white-space: nowrap;
}
.cond__arrow {
  color: var(--fg-subtle);
}
/* The badge is as tall as the line: aligned to the top it does not thicken it. */
.cond__badge {
  vertical-align: top;
}
.excs {
  gap: 4px;
}
/* A long scope (customer · shop · level) wraps inside the badge instead of being cut off. */
.excs .exc-badge {
  height: auto;
  min-height: 20px;
  padding-block: 2px;
  line-height: 16px;
  white-space: normal;
  text-overflow: clip;
}

.no-exceptions {
  padding: 16px;
}

/* Columns (fixed-width table: the same positions on every card). */
th.col-action {
  width: 208px;
}
th.col-risk {
  width: 132px;
}
/* 24px of padding + the small four-level segmented control (about 408px). */
th.col-level {
  width: 432px;
}
th.col-exc {
  width: 204px;
}
th.col-scope {
  width: 22%;
}
th.col-remove {
  width: 96px;
}

.only-fold {
  display: none;
}

/* Medium: risk moves under the id and exceptions under the conditions. */
@container dial-table (max-width: 1179px) {
  th.col-action {
    width: 30%;
  }
  th.col-risk,
  td.col-risk,
  th.col-exc,
  td.col-exc,
  .only-wide {
    display: none;
  }
  .only-fold {
    display: revert;
  }
  .line.only-fold {
    display: flex;
  }
  .dial-table table.table th.col-cond,
  .dial-table table.table td.col-cond {
    padding-right: 16px;
  }
}

/* Narrow: each row is a block. */
@container dial-table (max-width: 839px) {
  .dial-table table.table,
  .dial-table table.table tbody {
    display: block;
  }
  .dial-table table.table thead {
    display: none;
  }
  .dial-table table.table tr {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    row-gap: 8px;
    padding: 12px 0;
    border-bottom: 1px solid var(--border);
  }
  .dial-table table.table tbody tr:last-child {
    border-bottom: 0;
  }
  .dial-table table.table td {
    display: block;
    padding: 0 16px;
    border-bottom: 0;
  }
  .dial-table table.table tbody tr:hover td {
    background: transparent;
  }
  .dial-table table.table td.col-risk,
  .dial-table table.table td.col-exc {
    display: none;
  }
  .line--end {
    justify-content: flex-start;
  }
  /* No gaps: in block layout the empty metadata line and the “no conditions” dash are unnecessary. */
  .col-level .meta:empty,
  .cond-empty {
    display: none;
  }
}

/* ── Adding exceptions ───────────────────────────────── */
.add-wrap {
  container: add / inline-size;
  flex: 1 1 100%;
  min-width: 0;
}
.add {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1fr) minmax(0, 1.5fr) minmax(0, 1fr) auto;
  align-items: end;
  gap: 12px;
  min-width: 0;
  padding: 4px 0;
}
.field {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}
.field__label {
  font-size: var(--text-xs);
  font-weight: 500;
  line-height: 16px;
  color: var(--fg-muted);
}
.field select {
  width: 100%;
  min-width: 0;
}
.field select:disabled {
  background: var(--bg-muted);
  border-color: var(--border);
  color: var(--fg-subtle);
  cursor: not-allowed;
}
.add__submit {
  display: flex;
}
.add__note {
  grid-column: 1 / -1;
  margin-top: -4px;
  font-size: var(--text-xs);
  line-height: 20px;
  color: var(--fg-muted);
}

@container add (max-width: 959px) {
  .add {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  .field--wide {
    grid-column: 1 / -1;
  }
}
@container add (max-width: 479px) {
  .add {
    grid-template-columns: minmax(0, 1fr);
  }
  .add__submit {
    display: block;
  }
}
</style>
