<script setup lang="ts">
import { computed, useSlots } from 'vue';
import { hasRenderableSlotContent } from '../../utils/slots';

export interface AgentTurnProps {
  streaming?: boolean;
  label?: string;
}

withDefaults(defineProps<AgentTurnProps>(), {
  streaming: false,
  label: 'Assistant response',
});

defineSlots<{
  default?(): unknown;
  header?(): unknown;
  footer?(): unknown;
}>();

const slots = useSlots();
const hasHeader = computed(() => hasRenderableSlotContent(slots.header));
const hasFooter = computed(() => hasRenderableSlotContent(slots.footer));
</script>

<template>
  <article
    class="wui-agent-turn"
    :class="{ 'wui-agent-turn--streaming': streaming }"
    :aria-label="label"
    :aria-busy="streaming ? 'true' : undefined"
    :data-streaming="streaming ? 'true' : undefined"
  >
    <header v-if="hasHeader" class="wui-agent-turn__header">
      <slot name="header" />
    </header>
    <div class="wui-agent-turn__body">
      <slot />
    </div>
    <footer v-if="hasFooter" class="wui-agent-turn__footer">
      <slot name="footer" />
    </footer>
  </article>
</template>

<style>
.wui-agent-turn {
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  gap: var(--wui-space-3);
  inline-size: 100%;
  min-inline-size: 0;
  margin: 0;
  padding: 0;
  border: 0;
  border-radius: 0;
  background: transparent;
  color: var(--wui-color-text);
  font-family: var(--wui-font-family);
  font-size: var(--wui-font-size);
  line-height: var(--wui-line-height);
}
.wui-agent-turn__header {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--wui-space-2);
  min-inline-size: 0;
  font-size: var(--wui-font-size-control);
  line-height: var(--wui-line-height-control);
}
.wui-agent-turn__body {
  display: flex;
  flex-direction: column;
  gap: var(--wui-space-3);
  inline-size: 100%;
  min-inline-size: 0;
}
.wui-agent-turn__footer {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--wui-space-2);
  min-inline-size: 0;
}
</style>
