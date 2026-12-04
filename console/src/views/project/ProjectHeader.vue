<script setup lang="ts">
/**
 * Header of the project views on top of `ui/PageHeader`: `title`, `description` and an `aside` slot
 * (on the right). API kept: `eyebrow` is accepted but not rendered.
 */
import PageHeader from '../../ui/PageHeader.vue';

defineProps<{ eyebrow?: string; title: string; description: string }>();
</script>

<template>
  <PageHeader :title="title" :description="description">
    <template v-if="$slots.aside" #actions><slot name="aside" /></template>
  </PageHeader>
</template>
