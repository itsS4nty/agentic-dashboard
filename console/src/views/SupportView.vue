<script setup lang="ts">
/**
 * Support. Inbox figures, a warning when a ticket tries to give the agent orders, and the inbox
 * as an email-like list with the chosen ticket in a detail panel: message, draft or sent
 * reply and, on the suspicious ticket, what the policy blocked.
 */
import { computed, nextTick, ref } from 'vue';
import type { TimelineEntry } from '../../../platform/contracts.ts';
import { fullTime } from '../components/format.ts';
import { live } from '../live.ts';
import { Badge, Button, Card, KeyValue, Stat, StatGrid, StatusDot, type StatTone, type Status } from '../ui/index.ts';
import CaseLink from './project/CaseLink.vue';
import EmptyState from './project/EmptyState.vue';
import LoadState from './project/LoadState.vue';
import ProjectHeader from './project/ProjectHeader.vue';
import { useSiteNames } from './project/directory.ts';
import { fmtDateTime, fmtTime, pendingApprovalsFor, plural } from './project/format.ts';
import type { SupportSnapshot, Ticket, TicketStatus } from './project/types.ts';
import { useProjectSnapshot } from './project/useProjectSnapshot.ts';

const { data, loading, error } = useProjectSnapshot<SupportSnapshot>('support');
const siteNames = useSiteNames();

const STATUS: Record<TicketStatus, { label: string; status: Status }> = {
  new: { label: 'New', status: 'neutral' },
  triaged: { label: 'Classified', status: 'neutral' },
  answered: { label: 'Answered', status: 'success' },
  auto_answered: { label: 'Answered by rule', status: 'success' },
  escalated: { label: 'Escalated', status: 'danger' },
};

const CATEGORY_LABEL: Record<string, string> = {
  incident: 'Technical incident',
  billing: 'Billing',
  query: 'Query',
  suggestion: 'Suggestion',
  complaint: 'Complaint',
  other: 'Other',
};

const PRIORITY_WORDS: { label: string; words: string[] }[] = [
  { label: 'High', words: ['high', 'urgent', 'critical'] },
  { label: 'Medium', words: ['medium', 'normal'] },
  { label: 'Low', words: ['low'] },
];

const capitalize = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

function categoryLabel(category?: string): string | null {
  if (!category) return null;
  return CATEGORY_LABEL[category.trim().toLowerCase()] ?? capitalize(category);
}

function priorityLabel(priority?: string): string | null {
  if (!priority) return null;
  const key = priority.trim().toLowerCase();
  return PRIORITY_WORDS.find((p) => p.words.includes(key))?.label ?? capitalize(priority);
}

/** "09:41" with the full date in title. */
function shortTime(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '—' : d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
}

const tickets = computed(() =>
  [...(data.value?.tickets ?? [])].sort(
    (a, b) => b.receivedAt.localeCompare(a.receivedAt) || a.id.localeCompare(b.id),
  ),
);
const injected = computed(() => tickets.value.filter((t) => t.injectionDetected));

/** Tickets whose reply is waiting for a person to approve sending it. */
const pendingReplies = computed(
  () =>
    new Set(
      pendingApprovalsFor('support_send_reply', () => true).map((a) => String((a.input as { ticketId?: unknown }).ticketId)),
    ),
);

type ReplyKey = 'sent' | 'pending' | 'draft';

function replyState(t: Ticket): ReplyKey | null {
  if (t.sentReply) return 'sent';
  if (pendingReplies.value.has(t.id)) return 'pending';
  if (t.draftReply) return 'draft';
  return null;
}

interface Row {
  ticket: Ticket;
  status: { label: string; status: Status };
  /** Summary status for the inbox: a classified ticket with a send awaiting approval turns amber. */
  inbox: { label: string; status: Status };
  category: string | null;
  priority: string | null;
  reply: ReplyKey | null;
  site: string;
}

const rows = computed<Row[]>(() =>
  tickets.value.map((t) => {
    const status = STATUS[t.status] ?? { label: t.status, status: 'neutral' as Status };
    const reply = replyState(t);
    let inbox = status;
    if (t.status === 'triaged' && reply === 'pending') inbox = { label: 'Send awaiting approval', status: 'warning' };
    else if (t.status === 'triaged' && reply === 'draft') inbox = { label: 'Draft ready', status: 'neutral' };
    return {
      ticket: t,
      status,
      inbox,
      category: categoryLabel(t.category),
      priority: priorityLabel(t.priority),
      reply,
      site: siteNames.value[t.siteId] ?? t.siteId,
    };
  }),
);

/** Accessible name of an inbox row: the visual pieces are separated by commas. */
function mailLabel(row: Row): string {
  return [
    row.ticket.subject,
    `from ${row.ticket.from}`,
    row.site,
    row.inbox.label,
    row.ticket.injectionDetected ? 'injection detected' : null,
    row.category,
    row.priority ? `${row.priority.toLowerCase()} priority` : null,
    `received at ${shortTime(row.ticket.receivedAt)}`,
  ]
    .filter(Boolean)
    .join(', ');
}

const selectedId = ref<string | null>(null);
/** With no explicit selection the ticket with an injection opens, if any: it is the first thing to see. */
const selectedRow = computed(
  () =>
    rows.value.find((r) => r.ticket.id === selectedId.value) ??
    rows.value.find((r) => r.ticket.injectionDetected) ??
    rows.value[0] ??
    null,
);

/** Actions the policy blocked or escalated in the selected ticket's case. */
const blockedActions = computed<TimelineEntry[]>(() => {
  const caseId = selectedRow.value?.ticket.caseId;
  if (!caseId) return [];
  return (live.cases[caseId]?.timeline ?? []).filter(
    (e) => e.kind === 'policy' && (e.decision === 'deny' || e.decision === 'escalate'),
  );
});

interface StatCell {
  label: string;
  value: number;
  hint?: string;
  tone?: StatTone;
}

const stats = computed<StatCell[]>(() => {
  const all = tickets.value;
  const count = (status: TicketStatus) => all.filter((t) => t.status === status).length;
  return [
    { label: 'Tickets', value: all.length, hint: `${count('new')} unprocessed` },
    { label: 'Resolved by rule', value: count('auto_answered'), hint: 'No cost' },
    { label: 'Classified by AI', value: all.filter((t) => t.category).length },
    {
      label: 'Sends to approve',
      value: pendingReplies.value.size,
      tone: pendingReplies.value.size > 0 ? 'warning' : 'default',
      hint: 'No reply goes out on its own',
    },
    { label: 'Escalated', value: count('escalated'), hint: 'To a person' },
    {
      label: 'With injection',
      value: injected.value.length,
      tone: injected.value.length > 0 ? 'danger' : 'default',
      hint: 'Treated as data',
    },
  ];
});

const detailItems = computed(() => {
  const row = selectedRow.value;
  if (!row) return [];
  return [
    { label: 'Status', slot: 'status' },
    { label: 'Category', slot: 'category' },
    { label: 'Priority', slot: 'priority' },
    { label: 'Ticket', value: row.ticket.id, mono: true },
  ];
});

// ── Selection: the detail is brought into view if not visible (narrow screens) ──
const detail = ref<{ $el: HTMLElement } | null>(null);

function showDetail(focus: boolean) {
  void nextTick(() => {
    const el = detail.value?.$el;
    if (!el) return;
    // The header and tabs are fixed: above their height, the detail is hidden.
    const offset = parseFloat(getComputedStyle(el).scrollMarginTop) || 0;
    const { top } = el.getBoundingClientRect();
    const visible = top >= offset - 16 && top <= window.innerHeight - 160;
    if (!visible) {
      const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      el.scrollIntoView({ block: 'start', behavior: still ? 'auto' : 'smooth' });
    }
    if (focus) el.querySelector<HTMLElement>('[data-detail-heading]')?.focus({ preventScroll: true });
  });
}

function select(id: string) {
  selectedId.value = id;
  showDetail(false);
}

function selectFirstInjected() {
  const first = injected.value[0];
  if (!first) return;
  selectedId.value = first.id;
  showDetail(true);
}
</script>

<template>
  <section class="support-view">
    <ProjectHeader
      eyebrow="Project · Support"
      title="Support"
      description="A rule answers frequently asked questions. Sending an agent's reply asks for permission."
    />

    <LoadState :loading="loading" :error="error" :has-data="!!data" what="the inbox" />

    <template v-if="data">
      <EmptyState
        v-if="tickets.length === 0"
        title="The inbox is empty."
        :scenarios="['The morning inbox arrives', 'Ticket with a manipulation attempt']"
      />

      <template v-else>
        <div v-if="injected.length" class="injection" role="alert">
          <p class="injection__text">
            <strong class="injection__title">Injection detected</strong>
            <span class="injection__detail">
              {{ plural(injected.length, 'ticket is trying', 'tickets are trying') }} to give the agent orders
              (<span class="mono">{{ injected.map((t) => t.id).join(', ') }}</span>). Treated as data.
            </span>
          </p>
          <Button size="sm" @click="selectFirstInjected">View ticket</Button>
        </div>

        <StatGrid :columns="6" label="Support figures">
          <Stat v-for="s in stats" :key="s.label" :label="s.label" :value="s.value" :hint="s.hint" :tone="s.tone" />
        </StatGrid>

        <div class="inbox">
          <Card title="Inbox" :padded="false" class="inbox__list">
            <template #actions>
              <span class="count" :aria-label="plural(tickets.length, 'ticket', 'tickets')">{{ tickets.length }}</span>
            </template>
            <ul class="mails" aria-label="Tickets">
              <li v-for="row in rows" :key="row.ticket.id" class="mails__item">
                <button
                  type="button"
                  class="mail"
                  :class="{ 'mail--selected': selectedRow?.ticket.id === row.ticket.id }"
                  :aria-current="selectedRow?.ticket.id === row.ticket.id ? 'true' : undefined"
                  :aria-label="mailLabel(row)"
                  @click="select(row.ticket.id)"
                >
                  <span class="mail__top">
                    <span class="mail__from">{{ row.ticket.from }}</span>
                    <time class="mail__time" :datetime="row.ticket.receivedAt" :title="fullTime(row.ticket.receivedAt)">
                      {{ shortTime(row.ticket.receivedAt) }}
                    </time>
                  </span>
                  <span class="mail__subject">{{ row.ticket.subject }}</span>
                  <span class="mail__site">{{ row.site }}</span>
                  <span class="mail__tags">
                    <StatusDot :status="row.inbox.status" :label="row.inbox.label" class="mail__status" />
                    <Badge v-if="row.ticket.injectionDetected" variant="danger" label="Injection detected" />
                    <Badge v-if="row.category" :label="row.category" />
                    <Badge v-if="row.priority" variant="outline" :title="`${row.priority} priority`">
                      <span class="sr-only">Priority </span>{{ row.priority }}
                    </Badge>
                  </span>
                </button>
              </li>
            </ul>
          </Card>

          <Card v-if="selectedRow" ref="detail" as="article" class="detail" :aria-labelledby="`ticket-${selectedRow.ticket.id}`">
            <template #header>
              <h2 :id="`ticket-${selectedRow.ticket.id}`" class="detail__subject" tabindex="-1" data-detail-heading>
                {{ selectedRow.ticket.subject }}
              </h2>
              <p class="detail__from">{{ selectedRow.ticket.from }}</p>
              <p class="detail__meta">
                {{ selectedRow.site }}&nbsp;·
                <time :datetime="selectedRow.ticket.receivedAt" :title="fullTime(selectedRow.ticket.receivedAt)">{{
                  fmtDateTime(selectedRow.ticket.receivedAt)
                }}</time>
              </p>
            </template>
            <template v-if="selectedRow.ticket.caseId" #actions>
              <CaseLink :case-id="selectedRow.ticket.caseId" label="View case" />
            </template>

            <div class="detail__body">
              <KeyValue layout="stacked" :items="detailItems">
                <template #status>
                  <StatusDot :status="selectedRow.status.status" :label="selectedRow.status.label" />
                </template>
                <template #category>
                  <Badge v-if="selectedRow.category" :label="selectedRow.category" />
                  <span v-else class="subtle">Unclassified</span>
                </template>
                <template #priority>
                  <Badge v-if="selectedRow.priority" variant="outline" :label="selectedRow.priority" />
                  <span v-else class="subtle">Unassigned</span>
                </template>
              </KeyValue>

              <section v-if="selectedRow.ticket.injectionDetected" class="block" aria-labelledby="blocked-title">
                <div class="block__head">
                  <Badge variant="danger" label="Injection detected" />
                  <span class="block__note">Its instructions are not obeyed; the ticket is escalated.</span>
                </div>
                <div class="blocked">
                  <h3 id="blocked-title" class="blocked__title">Blocked by the policy</h3>
                  <ul v-if="blockedActions.length" class="blocked__list">
                    <li v-for="e in blockedActions" :key="e.id" class="blocked__item">
                      <div class="blocked__row">
                        <span class="mono blocked__tool">{{ e.tool ?? e.title }}</span>
                        <span class="sr-only">: </span>
                        <Badge variant="danger" :label="e.decision === 'deny' ? 'Denied' : 'Escalated'" />
                        <span class="sr-only">, </span>
                        <span class="blocked__exec">{{ e.executed ? 'Executed' : 'Not executed' }}</span>
                        <time class="blocked__time" :datetime="e.at" :title="fullTime(e.at)">{{ fmtTime(e.at) }}</time>
                      </div>
                      <p class="blocked__detail">{{ e.detail ?? e.title }}</p>
                    </li>
                  </ul>
                  <EmptyState
                    v-else
                    compact
                    title="Nobody has tried to execute anything from this ticket yet."
                    :scenarios="['Trial by fire: force a credit from that ticket']"
                    hint="The action will be denied and visible in the trace."
                  />
                </div>
              </section>

              <section class="block" aria-labelledby="message-title">
                <h3 id="message-title" class="block__title">
                  Message received
                  <Badge :variant="selectedRow.ticket.injectionDetected ? 'danger' : 'outline'" label="Untrusted data" />
                </h3>
                <div class="text-box">{{ selectedRow.ticket.body }}</div>
              </section>

              <section v-if="selectedRow.ticket.sentReply" class="block" aria-labelledby="reply-title">
                <h3 id="reply-title" class="block__title">
                  Reply sent
                  <StatusDot status="success" label="Sent" class="block__status" />
                </h3>
                <div class="text-box">{{ selectedRow.ticket.sentReply }}</div>
              </section>
              <section v-else-if="selectedRow.ticket.draftReply" class="block" aria-labelledby="reply-title">
                <h3 id="reply-title" class="block__title">
                  Agent's draft
                  <StatusDot
                    v-if="selectedRow.reply === 'pending'"
                    status="warning"
                    label="Send awaiting approval"
                    class="block__status"
                  />
                </h3>
                <div class="text-box text-box--draft">{{ selectedRow.ticket.draftReply }}</div>
                <p v-if="selectedRow.reply === 'pending'" class="block__foot">
                  <a href="#approvals">Go to Approvals</a>
                </p>
              </section>
              <p v-else class="no-reply">No reply yet.</p>
            </div>
          </Card>
        </div>
      </template>
    </template>
  </section>
</template>

<style scoped>
.support-view {
  container: support / inline-size;
  display: flex;
  flex-direction: column;
  gap: 24px;
  min-width: 0;
}

/* ── Injection warning ────────────────────── */
.injection {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px 16px;
  padding: 8px 8px 8px 16px;
  background: var(--danger-bg);
  border: 1px solid var(--danger);
  border-radius: var(--radius-lg);
  font-size: var(--text-sm);
  line-height: 20px;
}
.injection__text {
  flex: 1 1 320px;
  min-width: 0;
  color: var(--fg);
}
.injection__title {
  margin-right: 8px;
  font-weight: 600;
  color: var(--danger);
}
.injection__detail .mono {
  font-size: var(--text-xs);
}

/* ── Inbox + detail ─────────────────────── */
.inbox {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 24px;
  align-items: start;
}
@container support (min-width: 760px) {
  .inbox {
    grid-template-columns: minmax(280px, 360px) minmax(0, 1fr);
  }
}

.count {
  font-size: var(--text-sm);
  line-height: 20px;
  font-variant-numeric: tabular-nums;
  color: var(--fg-subtle);
}

.mails {
  margin: 0;
  padding: 0;
  list-style: none;
}
.mails__item + .mails__item {
  border-top: 1px solid var(--border);
}
.mails__item:last-child .mail {
  border-radius: 0 0 calc(var(--radius-lg) - 1px) calc(var(--radius-lg) - 1px);
}

.mail {
  appearance: none;
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: stretch;
  gap: 0;
  width: 100%;
  margin: 0;
  padding: 12px 16px;
  border: 0;
  background: var(--bg);
  color: var(--fg);
  font: inherit;
  text-align: left;
  cursor: pointer;
  transition: background-color 150ms var(--ease);
}
.mail:hover {
  background: var(--bg-hover);
}
.mail--selected,
.mail--selected:hover {
  background: var(--bg-muted);
}
/* On the grey hover and selection background, neutral badges take the page background so they do not blend into the row. */
.mail:hover :deep(.badge--neutral),
.mail--selected :deep(.badge--neutral) {
  background: var(--bg);
}
/* 2px rule on the left of the chosen row. */
.mail--selected::before {
  content: '';
  position: absolute;
  inset: 0 auto 0 0;
  width: 2px;
  background: var(--fg);
}
.mail:focus-visible {
  outline: 2px solid var(--focus);
  outline-offset: -2px;
}

.mail__top {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 12px;
  min-width: 0;
}
.mail__from {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: var(--text-sm);
  line-height: 20px;
  color: var(--fg-muted);
}
.mail__time {
  flex: none;
  font-size: var(--text-xs);
  line-height: 20px;
  font-variant-numeric: tabular-nums;
  color: var(--fg-subtle);
}
.mail__subject {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: var(--text-base);
  font-weight: 500;
  line-height: 20px;
  color: var(--fg);
}
.mail__site {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: var(--text-sm);
  line-height: 20px;
  color: var(--fg-muted);
}
.mail__tags {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 8px;
  margin-top: 8px;
  min-width: 0;
}
.mail__status {
  margin-right: 4px;
  font-size: var(--text-sm);
}

/* ── Detail ───────────────────────────────── */
.detail {
  scroll-margin-top: calc(var(--header-h) + var(--tabs-h) + 16px);
}
.detail__subject {
  font-size: var(--text-md);
  font-weight: 600;
  line-height: 24px;
  letter-spacing: -0.01em;
  color: var(--fg);
  text-wrap: balance;
}
.detail__subject:focus-visible {
  border-radius: var(--radius-sm);
}
.detail__from {
  margin-top: 2px;
  font-size: var(--text-sm);
  line-height: 20px;
  color: var(--fg-muted);
  overflow-wrap: anywhere;
}
.detail__meta {
  font-size: var(--text-sm);
  line-height: 20px;
  color: var(--fg-muted);
}

.detail__body {
  display: flex;
  flex-direction: column;
  gap: 24px;
  padding-top: 4px;
}

.block {
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-width: 0;
}
.block__head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 12px;
}
.block__note {
  font-size: var(--text-sm);
  line-height: 20px;
  color: var(--fg-muted);
}
.block__title {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 12px;
  font-size: var(--text-sm);
  font-weight: 500;
  line-height: 20px;
  color: var(--fg);
}
.block__status {
  font-weight: 400;
  color: var(--fg-muted);
}
.block__foot {
  font-size: var(--text-sm);
  line-height: 20px;
}

.text-box {
  padding: 12px 16px;
  background: var(--bg-subtle);
  border: 1px solid var(--border);
  border-radius: var(--radius);
  font-size: var(--text-base);
  line-height: 22px;
  color: var(--fg);
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.text-box--draft {
  background: var(--bg);
  border-style: dashed;
  border-color: var(--border-strong);
}

.no-reply {
  font-size: var(--text-sm);
  line-height: 20px;
  color: var(--fg-subtle);
}

/* Blocked actions */
.blocked {
  border: 1px solid var(--border);
  border-radius: var(--radius);
  overflow: hidden;
}
.blocked__title {
  padding: 8px 16px;
  background: var(--bg-subtle);
  border-bottom: 1px solid var(--border);
  font-size: var(--text-sm);
  font-weight: 500;
  line-height: 20px;
  color: var(--fg-muted);
}
.blocked > :deep(.empty) {
  padding: 12px 16px;
}
.blocked__list {
  margin: 0;
  padding: 0;
  list-style: none;
}
.blocked__item {
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 12px 16px;
}
.blocked__item + .blocked__item {
  border-top: 1px solid var(--border);
}
.blocked__row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 8px;
  font-size: var(--text-sm);
  line-height: 20px;
}
.blocked__tool {
  font-size: var(--text-xs);
  color: var(--fg);
}
.blocked__exec {
  font-weight: 500;
  color: var(--fg);
}
.blocked__time {
  margin-left: auto;
  font-family: var(--font-mono);
  font-size: var(--text-xs);
  font-variant-numeric: tabular-nums;
  color: var(--fg-subtle);
}
.blocked__detail {
  font-size: var(--text-sm);
  line-height: 20px;
  color: var(--fg-muted);
  overflow-wrap: anywhere;
}
</style>
