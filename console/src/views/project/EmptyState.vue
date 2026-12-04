<script setup lang="ts">
/**
 * Empty state of the project views on top of `ui/EmptyState`: the reason, one line of help and
 * one button per scenario that fills it. Each button emits the global `open-director` event
 * (detail = scenario name); App.vue opens the director and moves focus to that scenario.
 * API kept: `title`, `scenarios`, `hint`, `compact`.
 */
import { computed } from 'vue';
import Button from '../../ui/Button.vue';
import UiEmptyState from '../../ui/EmptyState.vue';

const props = defineProps<{ title: string; scenarios: string[]; hint?: string; compact?: boolean }>();

/* As a centred title it has no full stop; in the compact version it is a sentence. */
const title = computed(() => (props.compact ? props.title : props.title.replace(/\.$/, '')));

function openDirector(scenario: string) {
  window.dispatchEvent(new CustomEvent('open-director', { detail: scenario }));
}
</script>

<template>
  <UiEmptyState :title="title" :description="hint" :compact="compact">
    <template v-if="scenarios.length" #action>
      <Button
        v-for="scenario in scenarios"
        :key="scenario"
        size="sm"
        :title="`Open ‘${scenario}’ in the demo director`"
        @click="openDirector(scenario)"
      >
        {{ scenario }}
      </Button>
    </template>
  </UiEmptyState>
</template>
