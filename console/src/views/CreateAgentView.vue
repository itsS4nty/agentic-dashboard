<script setup lang="ts">
/**
 * Create agent: a person describes the agent (what it does, connections, context, model and
 * budget) and the creator agent (AI) writes the manifest, prompt and tools on an
 * `agent/<id>` branch of this repository and opens a PR. Below, the follow-up of each request.
 * When a merged PR activates an agent, agents, policies and projects are reloaded.
 */
import { computed, nextTick, onMounted, ref, watch } from 'vue';
import { api } from '../api.ts';
import { live } from '../live.ts';
import { catalog, loadAgents, loadPolicies } from '../components/catalog.ts';
import { Button, PageHeader, StatusDot } from '../ui/index.ts';
import AgentForm from './agents/AgentForm.vue';
import AgentProposals from './agents/AgentProposals.vue';
import { PLATFORM_PROJECT } from './agents/presentation.ts';
import CaseLink from './project/CaseLink.vue';
import type { AgentRequestCreated, PlatformSnapshot } from './project/types.ts';
import { useProjectSnapshot } from './project/useProjectSnapshot.ts';

onMounted(() => {
  void loadAgents();
});

const platform = useProjectSnapshot<PlatformSnapshot>(PLATFORM_PROJECT);

const creating = ref(true);
const created = ref<AgentRequestCreated | null>(null);
const focusRequest = ref<string | null>(null);
const confirmation = ref<HTMLElement | null>(null);

/** Identifiers a new agent cannot repeat: agents, projects and requests in progress. */
const reservedIds = computed(() => {
  const ids = new Set<string>([PLATFORM_PROJECT]);
  for (const agent of catalog.agents) {
    ids.add(agent.id);
    ids.add(agent.project);
  }
  for (const project of live.status?.projects ?? []) ids.add(project.id);
  for (const request of platform.data.value?.requests ?? []) {
    if (request.agentId && request.status !== 'closed' && request.status !== 'failed') ids.add(request.agentId);
  }
  return [...ids];
});

function openForm() {
  created.value = null;
  creating.value = true;
}

async function onCreated(result: AgentRequestCreated) {
  creating.value = false;
  created.value = result;
  focusRequest.value = result.requestId;
  void platform.reload();
  await nextTick();
  confirmation.value?.focus();
}

/** Signature of what has been merged and activated: if it changes, manifests, policies and projects are reloaded. */
const activationSignature = computed(() => {
  const snapshot = platform.data.value;
  if (!snapshot) return null;
  return [
    ...snapshot.prs.filter((p) => p.status === 'merged').map((p) => `${p.id}:${p.activation?.state ?? ''}`),
    ...snapshot.requests.filter((r) => r.status === 'merged' || r.status === 'active').map((r) => `${r.id}:${r.status}`),
  ]
    .sort()
    .join('|');
});

let seenSignature: string | null = null;
watch(activationSignature, (signature) => {
  if (signature === null) return;
  const changed = seenSignature === null ? signature !== '' : signature !== seenSignature;
  seenSignature = signature;
  if (!changed) return;
  void loadAgents(true);
  void loadPolicies(true);
  api
    .status()
    .then((status) => (live.status = status))
    .catch(() => undefined);
});
</script>

<template>
  <div class="page">
    <PageHeader
      title="Create agent"
      description="Describe the agent. The AI writes the code and opens a PR in this repository; a person approves merging it."
    >
      <template v-if="!creating" #actions>
        <Button variant="primary" @click="openForm">New agent</Button>
      </template>
    </PageHeader>

    <AgentForm v-if="creating" :reserved-ids="reservedIds" @cancel="creating = false" @created="onCreated" />

    <div v-else-if="created" ref="confirmation" class="created" role="status" tabindex="-1">
      <p class="created__text">
        <StatusDot status="success" label="Request sent." />
        <span class="created__message">{{ created.message }}</span>
      </p>
      <div class="created__actions">
        <CaseLink :case-id="created.caseId" label="View case" />
        <Button variant="ghost" size="sm" @click="created = null">Close</Button>
      </div>
    </div>

    <AgentProposals
      :snapshot="platform.data.value"
      :loading="platform.loading.value"
      :error="platform.error.value"
      :focus="focusRequest"
    />
  </div>
</template>

<style scoped>
.page {
  display: flex;
  flex-direction: column;
  gap: 24px;
}
.created {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px 16px;
  padding: 10px 12px 10px 16px;
  background: var(--bg-subtle);
  border: 1px solid var(--border);
  border-radius: var(--radius-lg);
  font-size: var(--text-sm);
  line-height: 20px;
  animation: fade-in 150ms var(--ease);
}
.created:focus-visible {
  outline: 2px solid var(--focus);
  outline-offset: 2px;
}
.created__text {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 8px;
  min-width: 0;
  font-weight: 500;
}
.created__message {
  font-weight: 400;
  color: var(--fg-muted);
  overflow-wrap: anywhere;
}
.created__actions {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-left: auto;
}
</style>
