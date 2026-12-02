<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue';
import { AppBar, type AppBarItem } from '@warmsea/ui-vue';
import type { ChatApiClient } from './api/client.js';
import ChatView from './views/ChatView.vue';

const props = defineProps<{
  apiClient?: ChatApiClient;
}>();

const APP_ITEMS = [
  { id: 'chat', label: 'Chat', href: '#chat' },
] as const satisfies readonly AppBarItem[];

const DEFAULT_APP_ID = APP_ITEMS[0].id;

function resolveAppIdFromHash(hash: string): string {
  const match = APP_ITEMS.find((item) => item.href === hash);
  return match ? match.id : DEFAULT_APP_ID;
}

const activeAppId = ref<string>(
  typeof window !== 'undefined'
    ? resolveAppIdFromHash(window.location.hash)
    : DEFAULT_APP_ID,
);

function syncFromLocation() {
  if (typeof window === 'undefined') return;
  activeAppId.value = resolveAppIdFromHash(window.location.hash);
}

function handleActivate(item: AppBarItem, event: MouseEvent) {
  if (
    event.defaultPrevented ||
    event.button !== 0 ||
    event.metaKey ||
    event.ctrlKey ||
    event.shiftKey ||
    event.altKey
  ) {
    return;
  }
  event.preventDefault();
  activeAppId.value = item.id;
  if (typeof window !== 'undefined' && window.location.hash !== item.href) {
    window.history.replaceState(null, '', item.href);
  }
}

onMounted(() => {
  syncFromLocation();
  window.addEventListener('hashchange', syncFromLocation);
});

onBeforeUnmount(() => {
  window.removeEventListener('hashchange', syncFromLocation);
});
</script>

<template>
  <div class="octo-app-shell">
    <AppBar
      aria-label="Primary"
      :items="APP_ITEMS"
      :active-id="activeAppId"
      @activate="handleActivate"
    >
      <template #icon="{ item, active }">
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          :stroke-width="active ? 2 : 1.75"
          stroke-linecap="round"
          stroke-linejoin="round"
          focusable="false"
        >
          <path v-if="item.id === 'chat'" d="M4 4h16v12H9l-5 4V4Z" />
        </svg>
      </template>
    </AppBar>

    <div class="octo-app-content">
      <ChatView v-if="activeAppId === 'chat'" :api-client="props.apiClient" />
    </div>
  </div>
</template>
