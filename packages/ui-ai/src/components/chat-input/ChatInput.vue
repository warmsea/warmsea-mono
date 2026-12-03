<script setup lang="ts">
import {
  computed,
  nextTick,
  onBeforeUnmount,
  onMounted,
  ref,
  useAttrs,
  useId,
  watch,
} from 'vue';
import { ChevronDown, SendHorizontal } from '@lucide/vue';
import {
  Button,
  IconButton,
  Menu,
  Text,
  Textarea,
  type MenuItem,
} from '@warmsea/ui-vue';

export type ChatInputOptionCategory = 'model' | 'effort' | 'context_window';
export interface ChatInputOptionChoice {
  value: string;
  label: string;
  description?: string;
}
export interface ChatInputConfigOption {
  id: string;
  category: ChatInputOptionCategory;
  label: string;
  currentValue: string;
  options: readonly ChatInputOptionChoice[];
}
export interface ChatInputConfigChange {
  optionId: string;
  value: string;
}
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

function currentChoiceLabel(option: ChatInputConfigOption): string {
  const match = option.options.find(
    (choice) => choice.value === option.currentValue,
  );
  return match?.label ?? option.currentValue;
}
const configTriggerText = computed(() => {
  const options = availableConfigOptions.value;
  if (!options.length) return '';
  const model = options.find((option) => option.category === 'model');
  const effort = options.find((option) => option.category === 'effort');
  if (model) {
    const modelLabel = currentChoiceLabel(model);
    return effort
      ? `${modelLabel} · ${currentChoiceLabel(effort)}`
      : modelLabel;
  }
  return currentChoiceLabel(options[0]!);
});
const configMenuLabel = computed(
  () => props.configLabel?.trim() || 'Model and session options',
);
const configAccessibleLabel = computed(() =>
  configTriggerText.value
    ? `${configMenuLabel.value}: ${configTriggerText.value}`
    : configMenuLabel.value,
);
function configChoiceItemId(optionId: string, value: string): string {
  return `${encodeURIComponent(optionId)}:${encodeURIComponent(value)}`;
}
const configMenuData = computed(() => {
  const options = availableConfigOptions.value;
  const lookup = new Map<string, ChatInputConfigChange>();
  if (options.length === 1) {
    const option = options[0]!;
    const items: MenuItem[] = option.options.map((choice) => {
      const itemId = configChoiceItemId(option.id, choice.value);
      lookup.set(itemId, { optionId: option.id, value: choice.value });
      return {
        id: itemId,
        label: choice.label,
        description: choice.description,
        checked: choice.value === option.currentValue,
      };
    });
    return { items, lookup };
  }
  const items: MenuItem[] = options.map((option) => ({
    id: option.id,
    label: option.label,
    value: currentChoiceLabel(option),
    children: option.options.map((choice) => {
      const itemId = configChoiceItemId(option.id, choice.value);
      lookup.set(itemId, { optionId: option.id, value: choice.value });
      return {
        id: itemId,
        label: choice.label,
        description: choice.description,
        checked: choice.value === option.currentValue,
      };
    }),
  }));
  return { items, lookup };
});
function onConfigSelect(item: MenuItem) {
  if (configTriggerDisabled.value) return;
  const change = configMenuData.value.lookup.get(item.id);
  if (change) emit('select-config', change);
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
  if (props.errorText) ids.push(`${id}-error`);
  return [...new Set(ids)].join(' ') || undefined;
}
function control() {
  return field.value?.$el?.querySelector('textarea') as
    HTMLTextAreaElement | undefined;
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
function resize() {
  const input = control();
  if (!input) return;
  input.style.height = 'auto';
  const style = getComputedStyle(input);
  input.style.height = `${input.scrollHeight + parseFloat(style.borderTopWidth || '0') + parseFloat(style.borderBottomWidth || '0')}px`;
}
let pendingResize = false;
let disposed = false;
function scheduleResize() {
  if (pendingResize || disposed) return;
  pendingResize = true;
  void nextTick(async () => {
    await nextTick();
    pendingResize = false;
    if (!disposed) resize();
  });
}
watch(() => props.modelValue, scheduleResize, { flush: 'post' });
let dimensions: ResizeObserver | undefined;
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
  resize();
  if (typeof ResizeObserver !== 'undefined' && surface.value) {
    let width = -1;
    dimensions = new ResizeObserver(([entry]) => {
      if (entry && entry.contentRect.width !== width) {
        width = entry.contentRect.width;
        scheduleResize();
      }
    });
    dimensions.observe(surface.value);
  }
  if (typeof MutationObserver !== 'undefined') {
    ancestors = new MutationObserver(() => {
      observeAncestors();
      refreshFieldset();
      scheduleResize();
    });
    observeAncestors();
  }
  document.fonts?.addEventListener('loadingdone', scheduleResize);
});
onBeforeUnmount(() => {
  disposed = true;
  dimensions?.disconnect();
  ancestors?.disconnect();
  observedAncestors = [];
  document.fonts?.removeEventListener('loadingdone', scheduleResize);
});
defineExpose({ focus: () => field.value?.focus() });
</script>

<template>
  <form
    ref="surface"
    class="wui-chat-input"
    :class="attrs.class"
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
      :model-value="modelValue"
      :aria-label="label"
      :aria-describedby="describedBy()"
      :help-text="errorText ? undefined : helpText"
      :invalid="Boolean(errorText)"
      :placeholder="placeholder"
      :rows="attrs.rows ?? 2"
      :disabled="disabled"
      :readonly="readonly"
      @update:model-value="emit('update:modelValue', $event)"
      @input="scheduleResize"
      @compositionstart="composing = true"
      @compositionend="
        composing = false;
        scheduleResize();
      "
      @keydown="keydown"
    />
    <Text
      v-if="errorText"
      :id="`${id}-error`"
      role="alert"
      class="wui-chat-input__error"
      >{{ errorText }}</Text
    >
    <div class="wui-chat-input__actions">
      <Menu
        v-if="hasConfigOptions"
        class="wui-chat-input__config"
        :label="configAccessibleLabel"
        :items="configMenuData.items"
        :disabled="configTriggerDisabled"
        @select="onConfigSelect"
      >
        <template #trigger="{ triggerProps }">
          <Button
            variant="subtle"
            size="small"
            :aria-label="configAccessibleLabel"
            v-bind="triggerProps"
          >
            <span class="wui-chat-input__config-trigger-label">{{
              configTriggerText
            }}</span>
            <ChevronDown
              class="wui-chat-input__config-chevron"
              aria-hidden="true"
            />
          </Button>
        </template>
      </Menu>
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
.wui-chat-input__field {
  inline-size: 100%;
}
.wui-chat-input__field textarea {
  resize: none;
  min-block-size: 3.5rem;
  max-block-size: var(--wui-chat-input-max-block-size, 10rem);
  overflow: auto;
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
.wui-chat-input__config-trigger-label {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.wui-chat-input__config-chevron {
  flex: none;
  inline-size: 0.875rem;
  block-size: 0.875rem;
}
.wui-chat-input__error {
  color: var(--wui-color-error);
  font-size: var(--wui-font-size-control-small);
  overflow-wrap: anywhere;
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
