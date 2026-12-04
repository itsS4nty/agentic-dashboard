<script setup lang="ts">
/**
 * 8px status dot with text. `status`: success · warning · danger · neutral (default) ·
 * pending (gentle pulse; still with reduced motion). Text via `label` or slot. With no visible text,
 * the dot is announced with `label` or with the name of the status.
 */
import { computed, useSlots } from 'vue';
import type { Status } from './types.ts';

const props = withDefaults(defineProps<{ status?: Status; label?: string; muted?: boolean }>(), {
  status: 'neutral',
  label: undefined,
  muted: false,
});

const slots = useSlots();

const FALLBACK: Record<Status, string> = {
  success: 'OK',
  warning: 'Needs attention',
  danger: 'Error',
  neutral: 'No activity',
  pending: 'In progress',
};

const hasText = computed(() => !!props.label || !!slots.default);
</script>

<template>
  <span class="status" :class="[`status--${status}`, { 'status--muted': muted }]">
    <span
      class="status__dot"
      :role="hasText ? undefined : 'img'"
      :aria-hidden="hasText ? 'true' : undefined"
      :aria-label="hasText ? undefined : FALLBACK[status]"
    ></span>
    <span v-if="hasText" class="status__label"><slot>{{ label }}</slot></span>
  </span>
</template>

<style scoped>
.status {
  display: inline-flex;
  align-items: flex-start;
  gap: 8px;
  min-width: 0;
  color: var(--fg);
  font-size: inherit;
  line-height: 20px;
  vertical-align: middle;
}
.status--muted {
  color: var(--fg-muted);
}
.status__dot {
  flex: none;
  width: 8px;
  height: 8px;
  margin-top: 6px;
  border-radius: 50%;
  background: var(--fg-subtle);
}
.status__label {
  min-width: 0;
  overflow-wrap: anywhere;
}

.status--success .status__dot {
  background: var(--success);
}
.status--warning .status__dot {
  background: var(--warning);
}
.status--danger .status__dot {
  background: var(--danger);
}
.status--neutral .status__dot {
  background: var(--fg-subtle);
}
.status--pending .status__dot {
  background: var(--fg);
}
@media (prefers-reduced-motion: no-preference) {
  .status--pending .status__dot {
    animation: pulse-dot 1.6s ease-in-out infinite;
  }
}
</style>
