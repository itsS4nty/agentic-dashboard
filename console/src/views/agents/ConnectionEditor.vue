<script setup lang="ts">
/**
 * A known connection of the new agent: name, type (HTTP API or notification webhook), what for and
 * its operations (name, what it does, read or write, whether it moves money; method and path under
 * ‘Advanced’). Shows the environment variables the PR will add and the dial level of each
 * operation. A webhook only sends: its operations are writes with no method or path.
 * Edits the `connection` object of the form draft in place.
 */
import { computed, reactive, toRaw } from 'vue';
import { LEVEL_HINT } from '../../components/format.ts';
import { Badge, Button, SegmentedControl, decisionBadge, type SegmentedOption } from '../../ui/index.ts';
import type { ConnectionKind, ConnectionSpec, HttpMethod, OperationAccess, OperationSpec } from '../project/types.ts';
import FormField from './FormField.vue';
import { CONNECTION_KIND_LABEL, HTTP_METHODS, LIMITS, adaptToKind, envVarsFor, newOperation, operationLevel } from './spec.ts';

const props = defineProps<{
  connection: ConnectionSpec;
  index: number;
  idPrefix: string;
  errorFor: (key: string) => string | undefined;
}>();

const emit = defineEmits<{ remove: [] }>();

const KIND_OPTIONS: SegmentedOption<ConnectionKind>[] = [
  { value: 'http', label: CONNECTION_KIND_LABEL.http, title: 'The agent reads or changes data in another system.' },
  { value: 'webhook', label: CONNECTION_KIND_LABEL.webhook, title: 'The agent sends a notification to an address.' },
];

const isWebhook = computed(() => props.connection.kind === 'webhook');

const accessOptions = computed<SegmentedOption<OperationAccess>[]>(() => [
  {
    value: 'read',
    label: 'Read',
    disabled: isWebhook.value,
    title: isWebhook.value ? 'A webhook only sends notifications.' : 'Reads data without changing anything.',
  },
  { value: 'write', label: 'Write', title: 'Changes data or sends something out.' },
]);

function onKind() {
  adaptToKind(props.connection);
}

/** A read that moves no money can only use GET (the connector requires it). */
function methodAllowed(op: OperationSpec, method: HttpMethod): boolean {
  return op.access === 'write' || !!op.money || method === 'GET';
}

const base = computed(() => `connections.${props.index}`);
const id = (suffix: string) => `${props.idPrefix}-c${props.index}-${suffix}`;
const err = (suffix: string) => props.errorFor(`${base.value}.${suffix}`);

const envVars = computed(() => envVarsFor(props.connection));

// Stable keys for the operations (they survive removing one from the middle).
const keys = new WeakMap<object, number>();
let nextKey = 0;
function keyOf(op: OperationSpec): number {
  const raw = toRaw(op);
  let key = keys.get(raw);
  if (key === undefined) keys.set(raw, (key = nextKey++));
  return key;
}

/** Operations with ‘Advanced’ open. With a method or path already filled in, it opens by itself. */
const advanced = reactive(new Set<OperationSpec>());
function isAdvanced(op: OperationSpec): boolean {
  return advanced.has(op) || !!op.method || !!op.path?.trim();
}
function toggleAdvanced(op: OperationSpec) {
  if (isAdvanced(op)) {
    advanced.delete(op);
    op.method = undefined;
    op.path = '';
  } else {
    advanced.add(op);
  }
}

function addOperation() {
  if (props.connection.operations.length < LIMITS.operations.max) props.connection.operations.push(newOperation());
}

function removeOperation(j: number) {
  props.connection.operations.splice(j, 1);
}

function setMethod(op: OperationSpec, value: string) {
  op.method = (HTTP_METHODS as readonly string[]).includes(value) ? (value as HttpMethod) : undefined;
}

function level(op: OperationSpec) {
  const value = operationLevel(op, props.connection.kind);
  return { ...decisionBadge(value), title: LEVEL_HINT[value] };
}
</script>

<template>
  <fieldset class="conn">
    <legend class="sr-only">Connection {{ index + 1 }}</legend>

    <div class="conn__head">
      <span class="conn__index" aria-hidden="true">Connection {{ index + 1 }}</span>
      <Button variant="ghost" size="sm" :title="`Remove connection ${index + 1}`" @click="emit('remove')">Remove</Button>
    </div>

    <div class="conn__grid">
      <FormField v-slot="{ describedBy, invalid }" label="Name" :input-id="id('name')" :error="err('name')">
        <input
          :id="id('name')"
          v-model="connection.name"
          type="text"
          autocomplete="off"
          placeholder="Bakehouse ERP"
          :aria-describedby="describedBy"
          :aria-invalid="invalid || undefined"
        />
      </FormField>
      <FormField v-slot="{ labelId }" label="Type" :input-id="id('type')" group :error="err('kind')">
        <SegmentedControl
          v-model="connection.kind"
          :options="KIND_OPTIONS"
          :aria-labelledby="labelId"
          block
          @change="onKind"
        />
      </FormField>
      <FormField
        v-slot="{ describedBy, invalid }"
        class="conn__wide"
        label="What for"
        :input-id="id('what-for')"
        :error="err('description')"
        :count="connection.description.length"
        :max="LIMITS.connectionDescription.max"
        optional
      >
        <input
          :id="id('what-for')"
          v-model="connection.description"
          type="text"
          autocomplete="off"
          placeholder="Production, sales per shop and dough orders."
          :aria-describedby="describedBy"
          :aria-invalid="invalid || undefined"
        />
      </FormField>
    </div>

    <section class="ops" :aria-labelledby="id('operations')">
      <h4 :id="id('operations')" class="ops__title">
        Operations <span class="ops__count">{{ connection.operations.length }}</span>
      </h4>

      <ol class="ops__list" role="list">
        <li v-for="(op, j) in connection.operations" :key="keyOf(op)" class="op">
          <div class="op__grid">
            <FormField
              v-slot="{ describedBy, invalid }"
              label="Operation"
              :input-id="id(`o${j}-name`)"
              :error="err(`operations.${j}.name`)"
            >
              <input
                :id="id(`o${j}-name`)"
                v-model="op.name"
                class="mono-input"
                type="text"
                autocomplete="off"
                spellcheck="false"
                placeholder="get_sales"
                :aria-describedby="describedBy"
                :aria-invalid="invalid || undefined"
              />
            </FormField>
            <FormField
              v-slot="{ describedBy, invalid }"
              label="What it does"
              :input-id="id(`o${j}-what-it-does`)"
              :error="err(`operations.${j}.description`)"
              :count="op.description.length"
              :max="LIMITS.operationDescription.max"
            >
              <input
                :id="id(`o${j}-what-it-does`)"
                v-model="op.description"
                type="text"
                autocomplete="off"
                placeholder="Sales for one day per shop and product."
                :aria-describedby="describedBy"
                :aria-invalid="invalid || undefined"
              />
            </FormField>
          </div>

          <div class="op__controls">
            <SegmentedControl v-model="op.access" :options="accessOptions" size="sm" :aria-label="`Access for operation ${j + 1}`" />
            <label class="check">
              <input v-model="op.money" type="checkbox" />
              <span>Moves money</span>
            </label>
            <Badge class="op__level" :variant="level(op).variant" :label="level(op).label" :title="level(op).title" />
            <span class="op__spacer" aria-hidden="true"></span>
            <button
              v-if="!isWebhook"
              type="button"
              class="link-button"
              :aria-expanded="isAdvanced(op)"
              :aria-controls="id(`o${j}-advanced`)"
              @click="toggleAdvanced(op)"
            >
              Advanced
            </button>
            <Button
              variant="ghost"
              size="sm"
              :disabled="connection.operations.length <= LIMITS.operations.min"
              :title="`Remove operation ${j + 1}`"
              @click="removeOperation(j)"
            >
              Remove
            </Button>
          </div>

          <div v-if="!isWebhook && isAdvanced(op)" :id="id(`o${j}-advanced`)" class="op__advanced">
            <FormField v-slot="{ describedBy, invalid }" label="Method" :input-id="id(`o${j}-method`)" :error="err(`operations.${j}.method`)">
              <select
                :id="id(`o${j}-method`)"
                class="mono-input"
                :value="op.method ?? ''"
                :aria-describedby="describedBy"
                :aria-invalid="invalid || undefined"
                @change="setMethod(op, ($event.target as HTMLSelectElement).value)"
              >
                <option value="">—</option>
                <option v-for="m in HTTP_METHODS" :key="m" :value="m" :disabled="!methodAllowed(op, m)">{{ m }}</option>
              </select>
            </FormField>
            <FormField v-slot="{ describedBy, invalid }" label="Path" :input-id="id(`o${j}-path`)" :error="err(`operations.${j}.path`)">
              <input
                :id="id(`o${j}-path`)"
                v-model="op.path"
                class="mono-input"
                type="text"
                autocomplete="off"
                spellcheck="false"
                placeholder="/orders/{id}"
                :aria-describedby="describedBy"
                :aria-invalid="invalid || undefined"
              />
            </FormField>
          </div>
        </li>
      </ol>

      <p v-if="err('operations')" class="ops__error">{{ err('operations') }}</p>

      <div>
        <Button size="sm" :disabled="connection.operations.length >= LIMITS.operations.max" @click="addOperation">
          Add operation
        </Button>
      </div>
    </section>

    <div v-if="envVars.length" class="env">
      <span class="env__label">Environment variables</span>
      <ul class="env__list" role="list">
        <li v-for="name in envVars" :key="name"><code class="env__var">{{ name }}</code></li>
      </ul>
    </div>
  </fieldset>
</template>

<style scoped>
.conn {
  container: conn / inline-size;
  display: flex;
  flex-direction: column;
  gap: 16px;
  min-width: 0;
  margin: 0;
  padding: 12px 16px 16px;
  border: 1px solid var(--border);
  border-radius: var(--radius-lg);
  background: var(--bg);
}

.conn__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-right: -8px;
}
.conn__index {
  font-size: var(--text-sm);
  font-weight: 600;
  line-height: 20px;
  color: var(--fg);
}

.conn__grid {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 12px 16px;
}
@container conn (min-width: 560px) {
  .conn__grid {
    grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
  }
  .conn__wide {
    grid-column: 1 / -1;
  }
}

/* ── Operations ─────────────────────────────── */
.ops {
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-width: 0;
}
.ops__title {
  font-size: var(--text-sm);
  font-weight: 500;
  line-height: 20px;
  color: var(--fg-muted);
}
.ops__count {
  margin-left: 4px;
  font-weight: 400;
  color: var(--fg-subtle);
  font-variant-numeric: tabular-nums;
}
.ops__list {
  display: flex;
  flex-direction: column;
  margin: 0;
  padding: 0;
  list-style: none;
  border: 1px solid var(--border);
  border-radius: var(--radius-lg);
  background: var(--bg-subtle);
}
.op {
  display: flex;
  flex-direction: column;
  gap: 10px;
  min-width: 0;
  padding: 12px;
}
.op + .op {
  border-top: 1px solid var(--border);
}
.op__grid,
.op__advanced {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 10px 12px;
}
@container conn (min-width: 560px) {
  .op__grid {
    grid-template-columns: minmax(0, 2fr) minmax(0, 3fr);
  }
  .op__advanced {
    grid-template-columns: 120px minmax(0, 1fr);
  }
}

.op__controls {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px 12px;
  min-width: 0;
}
.op__spacer {
  flex: 1 1 0;
}
.op__level {
  flex: none;
}

.check {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: var(--text-sm);
  line-height: 20px;
  color: var(--fg);
  cursor: pointer;
  user-select: none;
}
.check input {
  width: 14px;
  height: 14px;
  margin: 0;
  accent-color: var(--primary);
  cursor: pointer;
}

.link-button {
  appearance: none;
  margin: 0;
  padding: 0 2px;
  border: 0;
  border-radius: var(--radius-sm);
  background: none;
  color: var(--fg-muted);
  font-size: var(--text-sm);
  line-height: 20px;
  text-decoration: underline;
  text-decoration-color: var(--border-strong);
  text-underline-offset: 3px;
  cursor: pointer;
  transition:
    color 150ms var(--ease),
    text-decoration-color 150ms var(--ease);
}
.link-button:hover,
.link-button[aria-expanded='true'] {
  color: var(--fg);
  text-decoration-color: var(--fg);
}

.ops__error {
  font-size: var(--text-xs);
  line-height: 16px;
  color: var(--danger);
}

.mono-input {
  font-family: var(--font-mono);
  font-size: var(--text-sm);
}

/* ── Environment variables ───────────────────── */
.env {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 4px 12px;
  padding-top: 12px;
  border-top: 1px solid var(--border);
}
.env__label {
  font-size: var(--text-xs);
  line-height: 20px;
  color: var(--fg-muted);
}
.env__list {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 8px;
  margin: 0;
  padding: 0;
  list-style: none;
}
.env__var {
  padding: 0 6px;
  border-radius: var(--radius-sm);
  background: var(--bg-muted);
  font-size: var(--text-xs);
  line-height: 20px;
  color: var(--fg);
  overflow-wrap: anywhere;
}
</style>
