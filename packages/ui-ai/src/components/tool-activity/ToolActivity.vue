<script setup lang="ts">
import { computed, ref, useId, useSlots } from 'vue';
import { hasRenderableSlotContent } from '../../utils/slots';

export type ToolActivityStatus = 'running' | 'completed' | 'error';

export interface ToolActivityItem {
  id?: string;
  summary: string;
  status?: ToolActivityStatus;
  meta?: string;
}

export interface ToolActivityProps {
  summary: string;
  status?: ToolActivityStatus;
  meta?: string;
  open?: boolean;
  defaultOpen?: boolean;
  items?: ToolActivityItem[];
}

const props = withDefaults(defineProps<ToolActivityProps>(), {
  status: undefined,
  meta: undefined,
  open: undefined,
  defaultOpen: false,
  items: undefined,
});

const emit = defineEmits<{
  'update:open': [value: boolean];
}>();

defineSlots<{
  default?(): unknown;
}>();

const slots = useSlots();
const panelId = useId();
const internalOpen = ref(props.defaultOpen);

const hasItems = computed(() => Boolean(props.items && props.items.length > 0));
const hasDefaultSlot = computed(() => hasRenderableSlotContent(slots.default));
const expandable = computed(() => hasItems.value || hasDefaultSlot.value);
const isOpen = computed(() =>
  props.open !== undefined ? props.open : internalOpen.value,
);

const STATUS_LABELS: Record<ToolActivityStatus, string> = {
  running: 'Running',
  completed: 'Completed',
  error: 'Error',
};

function getStatusLabel(status: ToolActivityStatus): string {
  return STATUS_LABELS[status];
}

function toggle() {
  if (!expandable.value) return;
  const next = !isOpen.value;
  if (props.open === undefined) {
    internalOpen.value = next;
  }
  emit('update:open', next);
}
</script>

<template>
  <div
    class="wui-tool-activity"
    :class="{
      'wui-tool-activity--open': expandable && isOpen,
      'wui-tool-activity--expandable': expandable,
      [`wui-tool-activity--${status}`]: status !== undefined,
    }"
    :data-status="status"
    :data-open="expandable && isOpen ? 'true' : undefined"
  >
    <button
      v-if="expandable"
      type="button"
      class="wui-tool-activity__trigger"
      :aria-expanded="isOpen ? 'true' : 'false'"
      :aria-controls="panelId"
      @click="toggle"
    >
      <svg
        class="wui-tool-activity__chevron"
        viewBox="0 0 12 12"
        width="12"
        height="12"
        fill="none"
        aria-hidden="true"
      >
        <path
          d="M4.5 2.5L8 6L4.5 9.5"
          stroke="currentColor"
          stroke-width="1.5"
          stroke-linecap="round"
          stroke-linejoin="round"
        />
      </svg>
      <span
        v-if="status"
        class="wui-tool-activity__status"
        :class="`wui-tool-activity__status--${status}`"
        aria-hidden="true"
      />
      <span v-if="status" class="wui-tool-activity__sr-only">
        {{ getStatusLabel(status) }}:
      </span>
      <span class="wui-tool-activity__summary">{{ summary }}</span>
      <span
        v-if="meta !== undefined && meta !== ''"
        class="wui-tool-activity__meta"
      >
        {{ meta }}
      </span>
    </button>

    <div v-else class="wui-tool-activity__row">
      <span
        v-if="status"
        class="wui-tool-activity__status"
        :class="`wui-tool-activity__status--${status}`"
        aria-hidden="true"
      />
      <span v-if="status" class="wui-tool-activity__sr-only">
        {{ getStatusLabel(status) }}:
      </span>
      <span class="wui-tool-activity__summary">{{ summary }}</span>
      <span
        v-if="meta !== undefined && meta !== ''"
        class="wui-tool-activity__meta"
      >
        {{ meta }}
      </span>
    </div>

    <div
      v-if="expandable"
      :id="panelId"
      class="wui-tool-activity__panel"
      :hidden="!isOpen"
    >
      <ul v-if="hasItems" class="wui-tool-activity__items">
        <li
          v-for="(item, index) in items"
          :key="item.id ?? index"
          class="wui-tool-activity__item"
          :data-status="item.status"
        >
          <span
            v-if="item.status"
            class="wui-tool-activity__status"
            :class="`wui-tool-activity__status--${item.status}`"
            aria-hidden="true"
          />
          <span v-if="item.status" class="wui-tool-activity__sr-only">
            {{ getStatusLabel(item.status) }}:
          </span>
          <span class="wui-tool-activity__item-summary">{{
            item.summary
          }}</span>
          <span
            v-if="item.meta !== undefined && item.meta !== ''"
            class="wui-tool-activity__meta"
          >
            {{ item.meta }}
          </span>
        </li>
      </ul>
      <div v-if="hasDefaultSlot" class="wui-tool-activity__content">
        <slot />
      </div>
    </div>
  </div>
</template>

<style>
.wui-tool-activity {
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  gap: var(--wui-space-1);
  inline-size: 100%;
  min-inline-size: 0;
  color: var(--wui-color-text);
  font-family: var(--wui-font-family);
  font-size: var(--wui-font-size-control);
  font-weight: var(--wui-font-weight-regular);
  line-height: var(--wui-line-height-control);
}

.wui-tool-activity__trigger,
.wui-tool-activity__row {
  box-sizing: border-box;
  display: flex;
  align-items: center;
  gap: var(--wui-space-2);
  inline-size: 100%;
  min-inline-size: 0;
  margin: 0;
  padding-block: var(--wui-control-padding-block-small);
  padding-inline: var(--wui-space-1);
  border: 0;
  border-radius: var(--wui-radius-control-small);
  background: transparent;
  color: inherit;
  font: inherit;
  text-align: start;
}

.wui-tool-activity__trigger {
  cursor: pointer;
}

.wui-tool-activity__trigger:hover {
  background: var(--wui-color-subtle-hover);
}

.wui-tool-activity__trigger:active {
  background: var(--wui-color-subtle-active);
}

.wui-tool-activity__trigger:focus-visible {
  outline: var(--wui-focus-width) solid var(--wui-color-focus);
  outline-offset: var(--wui-focus-offset);
}

.wui-tool-activity__chevron {
  flex: 0 0 auto;
  color: var(--wui-color-text-muted);
  transition: transform 120ms ease;
}

[dir='rtl'] .wui-tool-activity__chevron {
  transform: scaleX(-1);
}

.wui-tool-activity--open .wui-tool-activity__chevron {
  transform: rotate(90deg);
}

.wui-tool-activity__status {
  flex: 0 0 auto;
  inline-size: 0.5rem;
  block-size: 0.5rem;
  border-radius: 50%;
  background: var(--wui-color-text-muted);
}

.wui-tool-activity__status--running {
  background: var(--wui-color-primary);
  animation: wui-tool-activity-pulse 1.2s ease-in-out infinite;
}

.wui-tool-activity__status--completed {
  background: var(--wui-color-primary);
}

.wui-tool-activity__status--error {
  background: var(--wui-color-error);
}

.wui-tool-activity__summary,
.wui-tool-activity__item-summary {
  flex: 1 1 auto;
  min-inline-size: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.wui-tool-activity--error
  > .wui-tool-activity__trigger
  .wui-tool-activity__summary,
.wui-tool-activity--error
  > .wui-tool-activity__row
  .wui-tool-activity__summary {
  color: var(--wui-color-error);
}

.wui-tool-activity__meta {
  flex: 0 0 auto;
  white-space: nowrap;
  font-size: var(--wui-font-size-control-small);
  color: var(--wui-color-text-muted);
}

.wui-tool-activity__panel {
  display: flex;
  flex-direction: column;
  gap: var(--wui-space-2);
  min-inline-size: 0;
  margin-inline-start: var(--wui-space-2);
  padding-block: var(--wui-space-1);
  padding-inline-start: var(--wui-space-3);
  border-inline-start: var(--wui-border-width) solid var(--wui-color-border);
  overflow-wrap: anywhere;
}

.wui-tool-activity__panel[hidden] {
  display: none;
}

.wui-tool-activity__items {
  display: flex;
  flex-direction: column;
  gap: var(--wui-space-1);
  margin: 0;
  padding: 0;
  list-style: none;
  min-inline-size: 0;
}

.wui-tool-activity__item {
  display: flex;
  align-items: center;
  gap: var(--wui-space-2);
  min-inline-size: 0;
}

.wui-tool-activity__item[data-status='error'] .wui-tool-activity__item-summary {
  color: var(--wui-color-error);
}

.wui-tool-activity__content {
  min-inline-size: 0;
  overflow-wrap: anywhere;
}

.wui-tool-activity__sr-only {
  position: absolute;
  inline-size: 1px;
  block-size: 1px;
  padding: 0;
  margin: -1px;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
  border: 0;
}

@keyframes wui-tool-activity-pulse {
  0%,
  100% {
    opacity: 1;
  }
  50% {
    opacity: 0.35;
  }
}

@media (prefers-reduced-motion: reduce) {
  .wui-tool-activity__chevron {
    transition: none;
  }
  .wui-tool-activity__status--running {
    animation: none;
  }
}

@media (forced-colors: active) {
  .wui-tool-activity__status {
    background: CanvasText;
  }
  .wui-tool-activity__trigger:focus-visible {
    outline: var(--wui-focus-width) solid Highlight;
  }
}
</style>
