<template>
  <svg
    class="pacs-icon"
    :width="size"
    :height="size"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    :stroke-width="strokeWidth"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
    focusable="false"
    v-html="markup"
  />
</template>

<script setup lang="ts">
import { computed } from "vue";
import { PACS_ICONS, type PacsIconName } from "./pacsIcons";

const props = withDefaults(
  defineProps<{
    name: PacsIconName;
    size?: number | string;
    strokeWidth?: number;
  }>(),
  {
    size: 18,
    strokeWidth: 1.5
  }
);

const markup = computed(() => PACS_ICONS[props.name] ?? "");
</script>

<style scoped>
.pacs-icon {
  display: block;
  flex: 0 0 auto;
  overflow: visible;
}
</style>
