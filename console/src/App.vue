<script setup lang="ts">
import { computed, defineAsyncComponent, onBeforeUnmount, onMounted, ref, watch, type Component } from 'vue';
import { api } from './api.ts';
import { live, pendingApprovals } from './live.ts';
import { loadAgents, loadPolicies } from './components/catalog.ts';
import DemoDirector from './components/DemoDirector.vue';
import { errorMessage } from './components/format.ts';
import Badge from './ui/Badge.vue';
import Button from './ui/Button.vue';
import StatusDot from './ui/StatusDot.vue';
import Tabs from './ui/Tabs.vue';
import ThemeSwitcher from './ui/ThemeSwitcher.vue';
import type { TabItem } from './ui/types.ts';
import AgentsView from './views/AgentsView.vue';
import ApprovalsView from './views/ApprovalsView.vue';
import CasesView from './views/CasesView.vue';
import CodeView from './views/CodeView.vue';
import CreateAgentView from './views/CreateAgentView.vue';
import DevicesView from './views/DevicesView.vue';
import DialView from './views/DialView.vue';
import InvoicesView from './views/InvoicesView.vue';
import OverviewView from './views/OverviewView.vue';
import SupportView from './views/SupportView.vue';


/** Hidden route with all the base components, for visual review. It does not appear in the tabs. */
const Showcase = defineAsyncComponent(() => import('./ui/Showcase.vue'));

type TabId = 'overview' | 'devices' | 'code' | 'invoices' | 'support' | 'cases' | 'approvals' | 'dial' | 'agents' | 'create';
type RouteId = TabId | 'showcase';

interface Tab {
  id: TabId;
  label: string;
  component: Component;
}

const TABS: Tab[] = [
  { id: 'overview', label: 'Overview', component: OverviewView },
  { id: 'devices', label: 'Devices', component: DevicesView },
  { id: 'code', label: 'Code', component: CodeView },
  { id: 'invoices', label: 'Invoices', component: InvoicesView },
  { id: 'support', label: 'Support', component: SupportView },
  { id: 'cases', label: 'Cases', component: CasesView },
  { id: 'approvals', label: 'Approvals', component: ApprovalsView },
  { id: 'dial', label: 'The dial', component: DialView },
  { id: 'agents', label: 'Agents', component: AgentsView },
  { id: 'create', label: 'Create agent', component: CreateAgentView },
];

// ── Navigation with location.hash ───────────────────────
function parseHash(): { tab: RouteId; caseId: string | null } {
  const raw = location.hash.replace(/^#\/?/, '');
  const [first, ...rest] = raw.split('/');
  if (first === 'showcase') return { tab: 'showcase', caseId: null };
  const tab = TABS.find((t) => t.id === first)?.id ?? 'overview';
  const caseId = tab === 'cases' && rest.length ? decodeURIComponent(rest.join('/')) : null;
  return { tab, caseId };
}

const initial = parseHash();
const tab = ref<RouteId>(initial.tab);
const caseId = ref<string | null>(initial.caseId);
const lastCaseId = ref<string | null>(initial.caseId);

function hashFor(target: string): string {
  if (target === 'cases' && lastCaseId.value) return `#cases/${encodeURIComponent(lastCaseId.value)}`;
  return `#${target}`;
}

watch([tab, caseId], ([currentTab, currentCase]) => {
  const next = currentTab === 'cases' && currentCase ? `#cases/${encodeURIComponent(currentCase)}` : `#${currentTab}`;
  if (location.hash !== next) location.hash = next;
});

function onHashChange() {
  const parsed = parseHash();
  tab.value = parsed.tab;
  caseId.value = parsed.caseId;
  if (parsed.caseId) lastCaseId.value = parsed.caseId;
}

function selectCase(id: string | null) {
  caseId.value = id;
  lastCaseId.value = id;
}

function onOpenCase(event: Event) {
  const id = (event as CustomEvent<unknown>).detail;
  if (typeof id !== 'string' || !id) return;
  selectCase(id);
  tab.value = 'cases';
  window.scrollTo({ top: 0 });
}

const currentTab = computed(() => TABS.find((t) => t.id === tab.value) ?? TABS[0]);
const pendingCount = computed(() => pendingApprovals().length);

const tabItems = computed<TabItem[]>(() =>
  TABS.map((t) => ({
    id: t.id,
    label: t.label,
    count: t.id === 'approvals' && pendingCount.value > 0 ? pendingCount.value : undefined,
  })),
);

// ── Window width ────────────────────────────────────────
function useMedia(query: string) {
  const list = window.matchMedia(query);
  const matches = ref(list.matches);
  const update = (event: MediaQueryListEvent) => (matches.value = event.matches);
  list.addEventListener('change', update);
  onBeforeUnmount(() => list.removeEventListener('change', update));
  return matches;
}
/** From 1200px the director docks on the right; below that it overlays the content. */
const wide = useMedia('(min-width: 1200px)');
const narrow = useMedia('(max-width: 639px)');
/** Below 768px the theme selector collapses to a single button so the header fits. */
const compactHeader = useMedia('(max-width: 767px)');

// ── Demo director ───────────────────────────────────────
const DIRECTOR_KEY = 'console.director';
function readDirectorPref(): boolean {
  try {
    const stored = localStorage.getItem(DIRECTOR_KEY);
    if (stored !== null) return stored === '1';
  } catch {
    /* storage not available */
  }
  return window.innerWidth >= 1280;
}
const directorOpen = ref(readDirectorPref());
watch(directorOpen, (open) => {
  try {
    localStorage.setItem(DIRECTOR_KEY, open ? '1' : '0');
  } catch {
    /* storage not available */
  }
});
const directorDocked = computed(() => directorOpen.value && wide.value);

/** Scenario to move focus to when an empty state opens the director. */
const directorFocus = ref<{ title: string; seq: number } | null>(null);
function onOpenDirector(event: Event) {
  const scenario = (event as CustomEvent<unknown>).detail;
  directorOpen.value = true;
  if (typeof scenario === 'string' && scenario) {
    directorFocus.value = { title: scenario, seq: (directorFocus.value?.seq ?? 0) + 1 };
  }
}

/** When overlaid (below 1200px), Escape collapses the director and returns focus to its button. */
function onKeydown(event: KeyboardEvent) {
  if (event.key !== 'Escape' || !directorOpen.value || wide.value || event.defaultPrevented) return;
  directorOpen.value = false;
  document.getElementById('director-toggle')?.focus();
}

// ── Demo reset ──────────────────────────────────────────
const resetState = ref<'idle' | 'confirm' | 'busy'>('idle');
const flash = ref('');
const flashFailed = ref(false);
let resetTimer: ReturnType<typeof setTimeout> | undefined;
let flashTimer: ReturnType<typeof setTimeout> | undefined;

async function onReset() {
  if (resetState.value === 'idle') {
    resetState.value = 'confirm';
    clearTimeout(resetTimer);
    resetTimer = setTimeout(() => {
      if (resetState.value === 'confirm') resetState.value = 'idle';
    }, 4000);
    return;
  }
  if (resetState.value !== 'confirm') return;
  clearTimeout(resetTimer);
  resetState.value = 'busy';
  flash.value = '';
  try {
    await api.reset();
    selectCase(null);
    flashFailed.value = false;
    flash.value = 'Demo reset: state, policies and projects are back to the starting point.';
  } catch (err) {
    flashFailed.value = true;
    flash.value = `The demo could not be reset: ${errorMessage(err)}`;
  } finally {
    resetState.value = 'idle';
    clearTimeout(flashTimer);
    flashTimer = setTimeout(() => (flash.value = ''), 5000);
  }
}

const resetLabel = computed(() => (resetState.value === 'confirm' ? 'Confirm reset' : 'Reset demo'));

// ── AI mode ─────────────────────────────────────────────
const aiMode = computed(() => {
  const s = live.status;
  if (!s) return { variant: 'neutral' as const, text: 'Connecting…', title: 'Waiting for the server' };
  const title = `${s.providerLabel} · reasoning: ${s.models.reasoning} · fast: ${s.models.fast}`;
  if (s.provider === 'mock') return { variant: 'neutral' as const, text: 'Simulated', title };
  return { variant: 'outline' as const, text: `Real AI · ${s.models.reasoning}`, title };
});

watch(
  pendingCount,
  (count) => {
    document.title = count ? `(${count}) Agent console` : 'Agent console';
  },
  { immediate: true },
);

onMounted(() => {
  window.addEventListener('hashchange', onHashChange);
  window.addEventListener('open-case', onOpenCase);
  window.addEventListener('open-director', onOpenDirector);
  window.addEventListener('keydown', onKeydown);
  void loadPolicies();
  void loadAgents();
});
onBeforeUnmount(() => {
  window.removeEventListener('hashchange', onHashChange);
  window.removeEventListener('open-case', onOpenCase);
  window.removeEventListener('open-director', onOpenDirector);
  window.removeEventListener('keydown', onKeydown);
  clearTimeout(resetTimer);
  clearTimeout(flashTimer);
});
</script>

<template>
  <div class="app">
    <a class="skip-link" href="#content">Skip to content</a>

    <header class="topbar">
      <a class="brand" href="#overview" aria-label="Agent console · Demo">
        <span class="brand__mark" aria-hidden="true"></span>
        <span class="brand__name">Agent console</span>
        <span class="brand__sep" aria-hidden="true">/</span>
        <span class="brand__env">Demo</span>
      </a>

      <div class="topbar__actions">
        <StatusDot
          class="connection"
          role="status"
          :status="live.connected ? 'success' : 'danger'"
          :label="live.connected ? 'Live' : 'Offline'"
          muted
        />
        <Badge class="ai-mode" :variant="aiMode.variant" :title="aiMode.title">{{ aiMode.text }}</Badge>
        <ThemeSwitcher class="theme" :compact="compactHeader" />
        <Button
          id="director-toggle"
          :size="narrow ? 'sm' : 'md'"
          :aria-pressed="directorOpen"
          aria-controls="director-panel"
          @click="directorOpen = !directorOpen"
        >
          Demo director
        </Button>
        <Button
          class="reset"
          :size="narrow ? 'sm' : 'md'"
          :variant="resetState === 'confirm' ? 'danger' : 'secondary'"
          :loading="resetState === 'busy'"
          @click="onReset"
        >
          {{ resetLabel }}
        </Button>
      </div>
    </header>

    <div class="shell" :class="{ 'shell--docked': directorDocked }">
      <div class="tabs-bar">
        <div class="container">
          <Tabs class="tabs-bar__tabs" :items="tabItems" :model-value="tab" :href-for="hashFor" aria-label="Sections" />
        </div>
      </div>

      <main id="content" class="main" tabindex="-1">
        <div class="container">
          <Showcase v-if="tab === 'showcase'" />
          <CasesView v-else-if="tab === 'cases'" :case-id="caseId" @select="selectCase" />
          <component :is="currentTab.component" v-else :key="tab" />
        </div>
      </main>
    </div>

    <DemoDirector
      v-if="directorOpen"
      id="director-panel"
      class="panel"
      :class="directorDocked ? 'panel--docked' : 'panel--overlay'"
      :focus="directorFocus"
      @close="directorOpen = false"
    />

    <div v-if="flash" class="toast" role="status">
      <StatusDot :status="flashFailed ? 'danger' : 'success'" :label="flash" />
    </div>
  </div>
</template>

<style scoped>
.app {
  min-height: 100vh;
  background: var(--bg);
}

.skip-link {
  position: absolute;
  z-index: 100;
  top: 12px;
  left: 12px;
  padding: 6px 12px;
  background: var(--primary);
  color: var(--primary-fg);
  border-radius: var(--radius);
  font-size: var(--text-sm);
  font-weight: 500;
  text-decoration: none;
  transform: translateY(-200%);
}
.skip-link:focus {
  transform: none;
}

/* ── Header ────────────────────────────────── */
.topbar {
  position: sticky;
  top: 0;
  z-index: 40;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  height: var(--header-h);
  padding: 0 24px;
  background: var(--bg);
  border-bottom: 1px solid var(--border);
}

.brand {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  border-radius: var(--radius-sm);
  color: var(--fg);
  font-size: var(--text-base);
  line-height: 20px;
  text-decoration: none;
  white-space: nowrap;
}
.brand__mark {
  flex: none;
  width: 18px;
  height: 18px;
  background: var(--fg);
  border-radius: var(--radius-sm);
}
.brand__name {
  font-weight: 600;
  letter-spacing: -0.01em;
}
.brand__sep {
  color: var(--border-strong);
  font-size: var(--text-md);
}
.brand__env {
  color: var(--fg-muted);
}

.topbar__actions {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}
.connection {
  margin-right: 8px;
  font-size: var(--text-sm);
  white-space: nowrap;
}
.ai-mode {
  max-width: 240px;
  margin-right: 8px;
}
.theme {
  margin-right: 8px;
}
/* Width of “Confirm reset”: changing the text does not move the rest of the header. */
.reset {
  min-width: 144px;
}

/* ── Tabs and content ──────────────────────── */
.shell {
  min-width: 0;
}
.shell--docked {
  margin-right: 360px;
}

/* 1200px of content plus a 32px margin on each side. */
.container {
  width: 100%;
  max-width: 1264px;
  margin: 0 auto;
  padding: 0 32px;
}

.tabs-bar {
  position: sticky;
  top: var(--header-h);
  z-index: 30;
  height: var(--tabs-h);
  background: var(--bg);
  border-bottom: 1px solid var(--border);
}
.tabs-bar .container {
  height: 100%;
}
.tabs-bar__tabs {
  height: 100%;
}

.main {
  padding: 32px 0 80px;
  outline: none;
}

/* ── Director ──────────────────────────────── */
.panel {
  position: fixed;
  z-index: 35;
}
.panel--docked {
  top: var(--header-h);
  right: 0;
  bottom: 0;
  width: 360px;
  border-left: 1px solid var(--border);
}
.panel--overlay {
  z-index: 45;
  top: calc(var(--header-h) + var(--tabs-h) + 8px);
  right: 16px;
  width: min(360px, calc(100vw - 32px));
  max-height: calc(100vh - var(--header-h) - var(--tabs-h) - 24px);
  overflow: hidden;
  border: 1px solid var(--border);
  border-radius: var(--radius-lg);
  box-shadow: var(--shadow-overlay);
}
@media (prefers-reduced-motion: no-preference) {
  .panel--overlay {
    animation: fade-in 160ms var(--ease) both;
  }
}

/* ── Notice after reset ────────────────────── */
.toast {
  position: fixed;
  z-index: 50;
  left: 50%;
  bottom: 24px;
  width: max-content;
  max-width: calc(100vw - 32px);
  padding: 10px 16px;
  background: var(--bg);
  border: 1px solid var(--border);
  border-radius: var(--radius-lg);
  box-shadow: var(--shadow-overlay);
  font-size: var(--text-sm);
  transform: translateX(-50%);
}

/* ── Narrow widths ─────────────────────────── */
@media (max-width: 899px) {
  .ai-mode {
    display: none;
  }
}
/* Below 768px: theme as a single button and connection shown with the dot only (the text is kept for screen readers). */
@media (max-width: 767px) {
  .connection {
    margin-right: 4px;
  }
  .theme {
    margin-right: 0;
  }
  .connection :deep(.status__dot) {
    margin-top: 0;
  }
  .connection :deep(.status__label) {
    position: absolute;
    width: 1px;
    height: 1px;
    margin: -1px;
    overflow: hidden;
    clip: rect(0 0 0 0);
    white-space: nowrap;
  }
}
@media (max-width: 639px) {
  .topbar {
    gap: 8px;
    padding: 0 16px;
  }
  .topbar__actions {
    gap: 6px;
  }
  .brand__name,
  .brand__sep,
  .brand__env {
    display: none;
  }
  .connection {
    margin-right: 0;
  }
  .reset {
    min-width: 132px;
  }
  .container {
    padding: 0 16px;
  }
  .main {
    padding: 24px 0 64px;
  }
  .panel--overlay {
    right: 8px;
    width: calc(100vw - 16px);
  }
}
/* It does not fit on the narrowest phones: the saved theme or the system one applies. */
@media (max-width: 370px) {
  .theme {
    display: none;
  }
}
</style>
