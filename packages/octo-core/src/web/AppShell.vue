<script setup lang="ts">
import { computed, type Component } from 'vue';
import { AppBar, type AppBarItem } from '@warmsea/ui-vue';
import type { AppBarSlotItem } from '@warmsea/octo-core/web';

export interface ResolvedViewEntry {
  readonly id: string;
  readonly title: string;
  readonly keepAliveName: string;
  readonly wrapper: Component;
}

export interface AppShellProps {
  readonly topItems: readonly AppBarSlotItem[];
  readonly bottomItems: readonly AppBarSlotItem[];
  readonly activeAppBarId?: string;
  readonly activeView?: ResolvedViewEntry;
  readonly activeKeepAliveIds: readonly string[];
}

const props = defineProps<AppShellProps>();

const emit = defineEmits<{
  activate: [item: AppBarSlotItem, event: MouseEvent];
}>();

function toAppBarItem(item: AppBarSlotItem): AppBarItem {
  const targetViewId = item.viewId ?? item.id;
  return {
    id: item.id,
    label: item.label,
    href: `/${encodeURIComponent(targetViewId)}`,
  };
}

const mappedTopItems = computed<readonly AppBarItem[]>(() =>
  props.topItems.map(toAppBarItem),
);

const mappedBottomItems = computed<readonly AppBarItem[]>(() =>
  props.bottomItems.map(toAppBarItem),
);

const slotItemById = computed(() => {
  const map = new Map<string, AppBarSlotItem>();
  for (const item of props.topItems) map.set(item.id, item);
  for (const item of props.bottomItems) map.set(item.id, item);
  return map;
});

function handleActivate(item: AppBarItem, event: MouseEvent): void {
  const slotItem = slotItemById.value.get(item.id);
  if (!slotItem) return;
  emit('activate', slotItem, event);
}
</script>

<template>
  <div class="octo-shell" data-testid="octo-shell">
    <AppBar
      :items="mappedTopItems"
      :bottom-items="mappedBottomItems"
      :active-id="activeAppBarId"
      @activate="handleActivate"
    >
      <template #icon="{ item, active }">
        <component
          :is="slotItemById.get(item.id)?.component"
          v-if="slotItemById.get(item.id)?.component"
          :active="active"
        />
        <span v-else class="octo-shell-icon-fallback">
          {{
            slotItemById.get(item.id)?.icon ??
            item.label.slice(0, 1).toUpperCase()
          }}
        </span>
      </template>
    </AppBar>

    <main class="octo-shell-main" data-testid="octo-workspace">
      <KeepAlive :include="[...activeKeepAliveIds]">
        <component
          :is="activeView.wrapper"
          v-if="activeView"
          :key="activeView.keepAliveName"
        />
      </KeepAlive>

      <section
        v-if="!activeView"
        class="octo-shell-empty"
        data-testid="octo-empty-state"
      >
        <h1 class="octo-shell-empty-title">No views loaded</h1>
        <p class="octo-shell-empty-description">
          Load a web plugin to add views to this workspace.
        </p>
      </section>
    </main>
  </div>
</template>
