<script setup lang="ts">
/**
 * ‘Create agent’ form. The main thing is ‘What should it do?’ in natural language: from that the
 * agent creator (AI) designs tools and permissions. Connections and settings are optional and
 * collapsed. Validates against the contract limits (spec.ts) and shows server errors next to
 * their field. On creation, emits `created` with the response of `POST /api/agent-requests`.
 */
import { computed, nextTick, onMounted, reactive, ref, toRaw, useId } from 'vue';
import { catalog } from '../../components/catalog.ts';
import { errorMessage, formatInt, formatUsd } from '../../components/format.ts';
import { live } from '../../live.ts';
import { Badge, Button, Card, SegmentedControl, StatusDot, type SegmentedOption } from '../../ui/index.ts';
import type { AgentRequestCreated, AgentSpec, AgentSpecTier, AgentTrigger, ConnectionSpec } from '../project/types.ts';
import ConnectionEditor from './ConnectionEditor.vue';
import Fold from './Fold.vue';
import FormField from './FormField.vue';
import { AgentRequestRejected, createAgentRequest } from './requests.ts';
import {
  DOMAIN_EVENTS,
  ID_PATTERN,
  LIMITS,
  clashMessage,
  emptySpec,
  exampleSpec,
  fieldKey,
  fieldValue,
  findClash,
  isKnownField,
  newConnection,
  resolvedId,
  slugify,
  toPayload,
  validateSpec,
} from './spec.ts';

const props = defineProps<{
  /** Identifiers already in use: agents, projects and requests in progress. */
  reservedIds: string[];
}>();

const emit = defineEmits<{ cancel: []; created: [result: AgentRequestCreated] }>();

const uid = `new-agent-${useId()}`;
const id = (suffix: string) => `${uid}-${suffix}`;

const draft = reactive<AgentSpec>(emptySpec());

const TRIGGER_OPTIONS: SegmentedOption<AgentTrigger>[] = [
  { value: 'manual', label: 'Manual', title: 'Started by a person or a scenario.' },
  { value: 'event', label: 'On an event', title: 'Starts on its own when something happens on the platform.' },
];

const TIER_LABEL: Record<AgentSpecTier, string> = { fast: 'Fast', reasoning: 'Reasoning' };
const TIER_OPTIONS: SegmentedOption<AgentSpecTier>[] = [
  { value: 'fast', label: TIER_LABEL.fast, title: 'Cheap and quick: high-volume work.' },
  { value: 'reasoning', label: TIER_LABEL.reasoning, title: 'For more nuanced decisions.' },
];

// ── Errors ─────────────────────────────────────────────

/** Submission has been attempted: from then on, client errors are shown and update while typing. */
const attempted = ref(false);
const submitting = ref(false);
/** Server errors with the value the field had: hidden as soon as the field changes. */
const serverErrors = ref<{ key: string; message: string; value: string }[]>([]);
/** General reason for the last failed submission (network, server or rejection with no fields). */
const submitError = ref('');

const clientErrors = computed(() => validateSpec(draft, props.reservedIds));
const clientByKey = computed(() => {
  const map = new Map<string, string>();
  for (const e of clientErrors.value) if (!map.has(e.field)) map.set(e.field, e.message);
  return map;
});

const derivedId = computed(() => resolvedId(draft));
const idIsExplicit = computed(() => !!draft.id?.trim());
/** Identifier clash: flagged straight away, without waiting for submission. */
const liveClash = computed(() =>
  ID_PATTERN.test(derivedId.value) ? findClash(derivedId.value, props.reservedIds) : undefined,
);

function errorFor(key: string): string | undefined {
  if (attempted.value) {
    const message = clientByKey.value.get(key);
    if (message) return message;
  } else if (key === 'id' && liveClash.value) {
    return clashMessage(liveClash.value);
  }
  return serverErrors.value.find((e) => e.key === key && fieldValue(draft, key) === e.value)?.message;
}

/** When the identifier is derived from the name, its error is read under the name. */
const nameError = computed(() => errorFor('name') ?? (idIsExplicit.value ? undefined : errorFor('id')));

const otherErrors = computed(() => serverErrors.value.filter((e) => !isKnownField(e.key)));

/** Footer status line: marked fields take priority; otherwise, the general reason. */
const summary = computed(() => {
  const clientPending = attempted.value && clientErrors.value.length > 0;
  const serverPending = serverErrors.value.some(
    (e) => isKnownField(e.key) && fieldValue(draft, e.key) === e.value,
  );
  if (clientPending || serverPending) return 'Check the highlighted fields.';
  return submitError.value;
});

// ── Summaries of the collapsible sections ──────────────────────────

const openConnections = ref(false);
const openSettings = ref(false);

const connectionsMeta = computed(() => {
  const n = draft.connections.length;
  if (!n) return 'Optional';
  const ops = draft.connections.reduce((sum, c) => sum + c.operations.length, 0);
  return `${n} ${n === 1 ? 'connection' : 'connections'} · ${ops} ${ops === 1 ? 'operation' : 'operations'}`;
});

const settingsMeta = computed(() => {
  const parts = [
    TIER_LABEL[draft.tier],
    `${formatUsd(Number(draft.budgetUsd) || 0)} per case`,
    `${formatInt(Number(draft.maxTurns) || 0)} turns`,
  ];
  if (draft.owner.trim()) parts.push(draft.owner.trim());
  return parts.join(' · ');
});

const modelFor = (tier: AgentSpecTier) => live.status?.models[tier] ?? '';

/** Who writes the agent: the agent creator's model, or the simulated AI if there is no key. */
const writer = computed(() => {
  const status = live.status;
  if (!status) return null;
  if (status.provider === 'mock') return { model: 'simulated', title: status.providerLabel };
  const tier = catalog.agents.find((a) => a.id === 'creator')?.tier ?? 'reasoning';
  return { model: status.models[tier], title: `${status.providerLabel} · ${status.models[tier]}` };
});

// ── Actions ────────────────────────────────────────────

const purposeInput = ref<HTMLTextAreaElement | null>(null);
const formEl = ref<HTMLFormElement | null>(null);

onMounted(() => purposeInput.value?.focus());

const SETTINGS_KEYS = /^(id|tier|budgetUsd|maxTurns|owner)$/;

/** Opens the collapsed sections with errors and moves focus to the first invalid field. */
async function revealErrors(keys: string[]) {
  if (keys.some((k) => k.startsWith('connections'))) openConnections.value = true;
  if (keys.some((k) => SETTINGS_KEYS.test(k))) openSettings.value = true;
  await nextTick();
  formEl.value?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
}

function resetErrors() {
  attempted.value = false;
  serverErrors.value = [];
  submitError.value = '';
}

function fillExample() {
  Object.assign(draft, exampleSpec(props.reservedIds));
  resetErrors();
  openConnections.value = true;
  void nextTick(() => purposeInput.value?.focus());
}

// Stable keys for the connections (they survive removing one from the middle).
const connectionKeys = new WeakMap<object, number>();
let nextConnectionKey = 0;
function connectionKey(connection: ConnectionSpec): number {
  const raw = toRaw(connection);
  let key = connectionKeys.get(raw);
  if (key === undefined) connectionKeys.set(raw, (key = nextConnectionKey++));
  return key;
}

function addConnection() {
  if (draft.connections.length < LIMITS.connections.max) draft.connections.push(newConnection());
}

function removeConnection(index: number) {
  draft.connections.splice(index, 1);
}

function onTrigger(value: AgentTrigger) {
  if (value === 'manual') draft.event = '';
}

async function submit() {
  if (submitting.value) return;
  attempted.value = true;
  submitError.value = '';
  if (clientErrors.value.length) {
    await revealErrors(clientErrors.value.map((e) => e.field));
    return;
  }
  submitting.value = true;
  serverErrors.value = [];
  try {
    const result = await createAgentRequest(toPayload(draft));
    emit('created', result);
  } catch (err) {
    if (err instanceof AgentRequestRejected) {
      serverErrors.value = err.errors.map((e) => {
        const key = fieldKey(e.field);
        return { key, message: e.message, value: fieldValue(draft, key) };
      });
      // With no field errors, the general reason; with errors for unknown fields, the footer list.
      submitError.value = serverErrors.value.length ? '' : err.message;
      await revealErrors(serverErrors.value.map((e) => e.key));
    } else {
      submitError.value = errorMessage(err);
    }
  } finally {
    submitting.value = false;
  }
}
</script>

<template>
  <form ref="formEl" class="agent-form" novalidate :aria-labelledby="id('title')" @submit.prevent="submit">
    <Card :padded="true">
      <template #header>
        <!-- The button goes in the header, not in `actions`: that way it drops below the text on narrow screens. -->
        <div class="agent-form__head">
          <div class="agent-form__head-text">
            <h2 :id="id('title')" class="agent-form__title">New agent</h2>
            <p class="agent-form__description">
              The AI writes it into <code class="agent-form__code">agents/</code> in this repository and opens a PR. Nothing is activated without approval.
            </p>
          </div>
          <Button size="sm" @click="fillExample">Fill in with an example</Button>
        </div>
      </template>

      <div class="agent-form__body">
        <FormField
          v-slot="{ describedBy, invalid }"
          label="What should it do?"
          size="lg"
          :input-id="id('purpose')"
          help="Describe it as you would explain it to a person. The AI designs the tools and permissions."
          :error="errorFor('purpose')"
          :count="draft.purpose.length"
          :max="LIMITS.purpose.max"
        >
          <textarea
            :id="id('purpose')"
            ref="purposeInput"
            v-model="draft.purpose"
            class="agent-form__purpose"
            rows="7"
            placeholder="Every morning, review the shops' waste and propose adjusting the next day's dough order…"
            :aria-describedby="describedBy"
            :aria-invalid="invalid || undefined"
          ></textarea>
        </FormField>

        <FormField class="agent-form__narrow" label="Name" :input-id="id('name')" :error="nameError">
          <template #default="{ describedBy, invalid }">
            <input
              :id="id('name')"
              v-model="draft.name"
              type="text"
              autocomplete="off"
              placeholder="Waste control"
              :aria-describedby="describedBy"
              :aria-invalid="invalid || undefined"
            />
          </template>
          <template v-if="ID_PATTERN.test(derivedId)" #hint>
            Folder <code class="agent-form__code agent-form__code--nowrap">agents/{{ derivedId }}/</code> · branch
            <code class="agent-form__code agent-form__code--nowrap">agent/{{ derivedId }}</code>
          </template>
        </FormField>

        <FormField v-slot="{ labelId }" label="When it acts" group :input-id="id('trigger')" :error="errorFor('trigger')">
          <div class="agent-form__trigger">
            <SegmentedControl
              v-model="draft.trigger"
              :options="TRIGGER_OPTIONS"
              :aria-labelledby="labelId"
              @change="onTrigger"
            />
          </div>
        </FormField>

        <FormField
          v-if="draft.trigger === 'event'"
          class="agent-form__narrow agent-form__event"
          label="Event"
          :input-id="id('event')"
          :error="errorFor('event')"
        >
          <template #default="{ describedBy, invalid }">
            <select
              :id="id('event')"
              v-model="draft.event"
              :aria-describedby="describedBy"
              :aria-invalid="invalid || undefined"
            >
              <option value="" disabled>Choose an event…</option>
              <option v-for="e in DOMAIN_EVENTS" :key="e.id" :value="e.id">{{ e.label }}</option>
            </select>
          </template>
          <template v-if="draft.event" #hint>
            <code class="agent-form__code">{{ draft.event }}</code>
          </template>
        </FormField>

        <Fold v-model:open="openConnections" class="agent-form__fold" title="Known connections" :meta="connectionsMeta">
          <p class="agent-form__note">Optional: if you leave them out, the AI proposes any missing ones based on what it should do.</p>

          <ConnectionEditor
            v-for="(connection, i) in draft.connections"
            :key="connectionKey(connection)"
            :connection="connection"
            :index="i"
            :id-prefix="uid"
            :error-for="errorFor"
            @remove="removeConnection(i)"
          />

          <p v-if="errorFor('connections')" class="agent-form__error">{{ errorFor('connections') }}</p>

          <div class="agent-form__row">
            <Button size="sm" :disabled="draft.connections.length >= LIMITS.connections.max" @click="addConnection">
              Add connection
            </Button>
            <p v-if="draft.connections.length" class="agent-form__dial">
              Read → Acts on its own · Write or money → Asks first. <span class="agent-form__dial-note">The AI may adjust this in the PR.</span>
            </p>
          </div>
        </Fold>

        <FormField
          v-slot="{ describedBy, invalid }"
          label="Business context"
          :input-id="id('context')"
          help="Procedures, rules, opening hours and tone."
          :error="errorFor('context')"
          :count="draft.context.length"
          :max="LIMITS.context.max"
          optional
        >
          <textarea
            :id="id('context')"
            v-model="draft.context"
            rows="4"
            placeholder="The dough order closes at 06:00. Do not cut an order by more than 30% from one day to the next…"
            :aria-describedby="describedBy"
            :aria-invalid="invalid || undefined"
          ></textarea>
        </FormField>

        <Fold v-model:open="openSettings" class="agent-form__fold agent-form__fold--last" title="Settings" :meta="settingsMeta">
          <div class="agent-form__settings">
            <FormField v-slot="{ labelId }" label="Model" group :input-id="id('model')" :error="errorFor('tier')">
              <SegmentedControl v-model="draft.tier" :options="TIER_OPTIONS" :aria-labelledby="labelId" block />
              <p v-if="modelFor(draft.tier)" class="agent-form__model">{{ modelFor(draft.tier) }}</p>
            </FormField>

            <FormField
              v-slot="{ describedBy, invalid }"
              label="Owner"
              :input-id="id('owner')"
              :error="errorFor('owner')"
            >
              <input
                :id="id('owner')"
                v-model="draft.owner"
                type="text"
                autocomplete="off"
                placeholder="Production"
                :aria-describedby="describedBy"
                :aria-invalid="invalid || undefined"
              />
            </FormField>

            <FormField
              v-slot="{ describedBy, invalid }"
              label="Budget per case (US$)"
              :input-id="id('budget')"
              :error="errorFor('budgetUsd')"
            >
              <input
                :id="id('budget')"
                v-model.number="draft.budgetUsd"
                class="agent-form__number"
                type="number"
                inputmode="decimal"
                :min="LIMITS.budgetUsd.min"
                :max="LIMITS.budgetUsd.max"
                step="0.05"
                :aria-describedby="describedBy"
                :aria-invalid="invalid || undefined"
              />
            </FormField>

            <FormField
              v-slot="{ describedBy, invalid }"
              label="Maximum turns"
              :input-id="id('turns')"
              :error="errorFor('maxTurns')"
            >
              <input
                :id="id('turns')"
                v-model.number="draft.maxTurns"
                class="agent-form__number"
                type="number"
                inputmode="numeric"
                :min="LIMITS.maxTurns.min"
                :max="LIMITS.maxTurns.max"
                step="1"
                :aria-describedby="describedBy"
                :aria-invalid="invalid || undefined"
              />
            </FormField>

            <FormField
              class="agent-form__wide"
              label="Identifier"
              :input-id="id('identifier')"
              :error="errorFor('id')"
              optional
            >
              <template #default="{ describedBy, invalid }">
                <input
                  :id="id('identifier')"
                  v-model="draft.id"
                  class="agent-form__mono"
                  type="text"
                  autocomplete="off"
                  spellcheck="false"
                  :placeholder="slugify(draft.name) || 'waste-control'"
                  :aria-describedby="describedBy"
                  :aria-invalid="invalid || undefined"
                />
              </template>
              <template v-if="!draft.id?.trim()" #hint>If left empty, it is taken from the name.</template>
            </FormField>
          </div>
        </Fold>
      </div>

      <template #footer>
        <div class="agent-form__footer">
          <div class="agent-form__status" aria-live="polite">
            <StatusDot v-if="summary" status="danger" :label="summary" />
            <ul v-if="otherErrors.length" class="agent-form__others" role="list">
              <li v-for="e in otherErrors" :key="`${e.key}:${e.message}`">
                <code v-if="e.key" class="agent-form__code">{{ e.key }}</code> {{ e.message }}
              </li>
            </ul>
            <p v-if="!summary && !otherErrors.length && writer" class="agent-form__writer" :title="writer.title">
              Written by <Badge variant="inverted" label="AI" />
              <span class="agent-form__writer-model">{{ writer.model }}</span>
            </p>
          </div>
          <div class="agent-form__actions">
            <Button :disabled="submitting" @click="emit('cancel')">Cancel</Button>
            <Button type="submit" variant="primary" :loading="submitting">Create agent</Button>
          </div>
        </div>
      </template>
    </Card>
  </form>
</template>

<style scoped>
.agent-form {
  container: agent-form / inline-size;
  min-width: 0;
  animation: fade-in 150ms var(--ease);
}

.agent-form :deep(.card__heading) {
  flex: 1 1 auto;
}
.agent-form__head {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px 16px;
}
.agent-form__head-text {
  display: flex;
  flex: 1 1 320px;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}
.agent-form__title {
  font-size: var(--text-md);
  font-weight: 600;
  line-height: 24px;
  letter-spacing: -0.01em;
}
.agent-form__description {
  font-size: var(--text-sm);
  line-height: 20px;
  color: var(--fg-muted);
}

.agent-form__body {
  display: flex;
  flex-direction: column;
  gap: 24px;
  max-width: 800px;
  padding: 8px 0 0;
}

.agent-form__purpose {
  min-height: 148px;
  font-size: var(--text-base);
  line-height: 22px;
}
.agent-form__narrow {
  max-width: 480px;
}
.agent-form__event {
  margin-top: -12px;
}
.agent-form__trigger {
  display: flex;
}

/* Collapsibles: a rule above; the last one, below too. No extra gap between rules. */
.agent-form__fold {
  margin: -8px 0;
}
.agent-form__fold--last {
  border-bottom: 1px solid var(--border);
  margin-bottom: 0;
}

.agent-form__note {
  font-size: var(--text-sm);
  line-height: 20px;
  color: var(--fg-muted);
}
.agent-form__row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px 16px;
}
.agent-form__dial {
  font-size: var(--text-xs);
  line-height: 16px;
  color: var(--fg-muted);
}
.agent-form__dial-note {
  color: var(--fg-subtle);
}
.agent-form__error {
  font-size: var(--text-xs);
  line-height: 16px;
  color: var(--danger);
}

.agent-form__settings {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 16px 20px;
}
@container agent-form (min-width: 600px) {
  .agent-form__settings {
    grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
  }
  .agent-form__wide {
    grid-column: 1 / -1;
    max-width: calc(50% - 10px);
  }
}
.agent-form__model {
  font-family: var(--font-mono);
  font-size: var(--text-xs);
  line-height: 16px;
  color: var(--fg-subtle);
  overflow-wrap: anywhere;
}

/* Numeric inputs have no global style: same look as the text ones. */
.agent-form__number {
  height: 32px;
  padding: 0 10px;
  background: var(--bg);
  color: var(--fg);
  border: 1px solid var(--border-strong);
  border-radius: var(--radius);
  font-size: var(--text-base);
  font-variant-numeric: tabular-nums;
  transition: border-color 150ms var(--ease);
}
.agent-form__mono {
  font-family: var(--font-mono);
  font-size: var(--text-sm);
}
.agent-form__code {
  padding: 0 4px;
  border-radius: var(--radius-sm);
  background: var(--bg-muted);
  font-size: var(--text-xs);
  color: var(--fg-muted);
}
.agent-form__code--nowrap {
  white-space: nowrap;
}

/* ── Footer ─────────────────────────────────────── */
.agent-form__footer {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px 16px;
  width: 100%;
}
.agent-form__status {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
  font-size: var(--text-sm);
  line-height: 20px;
}
.agent-form__others {
  margin: 0;
  padding: 0 0 0 16px;
  list-style: none;
  font-size: var(--text-xs);
  line-height: 16px;
  color: var(--fg-muted);
  overflow-wrap: anywhere;
}
.agent-form__writer {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  color: var(--fg-muted);
}
.agent-form__writer-model {
  min-width: 0;
  overflow: hidden;
  font-family: var(--font-mono);
  font-size: var(--text-xs);
  color: var(--fg-subtle);
  text-overflow: ellipsis;
  white-space: nowrap;
}
.agent-form__actions {
  display: flex;
  gap: 8px;
  margin-left: auto;
}
</style>
