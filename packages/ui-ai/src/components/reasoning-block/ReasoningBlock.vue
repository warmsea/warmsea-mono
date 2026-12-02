<script setup lang="ts">
import {
  Comment,
  Fragment,
  Text,
  computed,
  ref,
  useId,
  useSlots,
  type VNode,
} from 'vue';

export interface ReasoningBlockProps {
  summary?: string;
  thinking?: boolean;
  content?: string;
  open?: boolean;
  defaultOpen?: boolean;
}

const props = withDefaults(defineProps<ReasoningBlockProps>(), {
  summary: undefined,
  thinking: false,
  content: undefined,
  open: undefined,
  defaultOpen: false,
});

const emit = defineEmits<{
  'update:open': [value: boolean];
}>();

defineSlots<{
  default?(): unknown;
}>();

const slots = useSlots();
const panelId = useId();
const uncontrolledOpen = ref(props.defaultOpen);

function hasSlotContent(vnodes: VNode[] | undefined): boolean {
  if (!vnodes) return false;
  return vnodes.some((node) => {
    if (node.type === Comment) return false;
    if (node.type === Text) {
      return String(node.children ?? '').trim().length > 0;
    }
    if (node.type === Fragment) {
      return (
        Array.isArray(node.children) && hasSlotContent(node.children as VNode[])
      );
    }
    return true;
  });
}

const hasDetails = computed(() => {
  const slotNodes = slots.default?.();
  return (
    hasSlotContent(slotNodes) ||
    (props.content !== undefined && props.content.length > 0)
  );
});

const isControlled = computed(() => props.open !== undefined);
const isOpen = computed(() =>
  isControlled.value ? Boolean(props.open) : uncontrolledOpen.value,
);

const resolvedSummary = computed(
  () => props.summary || (props.thinking ? 'Thinking…' : 'Thought'),
);

function toggle() {
  const next = !isOpen.value;
  if (!isControlled.value) {
    uncontrolledOpen.value = next;
  }
  emit('update:open', next);
}
</script>

<template>
  <div
    class="wui-reasoning-block"
    :class="{
      'wui-reasoning-block--thinking': thinking,
      'wui-reasoning-block--open': hasDetails && isOpen,
    }"
    :aria-busy="thinking ? 'true' : undefined"
    :data-thinking="thinking ? 'true' : undefined"
    :data-open="hasDetails && isOpen ? 'true' : undefined"
  >
    <button
      v-if="hasDetails"
      type="button"
      class="wui-reasoning-block__trigger"
      :aria-expanded="isOpen ? 'true' : 'false'"
      :aria-controls="panelId"
      @click="toggle"
    >
      <span
        v-if="thinking"
        class="wui-reasoning-block__indicator"
        aria-hidden="true"
      />
      <span class="wui-reasoning-block__summary">{{ resolvedSummary }}</span>
      <span class="wui-reasoning-block__chevron" aria-hidden="true">
        <svg
          width="12"
          height="12"
          viewBox="0 0 12 12"
          fill="none"
          focusable="false"
        >
          <path
            d="M3 4.5L6 7.5L9 4.5"
            stroke="currentColor"
            stroke-width="1.5"
            stroke-linecap="round"
            stroke-linejoin="round"
          />
        </svg>
      </span>
    </button>
    <div v-else class="wui-reasoning-block__status">
      <span
        v-if="thinking"
        class="wui-reasoning-block__indicator"
        aria-hidden="true"
      />
      <span class="wui-reasoning-block__summary">{{ resolvedSummary }}</span>
    </div>
    <div
      v-if="hasDetails"
      :id="panelId"
      class="wui-reasoning-block__panel"
      :hidden="!isOpen"
    >
      <slot>
        <p v-if="content !== undefined" class="wui-reasoning-block__text">
          {{ content }}
        </p>
      </slot>
    </div>
  </div>
</template>

<style>
.wui-reasoning-block {
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  inline-size: 100%;
  min-inline-size: 0;
  color: var(--wui-color-disabled-text);
  font-family: var(--wui-font-family);
  font-size: var(--wui-font-size-control);
  font-weight: var(--wui-font-weight-regular);
  line-height: var(--wui-line-height-control);
}

.wui-reasoning-block__trigger {
  box-sizing: border-box;
  display: inline-flex;
  align-items: center;
  gap: var(--wui-space-2);
  max-inline-size: 100%;
  min-inline-size: 0;
  margin: 0;
  padding-block: var(--wui-control-padding-block-small);
  padding-inline: var(--wui-space-2);
  border: 0;
  border-radius: var(--wui-radius-control-small);
  background: transparent;
  color: inherit;
  font: inherit;
  text-align: start;
  cursor: pointer;
}

.wui-reasoning-block__trigger:hover {
  background: var(--wui-color-subtle-hover);
  color: var(--wui-color-text);
}

.wui-reasoning-block__trigger:active {
  background: var(--wui-color-subtle-active);
  color: var(--wui-color-text);
}

.wui-reasoning-block__trigger:focus-visible {
  outline: var(--wui-focus-width) solid var(--wui-color-focus);
  outline-offset: var(--wui-focus-offset);
}

.wui-reasoning-block__status {
  box-sizing: border-box;
  display: inline-flex;
  align-items: center;
  gap: var(--wui-space-2);
  max-inline-size: 100%;
  min-inline-size: 0;
  padding-block: var(--wui-control-padding-block-small);
  padding-inline: var(--wui-space-1);
}

.wui-reasoning-block__summary {
  min-inline-size: 0;
  overflow-wrap: anywhere;
}

.wui-reasoning-block__indicator {
  inline-size: 0.45em;
  block-size: 0.45em;
  flex-shrink: 0;
  border-radius: 9999px;
  background: currentColor;
  animation: wui-reasoning-block-pulse 1.4s ease-in-out infinite;
}

.wui-reasoning-block__chevron {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  transition: transform 150ms ease;
}

.wui-reasoning-block--open .wui-reasoning-block__chevron {
  transform: rotate(180deg);
}

.wui-reasoning-block__panel {
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  gap: var(--wui-space-2);
  inline-size: 100%;
  min-inline-size: 0;
  margin-block-start: var(--wui-space-2);
  padding-inline-start: var(--wui-space-3);
  border-inline-start: var(--wui-border-width) solid var(--wui-color-border);
  overflow-wrap: anywhere;
}

.wui-reasoning-block__panel[hidden] {
  display: none;
}

.wui-reasoning-block__text {
  margin: 0;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}

@keyframes wui-reasoning-block-pulse {
  0%,
  100% {
    opacity: 0.35;
  }
  50% {
    opacity: 1;
  }
}

@media (prefers-reduced-motion: reduce) {
  .wui-reasoning-block__indicator {
    animation: none;
    opacity: 0.75;
  }

  .wui-reasoning-block__chevron {
    transition: none;
  }
}

@media (forced-colors: active) {
  .wui-reasoning-block__indicator {
    background: CanvasText;
  }

  .wui-reasoning-block__panel {
    border-inline-start-color: CanvasText;
  }
}
</style>
