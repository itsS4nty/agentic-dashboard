<script setup lang="ts">
/** Vertical list with a 1px line joining the markers of its `TimelineItem`s. */
withDefaults(defineProps<{ ariaLabel?: string }>(), { ariaLabel: undefined });
</script>

<template>
  <ol class="timeline" role="list" :aria-label="ariaLabel">
    <slot />
  </ol>
</template>

<style scoped>
.timeline {
  display: flex;
  flex-direction: column;
  min-width: 0;
  margin: 0;
  padding: 0;
  list-style: none;
}
</style>
