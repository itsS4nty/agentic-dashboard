<script setup lang="ts">
/**
 * Invoices (docs/DESIGN.md § 6). Review figures (rules versus AI), table of findings
 * with their layer, impact, status and case, and table of the batch's invoices.
 */
import { computed, ref } from 'vue';
import Badge from '../ui/Badge.vue';
import Card from '../ui/Card.vue';
import PageHeader from '../ui/PageHeader.vue';
import SegmentedControl from '../ui/SegmentedControl.vue';
import Stat from '../ui/Stat.vue';
import StatGrid from '../ui/StatGrid.vue';
import StatusDot from '../ui/StatusDot.vue';
import type { BadgeVariant, SegmentedOption, Status } from '../ui/types.ts';
import CaseLink from './project/CaseLink.vue';
import EmptyState from './project/EmptyState.vue';
import LoadState from './project/LoadState.vue';
import { fmtDate, fmtEur, fmtEurSigned, fmtUsd, plural } from './project/format.ts';
import type {
  InvoicesSnapshot,
  InvoicesStats,
  Finding,
  FindingLayer,
  FindingStatus,
  InvoiceRow,
  InvoiceStatus,
} from './project/types.ts';
import { useProjectSnapshot } from './project/useProjectSnapshot.ts';

const { data, loading, error } = useProjectSnapshot<InvoicesSnapshot>('invoices');

const LAYER: Record<FindingLayer, { label: string; variant: BadgeVariant }> = {
  rule: { label: 'Rule', variant: 'neutral' },
  llm: { label: 'AI', variant: 'inverted' },
};

const FINDING_STATUS: Record<FindingStatus, { label: string; status: Status }> = {
  open: { label: 'Open', status: 'neutral' },
  corrected: { label: 'Corrected', status: 'success' },
  dismissed: { label: 'Dismissed', status: 'neutral' },
};

const INVOICE_STATUS: Record<InvoiceStatus, { label: string; variant: BadgeVariant }> = {
  draft: { label: 'Draft', variant: 'outline' },
  issued: { label: 'Issued', variant: 'neutral' },
};

const EMPTY_STATS: InvoicesStats = {
  invoicesChecked: 0,
  ruleFindings: 0,
  llmFindings: 0,
  ruleCostUsd: 0,
  llmCostUsd: 0,
};

const stats = computed(() => data.value?.stats ?? EMPTY_STATS);
const findings = computed(() => data.value?.findings ?? []);
const invoices = computed(() =>
  [...(data.value?.invoices ?? [])].sort((a, b) => a.number.localeCompare(b.number, 'en', { numeric: true })),
);
const invoiceById = computed(() => new Map<string, InvoiceRow>(invoices.value.map((inv) => [inv.id, inv])));

const byLayer = (layer: FindingLayer) => findings.value.filter((f) => f.layer === layer);
const impactOf = (list: Finding[]) => list.reduce((sum, f) => sum + f.amountImpact, 0);

const ruleImpact = computed(() => impactOf(byLayer('rule')));
const llmImpact = computed(() => impactOf(byLayer('llm')));
const totalImpact = computed(() => impactOf(findings.value));
const costPerRuleFinding = computed(() =>
  stats.value.ruleFindings > 0 ? stats.value.ruleCostUsd / stats.value.ruleFindings : 0,
);
const costPerLlmFinding = computed(() =>
  stats.value.llmFindings > 0 ? stats.value.llmCostUsd / stats.value.llmFindings : 0,
);

const reviewed = computed(() => stats.value.invoicesChecked > 0 || findings.value.length > 0);
const openFindings = computed(() => findings.value.filter((f) => f.status === 'open').length);
const invoicesWithFindings = computed(() => invoices.value.filter((inv) => inv.findings > 0));

// ── Findings ────────────────────────────────

type LayerFilter = 'all' | FindingLayer;
const layerFilter = ref<LayerFilter>('all');

const layerOptions = computed<SegmentedOption<LayerFilter>[]>(() => [
  { value: 'all', label: `All ${findings.value.length}` },
  { value: 'rule', label: `Rules ${byLayer('rule').length}` },
  { value: 'llm', label: `AI ${byLayer('llm').length}` },
]);

const visibleFindings = computed(() =>
  findings.value
    .filter((f) => layerFilter.value === 'all' || f.layer === layerFilter.value)
    .sort(
      (a, b) =>
        a.invoiceNumber.localeCompare(b.invoiceNumber, 'en', { numeric: true }) ||
        (a.layer === b.layer ? 0 : a.layer === 'rule' ? -1 : 1),
    ),
);

const visibleImpact = computed(() => impactOf(visibleFindings.value));

// ── Invoices ────────────────────────────────

type InvoiceFilter = 'all' | 'findings';
const invoiceFilter = ref<InvoiceFilter>('all');

const invoiceOptions = computed<SegmentedOption<InvoiceFilter>[]>(() => [
  { value: 'all', label: `All ${invoices.value.length}` },
  { value: 'findings', label: `With findings ${invoicesWithFindings.value.length}` },
]);

const visibleInvoices = computed(() =>
  invoiceFilter.value === 'findings' ? invoicesWithFindings.value : invoices.value,
);
</script>

<template>
  <section class="invoices-view">
    <PageHeader
      title="Invoice review"
      description="Rules check every invoice at no cost; AI only looks at what needs judgement."
    />

    <LoadState :loading="loading" :error="error" :has-data="!!data" what="the invoices" />

    <template v-if="data">
      <EmptyState
        v-if="!reviewed"
        title="No batch has been reviewed yet."
        :scenarios="['Review the September invoice batch']"
        hint="Rules go first; anything doubtful goes to the billing agent."
      />

      <template v-else>
        <StatGrid :columns="4" label="Review result">
          <Stat
            label="Invoices reviewed"
            :value="stats.invoicesChecked"
            :hint="`${invoicesWithFindings.length} with findings`"
          />
          <Stat
            label="Findings by rules"
            :value="stats.ruleFindings"
            :hint="`Cost ${fmtUsd(stats.ruleCostUsd)} · ${fmtEur(ruleImpact)}`"
            :title="`Cost per finding: ${fmtUsd(costPerRuleFinding)}`"
          />
          <Stat
            label="Findings by AI"
            :value="stats.llmFindings"
            :hint="`Cost ${fmtUsd(stats.llmCostUsd)} · ${fmtEur(llmImpact)}`"
            :title="`Cost per finding: ${fmtUsd(costPerLlmFinding)}`"
          />
          <Stat
            label="Impact detected"
            :value="fmtEur(totalImpact)"
            :hint="plural(openFindings, 'open finding', 'open findings')"
          />
        </StatGrid>

        <Card title="Findings" :padded="false">
          <template #actions>
            <SegmentedControl
              v-model="layerFilter"
              :options="layerOptions"
              size="sm"
              aria-label="Filter findings by layer"
            />
          </template>

          <div class="scroll" role="region" aria-label="Findings table" tabindex="0">
            <table class="table findings">
              <thead>
                <tr>
                  <th scope="col">Invoice</th>
                  <th scope="col">Layer</th>
                  <th scope="col">Finding</th>
                  <th scope="col" class="num">Impact</th>
                  <th scope="col">Status</th>
                  <th scope="col">Case</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="f in visibleFindings" :key="f.id">
                  <td class="cell-invoice">
                    <span class="invoice-number">{{ f.invoiceNumber }}</span>
                    <span v-if="invoiceById.get(f.invoiceId)" class="cell-sub">
                      {{ invoiceById.get(f.invoiceId)?.clientName }}
                    </span>
                  </td>
                  <td>
                    <Badge :variant="LAYER[f.layer].variant" :label="LAYER[f.layer].label" />
                  </td>
                  <td class="cell-finding">
                    <span class="finding-title">{{ f.title }}</span>
                    <span class="finding-detail" :title="f.detail">{{ f.detail }}</span>
                    <span class="sr-only">Check {{ f.check }}</span>
                  </td>
                  <td class="num nowrap">{{ fmtEurSigned(f.amountImpact) }}</td>
                  <td class="nowrap">
                    <StatusDot
                      :status="FINDING_STATUS[f.status]?.status ?? 'neutral'"
                      :label="FINDING_STATUS[f.status]?.label ?? f.status"
                      :muted="f.status === 'dismissed'"
                    />
                  </td>
                  <td class="nowrap"><CaseLink :case-id="f.caseId" /></td>
                </tr>
                <tr v-if="!visibleFindings.length">
                  <td colspan="6" class="cell-empty">There are no findings in this layer.</td>
                </tr>
              </tbody>
              <tfoot v-if="visibleFindings.length">
                <tr>
                  <th scope="row" colspan="3">Impact</th>
                  <td class="num nowrap">{{ fmtEur(visibleImpact) }}</td>
                  <td colspan="2"></td>
                </tr>
              </tfoot>
            </table>
          </div>
        </Card>
      </template>

      <Card v-if="invoices.length" title="Invoices" :padded="false">
        <template #actions>
          <SegmentedControl
            v-if="reviewed"
            v-model="invoiceFilter"
            :options="invoiceOptions"
            size="sm"
            aria-label="Filter invoices"
          />
          <span v-else class="count">{{ plural(invoices.length, 'invoice', 'invoices') }}</span>
        </template>

        <div class="scroll" role="region" aria-label="Table of the batch's invoices" tabindex="0">
          <table class="table invoices">
            <thead>
              <tr>
                <th scope="col">Number</th>
                <th scope="col">Customer</th>
                <th scope="col">Date</th>
                <th scope="col">Status</th>
                <th scope="col" class="num">Total</th>
                <th scope="col" class="num">Findings</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="inv in visibleInvoices" :key="inv.id">
                <td class="nowrap"><span class="invoice-number">{{ inv.number }}</span></td>
                <td>{{ inv.clientName }}</td>
                <td class="nowrap tabular">{{ fmtDate(inv.date) }}</td>
                <td>
                  <Badge
                    :variant="INVOICE_STATUS[inv.status]?.variant ?? 'neutral'"
                    :label="INVOICE_STATUS[inv.status]?.label ?? inv.status"
                  />
                </td>
                <td class="num nowrap">{{ fmtEur(inv.total) }}</td>
                <td class="num">
                  <span :class="inv.findings > 0 ? 'findings-count' : 'findings-none'">{{ inv.findings }}</span>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </Card>
    </template>
  </section>
</template>

<style scoped>
.invoices-view {
  display: flex;
  flex-direction: column;
  gap: 24px;
  min-width: 0;
}

.count {
  font-size: var(--text-sm);
  line-height: 20px;
  font-variant-numeric: tabular-nums;
  color: var(--fg-subtle);
}

/* ── Tables ───────────────────────────────── */
.scroll {
  overflow-x: auto;
}
.scroll:focus-visible {
  outline-offset: -2px;
}
.findings {
  min-width: 800px;
}
/* Multi-line rows: everything aligned with the first line (invoice, layer, title, amount…). */
.findings tbody td {
  vertical-align: top;
  line-height: 20px;
}
.invoices {
  min-width: 640px;
}
.nowrap {
  white-space: nowrap;
}
.tabular {
  font-variant-numeric: tabular-nums;
}

.invoice-number {
  font-family: var(--font-mono);
  font-size: var(--text-xs);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.cell-invoice {
  white-space: nowrap;
}
.cell-invoice,
.cell-finding {
  line-height: 20px;
}
.cell-invoice .invoice-number,
.cell-sub,
.finding-title {
  display: block;
}
.cell-sub {
  font-size: var(--text-xs);
  line-height: 16px;
  color: var(--fg-subtle);
}

.cell-finding {
  width: 100%;
  min-width: 280px;
}
.finding-title {
  font-weight: 500;
  color: var(--fg);
}
.finding-detail {
  display: -webkit-box;
  max-width: 80ch;
  margin-top: 2px;
  overflow: hidden;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  line-clamp: 2;
  font-size: var(--text-xs);
  line-height: 16px;
  color: var(--fg-muted);
}

.cell-empty {
  padding-block: 24px;
  text-align: center;
  color: var(--fg-muted);
}

table.table tfoot th,
table.table tfoot td {
  padding: 11px 12px;
  border-top: 1px solid var(--border);
  background: var(--bg-subtle);
  font-weight: 600;
  text-align: left;
  color: var(--fg);
}
table.table tfoot td.num {
  text-align: right;
}

.findings-count {
  font-weight: 600;
  color: var(--fg);
}
.findings-none {
  color: var(--fg-subtle);
}
</style>
