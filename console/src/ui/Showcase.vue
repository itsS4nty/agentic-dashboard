<script setup lang="ts">
/**
 * Showcase (hidden route `#showcase`): every component in `ui/` in its variants, with sample
 * data, to check the finish in light and dark. The theme is the console-wide one
 * (`useTheme()` from ui/theme.ts), so it is kept when leaving the showcase.
 */
import { ref } from 'vue';
import type { AutonomyLevel } from '../../../platform/contracts.ts';
import { LEVEL_LABEL, LEVELS } from '../components/format.ts';
import Badge from './Badge.vue';
import Button from './Button.vue';
import Card from './Card.vue';
import CodeBlock from './CodeBlock.vue';
import EmptyState from './EmptyState.vue';
import KeyValue from './KeyValue.vue';
import PageHeader from './PageHeader.vue';
import RelativeTime from './RelativeTime.vue';
import SegmentedControl from './SegmentedControl.vue';
import Stat from './Stat.vue';
import StatGrid from './StatGrid.vue';
import StatusDot from './StatusDot.vue';
import Tabs from './Tabs.vue';
import ThemeSwitcher from './ThemeSwitcher.vue';
import Timeline from './Timeline.vue';
import TimelineItem from './TimelineItem.vue';
import { ACTOR_BADGE, CASE_STATUS, DEVICE_STATUS, decisionBadge } from './status.ts';
import type { BadgeVariant, ButtonVariant, KeyValueItem, SegmentedOption, Status, TabItem } from './types.ts';

// ── Sample data ────────────────────────────────────
const BUTTON_VARIANTS: ButtonVariant[] = ['primary', 'secondary', 'ghost', 'danger'];
const BADGE_VARIANTS: BadgeVariant[] = ['neutral', 'inverted', 'outline', 'success', 'warning', 'danger'];
const STATUSES: { status: Status; label: string }[] = [
  { status: 'success', label: 'Resolved' },
  { status: 'pending', label: 'In progress' },
  { status: 'warning', label: 'Awaiting approval' },
  { status: 'danger', label: 'Escalated' },
  { status: 'neutral', label: 'Open' },
];

const loading = ref(false);
function simulateLoading() {
  loading.value = true;
  setTimeout(() => (loading.value = false), 1600);
}

const tabItems: TabItem[] = [
  { id: 'overview', label: 'Overview' },
  { id: 'cases', label: 'Cases' },
  { id: 'approvals', label: 'Approvals', count: 2 },
  { id: 'dial', label: 'The dial' },
];
const tab = ref('cases');
const localTab = ref('trace');
const localTabs: TabItem[] = [
  { id: 'trace', label: 'Trace', count: 9 },
  { id: 'data', label: 'Data' },
  { id: 'approvals', label: 'Approvals', count: 1 },
];

const level = ref<AutonomyLevel>('approve');
const levelSm = ref<AutonomyLevel>('auto');
const levelOptions: SegmentedOption<AutonomyLevel>[] = LEVELS.map((value) => ({ value, label: LEVEL_LABEL[value] }));
const filter = ref('all');
const filterOptions: SegmentedOption[] = [
  { value: 'all', label: 'All' },
  { value: 'rules', label: 'Rules' },
  { value: 'ai', label: 'AI' },
  { value: 'people', label: 'People' },
  { value: 'blocks', label: 'Blocks', disabled: true },
];

const agentItems: KeyValueItem[] = [
  { label: 'Project', value: 'Devices' },
  { label: 'Model', value: 'reasoning', mono: true },
  { label: 'Effort', value: 'Medium' },
  { label: 'Max. turns', value: 12 },
  { label: 'Budget', value: 'US$0.50' },
];
const approvalItems: KeyValueItem[] = [
  { label: 'Action', value: 'devices_request_field_visit', mono: true },
  { label: 'Scope', value: 'Pan de Pueblo · Gràcia · PAY-02' },
  { label: 'Proposed by', slot: 'actor' },
  { label: 'Risk', slot: 'risk' },
  { label: 'Case', value: null },
];

const json = JSON.stringify(
  {
    siteId: 'pan-de-pueblo:gracia',
    deviceId: 'pan-de-pueblo:gracia:PAY-02',
    reason: 'The lock comes back after three restarts in an hour.',
    urgency: 'high',
  },
  null,
  2,
);
const yaml = `id: devices
name: Device agent
model: reasoning
maxTurns: 12
budgetUsd: 0.5
tools:
  - devices_get_site_status
  - devices_restart_device
  - devices_request_field_visit`;

const secondsAgo = (s: number) => new Date(Date.now() - s * 1000).toISOString();
const t1 = secondsAgo(95);
const t2 = secondsAgo(80);
const t3 = secondsAgo(42);
const t4 = secondsAgo(12);
</script>

<template>
  <div class="showcase">
    <PageHeader title="Showcase" description="Base components of the console in all their variants.">
      <template #actions>
        <!-- The theme is the console-wide one (ui/theme.ts): this selector and the header one stay in step. -->
        <ThemeSwitcher labels />
      </template>
    </PageHeader>

    <!-- Button -->
    <section class="block" aria-labelledby="s-button">
      <h2 id="s-button" class="block__title">Button</h2>
      <div class="rows">
        <div v-for="size in ['md', 'sm'] as const" :key="size" class="row">
          <span class="row__label mono">{{ size }}</span>
          <Button v-for="variant in BUTTON_VARIANTS" :key="variant" :variant="variant" :size="size">
            {{ variant === 'danger' ? 'Confirm restart' : variant === 'primary' ? 'Approve' : variant === 'ghost' ? 'Collapse' : 'Reject' }}
          </Button>
        </div>
        <div class="row">
          <span class="row__label mono">states</span>
          <Button :loading="loading" size="sm" @click="simulateLoading">Run</Button>
          <Button variant="primary" :loading="loading" @click="simulateLoading">Approve</Button>
          <Button disabled>Disabled</Button>
          <Button aria-pressed="true">Demo director</Button>
          <Button as="a" href="#showcase" variant="ghost">Link</Button>
        </div>
      </div>
    </section>

    <!-- Badge + StatusDot -->
    <div class="split">
      <section class="block" aria-labelledby="s-badge">
        <h2 id="s-badge" class="block__title">Badge</h2>
        <div class="rows">
          <div class="row">
            <Badge v-for="variant in BADGE_VARIANTS" :key="variant" :variant="variant">{{ variant }}</Badge>
          </div>
          <div class="row">
            <Badge v-for="actor in Object.values(ACTOR_BADGE)" :key="actor.label" :variant="actor.variant">
              {{ actor.label }}
            </Badge>
            <Badge variant="outline">Money</Badge>
            <Badge mono variant="outline">v2.14.3</Badge>
          </div>
          <div class="row">
            <Badge
              v-for="decision in (['auto', 'approve', 'deny', 'escalate'] as const)"
              :key="decision"
              :variant="decisionBadge(decision).variant"
            >
              {{ decisionBadge(decision).label }}
            </Badge>
          </div>
        </div>
      </section>

      <section class="block" aria-labelledby="s-status">
        <h2 id="s-status" class="block__title">StatusDot</h2>
        <div class="rows">
          <div class="row">
            <StatusDot v-for="s in STATUSES" :key="s.status" :status="s.status" :label="s.label" />
          </div>
          <div class="row">
            <StatusDot
              v-for="(presentation, key) in DEVICE_STATUS"
              :key="key"
              :status="presentation.status"
              :label="presentation.label"
              muted
            />
          </div>
          <div class="row">
            <span class="row__label mono">no text</span>
            <StatusDot v-for="s in STATUSES" :key="s.status" :status="s.status" />
          </div>
        </div>
      </section>
    </div>

    <!-- StatGrid + Stat -->
    <section class="block" aria-labelledby="s-stats">
      <h2 id="s-stats" class="block__title">StatGrid · Stat</h2>
      <StatGrid :columns="6" label="Metrics">
        <Stat label="Cases" value="14" hint="3 open" />
        <Stat label="No human intervention" value="79%" hint="11 of 14 resolved" tone="success" />
        <Stat label="Pending approvals" value="2" tone="warning" />
        <Stat label="AI cost" value="US$0.0412" hint="4 calls" />
        <Stat label="Rule actions / AI calls" value="9 / 5" />
        <Stat label="Policy blocks" value="3" tone="danger" hint="1 today" />
      </StatGrid>
      <div class="split">
        <StatGrid :columns="3" size="sm">
          <Stat label="Rules" value="US$0.00" />
          <Stat label="AI" value="US$0.0180" />
          <Stat label="Total" value="US$0.0180" />
        </StatGrid>
        <StatGrid :columns="4" size="sm">
          <Stat label="Reviewed" value="24" />
          <Stat label="Rules" value="3" />
          <Stat label="AI" value="2" />
          <Stat label="Impact" value="€39.60" />
        </StatGrid>
      </div>
    </section>

    <!-- Tabs + SegmentedControl -->
    <section class="block" aria-labelledby="s-tabs">
      <h2 id="s-tabs" class="block__title">Tabs · SegmentedControl · ThemeSwitcher</h2>
      <div class="tabs-demo">
        <Tabs v-model="tab" :items="tabItems" :href-for="() => '#showcase'" aria-label="Navigation example" />
      </div>
      <div class="tabs-demo">
        <Tabs v-model="localTab" :items="localTabs" aria-label="Local tabs example" />
      </div>
      <div class="rows">
        <div class="row">
          <span class="row__label mono">md</span>
          <SegmentedControl v-model="level" :options="levelOptions" aria-label="Autonomy level" />
        </div>
        <div class="row">
          <span class="row__label mono">sm</span>
          <SegmentedControl v-model="levelSm" :options="levelOptions" size="sm" aria-label="Autonomy level" />
          <SegmentedControl v-model="filter" :options="filterOptions" size="sm" aria-label="Activity filter" />
        </div>
        <div class="row">
          <span class="row__label mono">disabled</span>
          <SegmentedControl :model-value="'notify'" :options="levelOptions" size="sm" disabled aria-label="Locked level" />
        </div>
        <div class="row">
          <span class="row__label mono">theme</span>
          <ThemeSwitcher />
          <ThemeSwitcher labels />
        </div>
      </div>
    </section>

    <!-- Card + KeyValue -->
    <div class="split">
      <Card title="Technician visit" description="Pan de Pueblo · Gràcia">
        <template #actions>
          <StatusDot status="warning" label="Pending" />
        </template>
        <div class="stack">
          <KeyValue :items="approvalItems">
            <template #actor><Badge variant="inverted">AI</Badge> Device agent</template>
            <template #risk><Badge variant="outline">Physical action</Badge></template>
          </KeyValue>
          <p class="muted">The lock comes back after three restarts in an hour.</p>
          <div class="row">
            <Button variant="primary">Approve</Button>
            <Button>Reject</Button>
          </div>
        </div>
      </Card>

      <Card title="Device agent" description="Investigates incidents that the rules do not resolve.">
        <KeyValue :items="agentItems" layout="stacked" />
      </Card>
    </div>

    <Card title="By project" :padded="false">
      <template #actions>
        <Button size="sm" variant="ghost">View all</Button>
      </template>
      <table class="table">
        <thead>
          <tr>
            <th>Project</th>
            <th class="num">Cases</th>
            <th class="num">Resolved</th>
            <th class="num">Cost</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td>Devices</td>
            <td class="num">8</td>
            <td class="num">7</td>
            <td class="num">US$0.0120</td>
          </tr>
          <tr>
            <td>Invoices</td>
            <td class="num">3</td>
            <td class="num">2</td>
            <td class="num">US$0.0210</td>
          </tr>
        </tbody>
      </table>
    </Card>

    <!-- PageHeader -->
    <section class="block" aria-labelledby="s-header">
      <h2 id="s-header" class="block__title">PageHeader</h2>
      <div class="frame">
        <PageHeader title="Approvals" description="Actions waiting for a person.">
          <template #actions>
            <Button>History</Button>
            <Button variant="primary">Approve all</Button>
          </template>
        </PageHeader>
      </div>
    </section>

    <!-- Timeline -->
    <div class="split">
      <Card title="Trace">
        <Timeline aria-label="Case trace">
          <TimelineItem :status="CASE_STATUS.open.status" title="Payment terminal locked" :time="t1">
            Panaderías Horno Real · Centro · PAY-01
          </TimelineItem>
          <TimelineItem status="neutral" title="Rule: remote restart" :time="t2">
            <template #meta><Badge>Rule</Badge><span>US$0.00</span></template>
          </TimelineItem>
          <TimelineItem status="warning" title="Policy: asks first" :time="t3">
            <template #meta><Badge variant="warning">Asks first</Badge><span>The customer requires approval</span></template>
          </TimelineItem>
          <TimelineItem status="pending" title="Agent investigating" :time="t4">
            <template #meta>
              <span class="mono">reasoning</span><span>1,240 tokens</span><span>US$0.0061</span><span>1.8 s</span>
            </template>
          </TimelineItem>
          <TimelineItem status="danger" title="Action blocked" time="09:41:07">
            <template #meta><Badge variant="danger">Blocks</Badge></template>
            The instruction comes from the text of a ticket.
          </TimelineItem>
        </Timeline>
      </Card>

      <div class="stack">
        <section class="block" aria-labelledby="s-code">
          <h2 id="s-code" class="block__title">CodeBlock</h2>
          <CodeBlock :code="json" />
          <CodeBlock :code="yaml" label="agents/devices/agent.yaml" max-height="160px" />
        </section>
        <section class="block" aria-labelledby="s-rel">
          <h2 id="s-rel" class="block__title">RelativeTime</h2>
          <p class="row">
            <RelativeTime :at="t4" />
            <RelativeTime :at="t1" />
            <RelativeTime :at="secondsAgo(7200)" />
          </p>
        </section>
      </div>
    </div>

    <!-- EmptyState -->
    <section class="block" aria-labelledby="s-empty">
      <h2 id="s-empty" class="block__title">EmptyState</h2>
      <div class="split">
        <EmptyState title="The inbox is empty" description="Tickets arrive when you run a support scenario.">
          <template #action>
            <Button size="sm">The morning inbox arrives</Button>
          </template>
        </EmptyState>
        <div class="frame">
          <EmptyState compact title="No visits requested." description="The visit stays pending approval.">
            <template #action>
              <Button size="sm">Lock that comes back after a restart</Button>
            </template>
          </EmptyState>
        </div>
      </div>
    </section>
  </div>
</template>

<style scoped>
.showcase {
  display: flex;
  flex-direction: column;
  gap: 32px;
}
.block {
  display: flex;
  flex-direction: column;
  gap: 12px;
  min-width: 0;
}
.block__title {
  font-family: var(--font-mono);
  font-size: var(--text-sm);
  font-weight: 500;
  letter-spacing: 0;
  color: var(--fg-muted);
}
.rows {
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px 12px;
  min-width: 0;
}
.row__label {
  width: 72px;
  font-size: var(--text-xs);
  color: var(--fg-subtle);
}
.split {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 24px;
  align-items: start;
}
.stack {
  display: flex;
  flex-direction: column;
  gap: 16px;
  min-width: 0;
}
.frame {
  padding: 16px;
  border: 1px solid var(--border);
  border-radius: var(--radius-lg);
}
.tabs-demo {
  padding: 0 16px;
  border: 1px solid var(--border);
  border-radius: var(--radius-lg);
}

@media (max-width: 800px) {
  .split {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
