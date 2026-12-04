<script setup lang="ts">
/**
 * Initial load and snapshot errors. With earlier data, the error does not cover the view.
 * API kept: `loading`, `error`, `hasData`, `what`.
 */
import StatusDot from '../../ui/StatusDot.vue';

defineProps<{ loading: boolean; error: string | null; hasData: boolean; what: string }>();
</script>

<template>
  <p v-if="!hasData && loading" class="load" role="status">
    <StatusDot status="pending" muted :label="`Loading ${what}…`" />
  </p>
  <div v-else-if="error" class="load-error" role="status">
    <StatusDot status="danger" :label="`Could not load ${what}.`" class="load-error__title" />
    <p class="load-error__detail">
      <span class="mono">{{ error }}</span>
      <template v-if="hasData"> · Showing the last known state.</template>
    </p>
  </div>
</template>

<style scoped>
.load {
  margin: 0;
  font-size: var(--text-sm);
}
.load-error {
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 12px 16px;
  background: var(--bg);
  border: 1px solid var(--border);
  border-left: 2px solid var(--danger);
  border-radius: var(--radius-lg);
  font-size: var(--text-sm);
}
.load-error__title {
  font-weight: 500;
}
.load-error__detail {
  padding-left: 16px;
  line-height: 20px;
  color: var(--fg-muted);
  overflow-wrap: anywhere;
}
</style>
