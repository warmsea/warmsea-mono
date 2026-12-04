<script setup lang="ts">
defineProps<{
  active?: boolean;
}>();
</script>

<template>
  <svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    :stroke-width="active ? 2 : 1.75"
    stroke-linecap="round"
    stroke-linejoin="round"
    focusable="false"
    data-testid="octo-chat-icon"
  >
    <path d="M4 4h16v12H9l-5 4V4Z" />
  </svg>
</template>
