<script setup lang="ts">
import {
  computed,
  onBeforeUnmount,
  onMounted,
  ref,
  useAttrs,
  useId,
  watch,
} from 'vue';
import { SendHorizontal } from '@lucide/vue';
import { IconButton, Textarea } from '@warmsea/ui-vue';
import ModelPicker, {
  type ModelPickerChange,
  type ModelPickerOption,
  type ModelPickerOptionCategory,
  type ModelPickerOptionChoice,
} from '../model-picker/ModelPicker.vue';

export type ChatInputOptionCategory = ModelPickerOptionCategory;
export type ChatInputOptionChoice = ModelPickerOptionChoice;
export type ChatInputConfigOption = ModelPickerOption;
export type ChatInputConfigChange = ModelPickerChange;
export interface ChatInputProps {
  modelValue: string;
  label: string;
  submitLabel: string;
  canSubmit: boolean;
  disabled?: boolean;
  readonly?: boolean;
  placeholder?: string;
  helpText?: string;
  errorText?: string;
  keyboardHint?: string;
  configOptions?: readonly ChatInputConfigOption[];
  configDisabled?: boolean;
  configLabel?: string;
}
export interface ChatInputSlotState {
  disabled: boolean;
  canSubmit: boolean;
  isComposing: boolean;
}
defineOptions({ inheritAttrs: false });
const props = defineProps<ChatInputProps>();
const emit = defineEmits<{
  'update:modelValue': [value: string];
  submit: [value: string];
  reset: [event: Event];
  'select-config': [change: ChatInputConfigChange];
}>();
defineSlots<{
  attachments(props: ChatInputSlotState): unknown;
  'actions-start'(props: ChatInputSlotState): unknown;
  'actions-end'(props: ChatInputSlotState): unknown;
  'submit-content'(props: ChatInputSlotState): unknown;
}>();
const attrs = useAttrs();
const surface = ref<HTMLFormElement>();
const field = ref<InstanceType<typeof Textarea>>();
const composing = ref(false);
const fieldsetDisabled = ref(false);
const id = `wui-chat-input-${useId()}`;
const unavailable = computed(
  () => !!props.disabled || !!props.readonly || fieldsetDisabled.value,
);
const ready = computed(
  () => props.canSubmit && !unavailable.value && !composing.value,
);
const slotState = computed<ChatInputSlotState>(() => ({
  disabled: unavailable.value,
  canSubmit: ready.value,
  isComposing: composing.value,
}));
const availableConfigOptions = computed<readonly ChatInputConfigOption[]>(() =>
  (props.configOptions ?? []).filter((option) => option.options.length > 0),
);
const hasConfigOptions = computed(
  () => availableConfigOptions.value.length > 0,
);
const configTriggerDisabled = computed(() =>
  Boolean(props.configDisabled || unavailable.value),
);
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
watch(() => props.disabled, refreshFieldset, { flush: 'post' });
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
    :class="[attrs.class, { 'wui-chat-input--invalid': Boolean(errorText) }]"
    :style="attrs.style"
    :dir="attrs.dir == null ? undefined : String(attrs.dir)"
    @submit.prevent="submit"
    @reset="reset"
  >
    <slot name="attachments" v-bind="slotState" />
    <Textarea
      ref="field"
      v-bind="nativeAttrs()"
      class="wui-chat-input__field"
      appearance="embedded"
      auto-resize
      error-role="alert"
      :model-value="modelValue"
      :aria-label="label"
      :aria-describedby="describedBy()"
      :help-text="helpText"
      :error-text="errorText"
      :placeholder="placeholder"
      :rows="attrs.rows ?? 2"
      :disabled="disabled"
      :readonly="readonly"
      @update:model-value="emit('update:modelValue', $event)"
      @compositionstart="composing = true"
      @compositionend="composing = false"
      @keydown="keydown"
    />
    <div class="wui-chat-input__actions">
      <ModelPicker
        v-if="hasConfigOptions"
        class="wui-chat-input__config"
        :options="availableConfigOptions"
        :disabled="configTriggerDisabled"
        :label="configLabel"
        @select="emit('select-config', $event)"
      />
      <slot name="actions-start" v-bind="slotState" />
      <div class="wui-chat-input__extra-actions">
        <slot name="actions-end" v-bind="slotState" />
      </div>
      <IconButton
        type="submit"
        variant="primary"
        size="small"
        class="wui-chat-input__submit"
        :label="submitLabel"
        :disabled="!ready"
      >
        <slot name="submit-content" v-bind="slotState"><SendHorizontal /></slot>
      </IconButton>
    </div>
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
  gap: var(--wui-space-2);
  min-inline-size: 0;
  padding: var(--wui-space-2);
  border: var(--wui-border-width) solid var(--wui-color-border);
  border-radius: calc(var(--wui-radius-control) * 2.5);
  background: var(--wui-color-surface);
}
.wui-chat-input--invalid {
  border-color: var(--wui-color-error);
}
.wui-chat-input__field {
  inline-size: 100%;
  --wui-textarea-min-block-size: 3.5rem;
  --wui-textarea-max-block-size: var(--wui-chat-input-max-block-size, 10rem);
}
.wui-chat-input__actions,
.wui-chat-input__extra-actions {
  display: flex;
  gap: var(--wui-space-2);
  align-items: center;
  min-inline-size: 0;
}
.wui-chat-input__extra-actions {
  flex: 1;
  justify-content: flex-end;
}
.wui-chat-input__config {
  min-inline-size: 0;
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
</style>
