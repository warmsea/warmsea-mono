<script setup lang="ts">
import {
  computed,
  nextTick,
  onBeforeUnmount,
  onMounted,
  ref,
  useAttrs,
  useId,
  useSlots,
  watch,
} from 'vue';
import { ArrowUp, Square } from '@lucide/vue';
import { IconButton, Textarea } from '@warmsea/ui-vue';
import { hasRenderableSlotContent } from '../../utils/slots';

export interface ChatInputProps {
  modelValue: string;
  label: string;
  submitLabel: string;
  canSubmit: boolean;
  streaming?: boolean;
  stopLabel?: string;
  disabled?: boolean;
  readonly?: boolean;
  placeholder?: string;
  helpText?: string;
  errorText?: string;
  keyboardHint?: string;
}
export interface ChatInputSlotState {
  disabled: boolean;
  canSubmit: boolean;
  isComposing: boolean;
  streaming?: boolean;
}
defineOptions({ inheritAttrs: false });
const props = defineProps<ChatInputProps>();
const emit = defineEmits<{
  'update:modelValue': [value: string];
  submit: [value: string];
  stop: [];
  reset: [event: Event];
}>();
defineSlots<{
  attachments(props: ChatInputSlotState): unknown;
  'actions-start'(props: ChatInputSlotState): unknown;
  'actions-end'(props: ChatInputSlotState): unknown;
  'submit-content'(props: ChatInputSlotState): unknown;
  'stop-content'(props: ChatInputSlotState): unknown;
}>();
const attrs = useAttrs();
const slots = useSlots();
const surface = ref<HTMLFormElement>();
const field = ref<InstanceType<typeof Textarea>>();
const composing = ref(false);
const fieldsetDisabled = ref(false);
const wrapped = ref(false);
const wrapTriggerLength = ref(0);
const id = `wui-chat-input-${useId()}`;
const descriptionId = `${id}-description`;
const isStreaming = computed(() => Boolean(props.streaming));
const unavailable = computed(
  () => !!props.disabled || !!props.readonly || fieldsetDisabled.value,
);
const stopDisabled = computed(() =>
  Boolean(props.disabled || fieldsetDisabled.value),
);
const effectiveStopLabel = computed(() => props.stopLabel || 'Stop');
const ready = computed(
  () =>
    props.canSubmit &&
    !unavailable.value &&
    !composing.value &&
    !isStreaming.value,
);
const slotState = computed<ChatInputSlotState>(() => ({
  disabled: unavailable.value,
  canSubmit: ready.value,
  isComposing: composing.value,
  streaming: isStreaming.value,
}));
function hasAttachments() {
  return hasRenderableSlotContent(slots.attachments, { ...slotState.value });
}
function hasActionsStart() {
  return hasRenderableSlotContent(slots['actions-start'], {
    ...slotState.value,
  });
}
const hasMultilineRows = computed(() => Number(attrs.rows ?? 1) > 1);
function isExpanded() {
  return (
    hasAttachments() ||
    hasMultilineRows.value ||
    props.modelValue.includes('\n') ||
    wrapped.value
  );
}
const managed = new Set(['class', 'style', 'aria-describedby', 'aria-label']);
function nativeAttrs() {
  return Object.fromEntries(
    Object.entries(attrs).filter(
      ([key]) => !managed.has(key) && key.toLowerCase() !== 'form',
    ),
  );
}
function describedBy() {
  const ids = String(attrs['aria-describedby'] ?? '')
    .split(/\s+/)
    .filter(Boolean);
  if (props.keyboardHint) ids.push(`${id}-hint`);
  if (props.errorText || props.helpText) ids.push(descriptionId);
  return [...new Set(ids)].join(' ') || undefined;
}
function control() {
  return field.value?.element;
}
function refreshFieldset() {
  const input = control();
  fieldsetDisabled.value =
    !!input && input.matches(':disabled') && !input.disabled;
}
function measureWrap() {
  const input = control();
  if (!input || typeof getComputedStyle !== 'function') return;
  const value = props.modelValue;
  if (!value || value.includes('\n')) {
    wrapped.value = false;
    wrapTriggerLength.value = 0;
    return;
  }
  const style = getComputedStyle(input);
  const lineHeight = Number.parseFloat(style.lineHeight);
  if (!Number.isFinite(lineHeight) || lineHeight <= 0) return;
  const paddingBlock =
    (Number.parseFloat(style.paddingTop) || 0) +
    (Number.parseFloat(style.paddingBottom) || 0);
  const singleLineLimit = lineHeight * 1.4 + paddingBlock;
  if (!wrapped.value) {
    if (input.scrollHeight > singleLineLimit) {
      wrapped.value = true;
      wrapTriggerLength.value = value.length;
    }
  } else if (
    value.length < Math.max(0, wrapTriggerLength.value - 6) &&
    input.scrollHeight <= singleLineLimit
  ) {
    wrapped.value = false;
    wrapTriggerLength.value = 0;
  }
}
watch(() => props.disabled, refreshFieldset, { flush: 'post' });
watch(
  () => props.modelValue,
  () => {
    void nextTick(measureWrap);
  },
  { flush: 'post' },
);
const INTERACTIVE_SELECTOR =
  'button, a, input, select, textarea, label, summary, [role="button"], [role="menu"], [role="menuitem"], [role="menuitemradio"], [role="menuitemcheckbox"], [tabindex]:not([tabindex="-1"]), [contenteditable="true"]';
function onCardClick(event: MouseEvent) {
  if (props.disabled || fieldsetDisabled.value) return;
  const target = event.target;
  if (!(target instanceof Element)) return;
  if (target.closest(INTERACTIVE_SELECTOR)) return;
  if (window.getSelection?.()?.toString()) return;
  field.value?.focus();
}
function reset(event: Event) {
  if (event.target !== surface.value) return;
  event.preventDefault();
  emit('reset', event);
}
function submit() {
  refreshFieldset();
  if (
    !ready.value ||
    control()?.matches(':disabled') ||
    !surface.value?.reportValidity()
  )
    return;
  emit('submit', props.modelValue);
}
function stop() {
  refreshFieldset();
  if (stopDisabled.value || control()?.matches(':disabled')) return;
  emit('stop');
}
function keydown(event: KeyboardEvent) {
  if (
    event.defaultPrevented ||
    event.key !== 'Enter' ||
    event.shiftKey ||
    composing.value ||
    event.isComposing ||
    event.keyCode === 229
  )
    return;
  event.preventDefault();
  submit();
}
let ancestors: MutationObserver | undefined;
let observedAncestors: HTMLElement[] = [];
function observeAncestors() {
  const current: HTMLElement[] = [];
  for (
    let element: HTMLElement | null = surface.value ?? null;
    element;
    element = element.parentElement
  )
    current.push(element);
  if (
    current.length === observedAncestors.length &&
    current.every((element, index) => element === observedAncestors[index])
  )
    return;
  ancestors?.disconnect();
  observedAncestors = current;
  for (const element of current)
    ancestors?.observe(element, {
      attributes: true,
      attributeFilter: ['class', 'style', 'disabled'],
      childList: true,
    });
}
onMounted(() => {
  refreshFieldset();
  void nextTick(measureWrap);
  if (typeof MutationObserver !== 'undefined') {
    ancestors = new MutationObserver(() => {
      observeAncestors();
      refreshFieldset();
    });
    observeAncestors();
  }
});
onBeforeUnmount(() => {
  ancestors?.disconnect();
  observedAncestors = [];
});
defineExpose({ focus: () => field.value?.focus() });
</script>

<template>
  <form
    ref="surface"
    class="wui-chat-input"
    :class="[
      attrs.class,
      {
        'wui-chat-input--invalid': Boolean(errorText),
        'wui-chat-input--expanded': isExpanded(),
        'wui-chat-input--has-start': hasActionsStart(),
      },
    ]"
    :style="attrs.style"
    :dir="attrs.dir == null ? undefined : String(attrs.dir)"
    @submit.prevent="submit"
    @reset="reset"
  >
    <div class="wui-chat-input__card" @click="onCardClick">
      <div v-if="hasAttachments()" class="wui-chat-input__attachments">
        <slot name="attachments" v-bind="slotState" />
      </div>
      <Textarea
        ref="field"
        v-bind="nativeAttrs()"
        class="wui-chat-input__field"
        appearance="embedded"
        auto-resize
        :invalid="Boolean(errorText)"
        :model-value="modelValue"
        :aria-label="label"
        :aria-describedby="describedBy()"
        :placeholder="placeholder"
        :rows="attrs.rows ?? 1"
        :disabled="disabled"
        :readonly="readonly"
        @update:model-value="emit('update:modelValue', $event)"
        @compositionstart="composing = true"
        @compositionend="composing = false"
        @keydown="keydown"
      />
      <div v-if="hasActionsStart()" class="wui-chat-input__actions-start">
        <slot name="actions-start" v-bind="slotState" />
      </div>
      <div class="wui-chat-input__actions-end">
        <slot name="actions-end" v-bind="slotState" />
        <IconButton
          v-if="isStreaming"
          type="button"
          variant="primary"
          size="small"
          class="wui-chat-input__stop"
          :label="effectiveStopLabel"
          :disabled="stopDisabled"
          @click="stop"
        >
          <slot name="stop-content" v-bind="slotState">
            <Square class="wui-chat-input__stop-icon" />
          </slot>
        </IconButton>
        <IconButton
          v-else
          type="submit"
          variant="primary"
          size="small"
          class="wui-chat-input__submit"
          :label="submitLabel"
          :disabled="!ready"
        >
          <slot name="submit-content" v-bind="slotState"><ArrowUp /></slot>
        </IconButton>
      </div>
    </div>
    <span
      v-if="errorText || helpText"
      :id="descriptionId"
      :role="errorText ? 'alert' : undefined"
      class="wui-chat-input__description"
      :class="{ 'wui-chat-input__description--error': Boolean(errorText) }"
      >{{ errorText || helpText }}</span
    >
    <span
      v-if="keyboardHint"
      :id="`${id}-hint`"
      class="wui-chat-input__sr-only"
      >{{ keyboardHint }}</span
    >
  </form>
</template>

<style>
.wui-chat-input {
  display: flex;
  flex-direction: column;
  gap: var(--wui-space-1);
  min-inline-size: 0;
  font-family: var(--wui-font-family);
}
.wui-chat-input__card {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  grid-template-areas: 'field end';
  align-items: center;
  column-gap: var(--wui-space-2);
  row-gap: var(--wui-space-2);
  min-inline-size: 0;
  padding: var(--wui-space-2) var(--wui-space-2) var(--wui-space-2)
    var(--wui-space-3);
  border: var(--wui-border-width) solid var(--wui-color-border-subtle);
  border-radius: 9999px;
  background: var(--wui-color-surface);
  box-shadow: 0 2px 8px var(--wui-color-shadow);
  transition:
    border-color 120ms ease,
    border-radius 140ms ease,
    box-shadow 120ms ease;
}
.wui-chat-input--has-start:not(.wui-chat-input--expanded)
  .wui-chat-input__card {
  grid-template-columns: auto minmax(0, 1fr) auto;
  grid-template-areas: 'start field end';
  padding-inline-start: var(--wui-space-2);
}
.wui-chat-input--expanded .wui-chat-input__card {
  grid-template-columns: minmax(0, 1fr) auto;
  grid-template-areas:
    'attachments attachments'
    'field field'
    'start end';
  align-items: center;
  padding: var(--wui-space-3);
  border-radius: calc(var(--wui-radius-control) * 2);
}
.wui-chat-input__card:focus-within {
  border-color: var(--wui-color-focus);
  box-shadow:
    0 0 0 1px var(--wui-color-focus),
    0 2px 8px var(--wui-color-shadow);
}
.wui-chat-input--invalid .wui-chat-input__card {
  border-color: var(--wui-color-error);
}
.wui-chat-input--invalid .wui-chat-input__card:focus-within {
  border-color: var(--wui-color-error);
  box-shadow:
    0 0 0 1px var(--wui-color-error),
    0 2px 8px var(--wui-color-shadow);
}
.wui-chat-input__attachments {
  grid-area: attachments;
  display: flex;
  flex-wrap: wrap;
  gap: var(--wui-space-2);
  align-items: center;
  min-inline-size: 0;
}
.wui-chat-input__field {
  grid-area: field;
  inline-size: 100%;
  --wui-textarea-min-block-size: 2rem;
  --wui-textarea-max-block-size: var(--wui-chat-input-max-block-size, 14rem);
}
.wui-chat-input--expanded .wui-chat-input__field {
  --wui-textarea-min-block-size: 2.25rem;
}
.wui-chat-input__field .wui-textarea__native {
  padding-inline: var(--wui-space-1);
}
.wui-chat-input__field .wui-textarea__native:focus,
.wui-chat-input__field .wui-textarea__native:focus-visible {
  outline: none;
}
.wui-chat-input__actions-start {
  grid-area: start;
  display: flex;
  align-items: center;
  gap: var(--wui-space-1);
  min-inline-size: 0;
}
.wui-chat-input__actions-end {
  grid-area: end;
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: var(--wui-space-1);
  min-inline-size: 0;
  margin-inline-start: auto;
}
.wui-chat-input__submit,
.wui-chat-input__stop {
  border-radius: 9999px;
}
.wui-chat-input__stop-icon {
  fill: currentColor;
  transform: scale(0.75);
}
.wui-chat-input__description {
  padding-inline: var(--wui-space-2);
  font-size: var(--wui-font-size-control-small);
  line-height: var(--wui-line-height);
  color: var(--wui-color-text-muted);
  overflow-wrap: anywhere;
}
.wui-chat-input__description--error {
  color: var(--wui-color-error);
}
.wui-chat-input__sr-only {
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
@media (forced-colors: active) {
  .wui-chat-input__card {
    border-color: CanvasText;
  }
  .wui-chat-input__card:focus-within {
    outline: var(--wui-focus-width) solid Highlight;
    outline-offset: var(--wui-focus-offset);
  }
}
</style>
