<script setup lang="ts">
import { useSlots } from 'vue';
import { hasRenderableSlotContent } from '../../utils/slots';

const slots = useSlots();

defineSlots<{
  header?(): unknown;
  default?(): unknown;
  'footer-start'?(): unknown;
  'footer-end'?(): unknown;
}>();

function hasHeader() {
  return hasRenderableSlotContent(slots.header);
}

function hasFooterStart() {
  return hasRenderableSlotContent(slots['footer-start']);
}

function hasFooterEnd() {
  return hasRenderableSlotContent(slots['footer-end']);
}
</script>
<template>
  <div class="wui-chat-composer">
    <div v-if="hasHeader()" class="wui-chat-composer__header">
      <slot name="header" />
    </div>
    <div class="wui-chat-composer__body">
      <slot />
    </div>
    <div
      v-if="hasFooterStart() || hasFooterEnd()"
      class="wui-chat-composer__footer"
    >
      <div v-if="hasFooterStart()" class="wui-chat-composer__footer-start">
        <slot name="footer-start" />
      </div>
      <div v-if="hasFooterEnd()" class="wui-chat-composer__footer-end">
        <slot name="footer-end" />
      </div>
    </div>
  </div>
</template>
<style>
.wui-chat-composer {
  display: flex;
  flex-direction: column;
  gap: var(--wui-space-2);
  min-inline-size: 0;
}
.wui-chat-composer__header {
  display: flex;
  flex-direction: column;
  gap: var(--wui-space-2);
  min-inline-size: 0;
}
.wui-chat-composer__body {
  min-inline-size: 0;
}
.wui-chat-composer__footer {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--wui-space-2);
  padding-inline: var(--wui-space-2);
  min-inline-size: 0;
}
.wui-chat-composer__footer-start {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--wui-space-2);
  min-inline-size: 0;
}
.wui-chat-composer__footer-end {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: flex-end;
  gap: var(--wui-space-1);
  margin-inline-start: auto;
  min-inline-size: 0;
}
</style>
