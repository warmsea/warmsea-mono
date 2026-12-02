<script setup lang="ts">
import { useSlots } from 'vue';

export interface UserMessageProps {
  content?: string;
  label?: string;
}

withDefaults(defineProps<UserMessageProps>(), {
  content: undefined,
  label: 'User message',
});

defineSlots<{
  default?(): unknown;
  attachments?(): unknown;
  footer?(): unknown;
}>();

const slots = useSlots();
</script>

<template>
  <article class="wui-user-message" :aria-label="label">
    <div v-if="slots.attachments" class="wui-user-message__attachments">
      <slot name="attachments" />
    </div>
    <div class="wui-user-message__bubble">
      <slot>
        <p v-if="content !== undefined" class="wui-user-message__text">
          {{ content }}
        </p>
      </slot>
    </div>
    <div v-if="slots.footer" class="wui-user-message__footer">
      <slot name="footer" />
    </div>
  </article>
</template>

<style>
.wui-user-message {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: var(--wui-space-1);
  inline-size: 100%;
  min-inline-size: 0;
  font-family: var(--wui-font-family);
  font-size: var(--wui-font-size);
  font-weight: var(--wui-font-weight-regular);
  line-height: var(--wui-line-height);
  color: var(--wui-color-text);
}

.wui-user-message__attachments {
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: var(--wui-space-1);
  max-inline-size: min(85%, 42rem);
  min-inline-size: 0;
  margin-inline-start: auto;
}

.wui-user-message__bubble {
  box-sizing: border-box;
  max-inline-size: min(85%, 42rem);
  min-inline-size: 0;
  margin-inline-start: auto;
  padding-block: var(--wui-space-2);
  padding-inline: var(--wui-space-3);
  border-radius: calc(var(--wui-radius-control) * 2.5);
  background: var(--wui-color-surface-active);
  color: var(--wui-color-text);
  overflow-wrap: anywhere;
  word-break: normal;
}

.wui-user-message__text {
  margin: 0;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}

.wui-user-message__footer {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: flex-end;
  gap: var(--wui-space-1);
  max-inline-size: min(85%, 42rem);
  min-inline-size: 0;
  margin-inline-start: auto;
  font-size: var(--wui-font-size-control-small);
  line-height: var(--wui-line-height-control);
  color: var(--wui-color-disabled-text);
}

@media (forced-colors: active) {
  .wui-user-message__bubble {
    border: var(--wui-border-width) solid CanvasText;
  }
}
</style>
