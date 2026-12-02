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
import { Button, Text, Textarea } from '@warmsea/ui-vue';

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
const configMenuId = `${id}-config-menu`;
const configSubmenuId = `${id}-config-submenu`;
const configRoot = ref<HTMLElement>();
const configTrigger = ref<HTMLButtonElement>();
const configMenu = ref<HTMLElement>();
const configSubmenu = ref<HTMLElement>();
const configOpen = ref(false);
const activeSubmenuId = ref<string | null>(null);
const popoverSupported = ref(false);
let configResizeObserver: ResizeObserver | undefined;
let configGeneration = 0;
let configFrame: number | undefined;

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
const activeSubmenuOption = computed<ChatInputConfigOption | undefined>(() =>
  activeSubmenuId.value == null
    ? undefined
    : availableConfigOptions.value.find(
        (option) => option.id === activeSubmenuId.value,
      ),
);

function setInlineStyle(element: HTMLElement, property: string, value: string) {
  if (element.style.getPropertyValue(property) !== value)
    element.style.setProperty(property, value);
}
function showPopoverSafe(element: HTMLElement | undefined) {
  if (!element || !popoverSupported.value) return;
  try {
    if (!element.matches(':popover-open')) element.showPopover?.();
  } catch {
    // Fallback to fixed positioning when popover API is unavailable.
  }
}
function hidePopoverSafe(element: HTMLElement | undefined) {
  if (!element || !popoverSupported.value) return;
  try {
    if (element.matches(':popover-open')) element.hidePopover?.();
  } catch {
    // Ignore when already closed or unsupported.
  }
}
function configCategoryButtons(): HTMLButtonElement[] {
  return Array.from(
    configMenu.value?.querySelectorAll<HTMLButtonElement>(
      'button[role="menuitem"]:not(:disabled)',
    ) ?? [],
  );
}
function configChoiceButtons(): HTMLButtonElement[] {
  return Array.from(
    configSubmenu.value?.querySelectorAll<HTMLButtonElement>(
      'button[role="menuitemradio"]:not(:disabled)',
    ) ?? [],
  );
}
function positionConfigMenus() {
  const trigger = configTrigger.value;
  const menu = configMenu.value;
  if (!configOpen.value || !trigger || !menu) return;
  const triggerRect = trigger.getBoundingClientRect();
  const triggerStyle = window.getComputedStyle(trigger);
  if (
    !trigger.isConnected ||
    trigger.matches(':disabled') ||
    triggerStyle.visibility === 'hidden' ||
    triggerStyle.visibility === 'collapse'
  ) {
    closeConfigMenu(false);
    return;
  }
  const viewport = window.visualViewport;
  const x = viewport?.offsetLeft ?? 0;
  const y = viewport?.offsetTop ?? 0;
  const width = viewport?.width ?? document.documentElement.clientWidth;
  const height = viewport?.height ?? document.documentElement.clientHeight;
  setInlineStyle(menu, 'max-width', `${Math.max(0, width - 16)}px`);
  setInlineStyle(menu, 'max-height', `${Math.max(0, height - 16)}px`);
  const menuBox = menu.getBoundingClientRect();
  const rtl = triggerStyle.direction === 'rtl';
  const preferredLeft = rtl
    ? triggerRect.right - menuBox.width
    : triggerRect.left;
  const left = Math.max(
    x + 8,
    Math.min(preferredLeft, x + width - menuBox.width - 8),
  );
  const preferredTop =
    triggerRect.top - menuBox.height - 8 >= y
      ? triggerRect.top - menuBox.height - 4
      : triggerRect.bottom + 4;
  const top = Math.max(
    y + 8,
    Math.min(preferredTop, y + height - menuBox.height - 8),
  );
  setInlineStyle(menu, 'left', `${left}px`);
  setInlineStyle(menu, 'top', `${top}px`);

  const submenu = configSubmenu.value;
  if (!submenu || !activeSubmenuOption.value) return;
  setInlineStyle(submenu, 'max-width', `${Math.max(0, width - 16)}px`);
  setInlineStyle(submenu, 'max-height', `${Math.max(0, height - 16)}px`);
  const currentMenuBox = menu.getBoundingClientRect();
  const subBox = submenu.getBoundingClientRect();
  const activeRow = configCategoryButtons().find(
    (button) => button.dataset.optionId === activeSubmenuOption.value?.id,
  );
  const anchorTop = activeRow
    ? activeRow.getBoundingClientRect().top
    : currentMenuBox.top;
  const rightCandidate = currentMenuBox.right + 4;
  const leftCandidate = currentMenuBox.left - subBox.width - 4;
  let subLeft: number;
  if (!rtl && rightCandidate + subBox.width <= x + width - 8) {
    subLeft = rightCandidate;
  } else if (rtl && leftCandidate >= x + 8) {
    subLeft = leftCandidate;
  } else if (rtl && rightCandidate + subBox.width <= x + width - 8) {
    subLeft = rightCandidate;
  } else if (!rtl && leftCandidate >= x + 8) {
    subLeft = leftCandidate;
  } else {
    subLeft = Math.max(
      x + 8,
      Math.min(currentMenuBox.left, x + width - subBox.width - 8),
    );
  }
  const subTop = Math.max(
    y + 8,
    Math.min(anchorTop, y + height - subBox.height - 8),
  );
  setInlineStyle(submenu, 'left', `${subLeft}px`);
  setInlineStyle(submenu, 'top', `${subTop}px`);
}
function trackConfigMenus(current: number) {
  if (current !== configGeneration || !configOpen.value) return;
  configFrame = undefined;
  positionConfigMenus();
  if (current === configGeneration && configOpen.value)
    configFrame = window.requestAnimationFrame(() => trackConfigMenus(current));
}
function onConfigOutside(event: Event) {
  if (configOpen.value && !configRoot.value?.contains(event.target as Node))
    closeConfigMenu(false);
}
function closeSubmenu(returnFocus = true) {
  const closedId = activeSubmenuId.value;
  if (closedId == null) return;
  activeSubmenuId.value = null;
  hidePopoverSafe(configSubmenu.value);
  if (returnFocus) {
    const row = configCategoryButtons().find(
      (button) => button.dataset.optionId === closedId,
    );
    (row ?? configCategoryButtons()[0] ?? configMenu.value)?.focus();
  }
}
async function openSubmenu(optionId: string, focusChoice = false) {
  if (!configOpen.value) return;
  const option = availableConfigOptions.value.find(
    (item) => item.id === optionId,
  );
  if (!option) return;
  const current = configGeneration;
  activeSubmenuId.value = option.id;
  await nextTick();
  if (
    current !== configGeneration ||
    !configOpen.value ||
    activeSubmenuId.value !== option.id
  )
    return;
  showPopoverSafe(configSubmenu.value);
  positionConfigMenus();
  if (focusChoice) {
    const choices = configChoiceButtons();
    const selected = choices.find(
      (button) => button.getAttribute('aria-checked') === 'true',
    );
    (selected ?? choices[0] ?? configSubmenu.value)?.focus();
  }
}
function closeConfigMenu(returnFocus = true) {
  configGeneration++;
  if (configFrame !== undefined) window.cancelAnimationFrame(configFrame);
  configFrame = undefined;
  if (!configOpen.value) return;
  configOpen.value = false;
  activeSubmenuId.value = null;
  configResizeObserver?.disconnect();
  configResizeObserver = undefined;
  document.removeEventListener('pointerdown', onConfigOutside, true);
  document.removeEventListener('focusin', onConfigOutside);
  window.removeEventListener('resize', positionConfigMenus);
  window.removeEventListener('scroll', positionConfigMenus, true);
  window.visualViewport?.removeEventListener('resize', positionConfigMenus);
  window.visualViewport?.removeEventListener('scroll', positionConfigMenus);
  hidePopoverSafe(configSubmenu.value);
  hidePopoverSafe(configMenu.value);
  if (
    returnFocus &&
    configTrigger.value?.isConnected &&
    !configTrigger.value.matches(':disabled')
  )
    configTrigger.value.focus();
}
async function openConfigMenu(focusLast = false) {
  if (
    configTriggerDisabled.value ||
    !hasConfigOptions.value ||
    configTrigger.value?.matches(':disabled')
  )
    return;
  if (configOpen.value) return;
  const current = ++configGeneration;
  configOpen.value = true;
  activeSubmenuId.value = null;
  await nextTick();
  if (
    current !== configGeneration ||
    !configOpen.value ||
    !configMenu.value?.isConnected
  )
    return;
  showPopoverSafe(configMenu.value);
  positionConfigMenus();
  if (current !== configGeneration || !configOpen.value) return;
  document.addEventListener('pointerdown', onConfigOutside, true);
  document.addEventListener('focusin', onConfigOutside);
  window.addEventListener('resize', positionConfigMenus);
  window.addEventListener('scroll', positionConfigMenus, true);
  window.visualViewport?.addEventListener('resize', positionConfigMenus);
  window.visualViewport?.addEventListener('scroll', positionConfigMenus);
  if (typeof ResizeObserver !== 'undefined') {
    configResizeObserver = new ResizeObserver(() => {
      if (current === configGeneration) positionConfigMenus();
    });
    if (configTrigger.value) configResizeObserver.observe(configTrigger.value);
    configResizeObserver.observe(configMenu.value);
    if (configSubmenu.value) configResizeObserver.observe(configSubmenu.value);
  }
  const targets = configCategoryButtons();
  ((focusLast ? targets.at(-1) : targets[0]) ?? configMenu.value)?.focus();
  if (current === configGeneration && configOpen.value)
    configFrame = window.requestAnimationFrame(() => trackConfigMenus(current));
}
function toggleConfigMenu() {
  if (configOpen.value) closeConfigMenu();
  else void openConfigMenu(false);
}
function selectConfigChoice(
  option: ChatInputConfigOption,
  choice: ChatInputOptionChoice,
) {
  if (!configOpen.value || configTriggerDisabled.value) return;
  closeConfigMenu(true);
  emit('select-config', { optionId: option.id, value: choice.value });
}
function onConfigMenuKeydown(event: KeyboardEvent) {
  const targets = configCategoryButtons();
  const index = targets.indexOf(document.activeElement as HTMLButtonElement);
  const key = event.key;
  if (key === 'Escape') {
    event.preventDefault();
    event.stopPropagation();
    if (activeSubmenuId.value != null) closeSubmenu(true);
    else closeConfigMenu(true);
  } else if (key === 'Tab') {
    closeConfigMenu(false);
  } else if (
    key === 'ArrowDown' ||
    key === 'ArrowUp' ||
    key === 'Home' ||
    key === 'End'
  ) {
    if (!targets.length) return;
    event.preventDefault();
    const next =
      key === 'Home'
        ? 0
        : key === 'End'
          ? targets.length - 1
          : ((index < 0 ? 0 : index) +
              (key === 'ArrowDown' ? 1 : -1) +
              targets.length) %
            targets.length;
    targets[next]?.focus();
  } else if (key === 'ArrowRight' || key === 'Enter' || key === ' ') {
    const active = targets[index];
    const optionId = active?.dataset.optionId;
    if (!optionId) return;
    event.preventDefault();
    void openSubmenu(optionId, true);
  }
}
function onConfigSubmenuKeydown(event: KeyboardEvent) {
  const targets = configChoiceButtons();
  const index = targets.indexOf(document.activeElement as HTMLButtonElement);
  const key = event.key;
  if (key === 'Escape' || key === 'ArrowLeft') {
    event.preventDefault();
    event.stopPropagation();
    closeSubmenu(true);
  } else if (key === 'Tab') {
    closeConfigMenu(false);
  } else if (
    key === 'ArrowDown' ||
    key === 'ArrowUp' ||
    key === 'Home' ||
    key === 'End'
  ) {
    if (!targets.length) return;
    event.preventDefault();
    const next =
      key === 'Home'
        ? 0
        : key === 'End'
          ? targets.length - 1
          : ((index < 0 ? 0 : index) +
              (key === 'ArrowDown' ? 1 : -1) +
              targets.length) %
            targets.length;
    targets[next]?.focus();
  } else if (key === 'Enter' || key === ' ') {
    const option = activeSubmenuOption.value;
    const active = targets[index];
    const choiceValue = active?.dataset.choiceValue;
    const choice = option?.options.find((item) => item.value === choiceValue);
    if (!option || !choice) return;
    event.preventDefault();
    selectConfigChoice(option, choice);
  }
}
function onConfigMenuToggle(event: Event) {
  if (
    (event as Event & { newState?: string }).newState === 'closed' &&
    !configMenu.value?.matches(':popover-open')
  )
    closeConfigMenu(false);
}
function onConfigSubmenuToggle(event: Event) {
  if (
    (event as Event & { newState?: string }).newState === 'closed' &&
    !configSubmenu.value?.matches(':popover-open')
  )
    activeSubmenuId.value = null;
}
watch(
  () => [configTriggerDisabled.value, availableConfigOptions.value] as const,
  () => {
    if (!configOpen.value) return;
    if (configTriggerDisabled.value || !hasConfigOptions.value) {
      closeConfigMenu(false);
      return;
    }
    if (
      activeSubmenuId.value != null &&
      !availableConfigOptions.value.some(
        (option) => option.id === activeSubmenuId.value,
      )
    )
      closeSubmenu(false);
    void nextTick(positionConfigMenus);
  },
  { deep: true, flush: 'post' },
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
  popoverSupported.value =
    typeof HTMLElement !== 'undefined' &&
    typeof HTMLElement.prototype.showPopover === 'function';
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
  closeConfigMenu(false);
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
      <span
        v-if="hasConfigOptions"
        ref="configRoot"
        class="wui-chat-input__config"
      >
        <button
          ref="configTrigger"
          type="button"
          class="wui-chat-input__config-trigger"
          :disabled="configTriggerDisabled"
          aria-haspopup="menu"
          :aria-expanded="configOpen"
          :aria-controls="configMenuId"
          :aria-label="configAccessibleLabel"
          @click="toggleConfigMenu"
          @keydown.down.prevent="openConfigMenu(false)"
          @keydown.up.prevent="openConfigMenu(true)"
        >
          <span class="wui-chat-input__config-trigger-label">{{
            configTriggerText
          }}</span>
          <svg
            class="wui-chat-input__config-chevron"
            viewBox="0 0 16 16"
            fill="none"
            aria-hidden="true"
            focusable="false"
          >
            <path
              d="M4.5 6.5 8 10l3.5-3.5"
              stroke="currentColor"
              stroke-width="1.5"
              stroke-linecap="round"
              stroke-linejoin="round"
            />
          </svg>
        </button>
        <div
          v-show="configOpen"
          :id="configMenuId"
          ref="configMenu"
          class="wui-chat-input__config-menu"
          :popover="popoverSupported ? 'manual' : undefined"
          role="menu"
          tabindex="-1"
          :aria-label="configMenuLabel"
          @keydown="onConfigMenuKeydown"
          @toggle="onConfigMenuToggle"
        >
          <button
            v-for="option in availableConfigOptions"
            :key="option.id"
            type="button"
            role="menuitem"
            tabindex="-1"
            class="wui-chat-input__config-item"
            aria-haspopup="menu"
            :aria-expanded="activeSubmenuId === option.id"
            :aria-controls="
              activeSubmenuId === option.id ? configSubmenuId : undefined
            "
            :data-option-id="option.id"
            @mouseenter="openSubmenu(option.id, false)"
            @click="openSubmenu(option.id, true)"
          >
            <span class="wui-chat-input__config-item-label">{{
              option.label
            }}</span>
            <span class="wui-chat-input__config-item-value">
              <span>{{ currentChoiceLabel(option) }}</span>
              <svg
                class="wui-chat-input__config-chevron"
                viewBox="0 0 16 16"
                fill="none"
                aria-hidden="true"
                focusable="false"
              >
                <path
                  d="M6.5 4.5 10 8l-3.5 3.5"
                  stroke="currentColor"
                  stroke-width="1.5"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                />
              </svg>
            </span>
          </button>
        </div>
        <div
          v-show="configOpen && Boolean(activeSubmenuOption)"
          :id="configSubmenuId"
          ref="configSubmenu"
          class="wui-chat-input__config-submenu"
          :popover="popoverSupported ? 'manual' : undefined"
          role="menu"
          tabindex="-1"
          :aria-label="activeSubmenuOption?.label"
          @keydown="onConfigSubmenuKeydown"
          @toggle="onConfigSubmenuToggle"
        >
          <template v-if="activeSubmenuOption">
            <button
              v-for="choice in activeSubmenuOption.options"
              :key="choice.value"
              type="button"
              role="menuitemradio"
              tabindex="-1"
              class="wui-chat-input__config-choice"
              :aria-checked="choice.value === activeSubmenuOption.currentValue"
              :data-choice-value="choice.value"
              @click="selectConfigChoice(activeSubmenuOption, choice)"
            >
              <span class="wui-chat-input__config-check" aria-hidden="true">
                <svg
                  v-if="choice.value === activeSubmenuOption.currentValue"
                  viewBox="0 0 16 16"
                  fill="none"
                  focusable="false"
                >
                  <path
                    d="M3.5 8.5 6.5 11.5 12.5 5"
                    stroke="currentColor"
                    stroke-width="1.75"
                    stroke-linecap="round"
                    stroke-linejoin="round"
                  />
                </svg>
              </span>
              <span class="wui-chat-input__config-choice-text">
                <span class="wui-chat-input__config-choice-label">{{
                  choice.label
                }}</span>
                <span
                  v-if="choice.description"
                  class="wui-chat-input__config-choice-desc"
                  >{{ choice.description }}</span
                >
              </span>
            </button>
          </template>
        </div>
      </span>
      <slot name="actions-start" v-bind="slotState" />
      <div class="wui-chat-input__extra-actions">
        <slot name="actions-end" v-bind="slotState" />
      </div>
      <Button
        type="submit"
        class="wui-chat-input__submit"
        :aria-label="submitLabel"
        :disabled="!ready"
      >
        <slot name="submit-content" v-bind="slotState">{{ submitLabel }}</slot>
      </Button>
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
  --wui-font-size-control: var(--wui-font-size);
  --wui-line-height-control: var(--wui-line-height);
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
.wui-chat-input__actions button {
  min-inline-size: 2.75rem;
  min-block-size: 2.75rem;
}
.wui-chat-input__config {
  display: inline-flex;
  align-items: center;
  min-inline-size: 0;
}
.wui-chat-input__actions .wui-chat-input__config-trigger {
  display: inline-flex;
  align-items: center;
  gap: var(--wui-space-1);
  min-inline-size: 0;
  max-inline-size: 100%;
  min-block-size: 2.75rem;
  padding: var(--wui-control-padding-block) var(--wui-space-3);
  border: var(--wui-border-width) solid transparent;
  border-radius: calc(var(--wui-radius-control) * 2);
  background: transparent;
  color: var(--wui-color-text);
  font-family: var(--wui-font-family);
  font-size: var(--wui-font-size-control);
  font-weight: var(--wui-font-weight-regular);
  line-height: var(--wui-line-height-control);
  cursor: pointer;
}
.wui-chat-input__actions .wui-chat-input__config-trigger:hover:not(:disabled) {
  background: var(--wui-color-subtle-hover);
}
.wui-chat-input__actions .wui-chat-input__config-trigger:active:not(:disabled),
.wui-chat-input__actions
  .wui-chat-input__config-trigger[aria-expanded='true']:not(:disabled) {
  background: var(--wui-color-subtle-active);
}
.wui-chat-input__actions .wui-chat-input__config-trigger:focus-visible {
  outline: var(--wui-focus-width) solid var(--wui-color-focus);
  outline-offset: var(--wui-focus-offset);
}
.wui-chat-input__actions .wui-chat-input__config-trigger:disabled {
  color: var(--wui-color-disabled-text);
  cursor: default;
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
.wui-chat-input__config-menu,
.wui-chat-input__config-submenu {
  box-sizing: border-box;
  position: fixed;
  inset: auto;
  margin: 0;
  padding: var(--wui-space-1);
  inline-size: max-content;
  min-inline-size: min(14rem, calc(100vw - 1rem));
  max-inline-size: calc(100vw - 1rem);
  max-block-size: calc(100dvh - 1rem);
  overflow: auto;
  z-index: 100;
  border: var(--wui-border-width) solid var(--wui-color-border);
  border-radius: var(--wui-radius-control);
  background: var(--wui-color-surface);
  color: var(--wui-color-text);
  font-family: var(--wui-font-family);
  font-size: var(--wui-font-size-control);
  line-height: var(--wui-line-height-control);
  box-shadow: 0 4px 16px
    color-mix(in srgb, var(--wui-color-text) 12%, transparent);
}
.wui-chat-input__config-submenu {
  z-index: 101;
}
.wui-chat-input__config-menu .wui-chat-input__config-item,
.wui-chat-input__config-submenu .wui-chat-input__config-choice {
  display: flex;
  align-items: center;
  gap: var(--wui-space-2);
  inline-size: 100%;
  min-inline-size: 0;
  min-block-size: 2.25rem;
  border: 0;
  border-radius: var(--wui-radius-control);
  padding: var(--wui-space-2) var(--wui-space-3);
  text-align: start;
  white-space: normal;
  font: inherit;
  background: transparent;
  color: inherit;
  cursor: pointer;
}
.wui-chat-input__config-menu .wui-chat-input__config-item {
  justify-content: space-between;
  gap: var(--wui-space-4);
}
.wui-chat-input__config-menu .wui-chat-input__config-item:hover,
.wui-chat-input__config-menu .wui-chat-input__config-item:focus-visible,
.wui-chat-input__config-menu .wui-chat-input__config-item[aria-expanded='true'],
.wui-chat-input__config-submenu .wui-chat-input__config-choice:hover,
.wui-chat-input__config-submenu .wui-chat-input__config-choice:focus-visible {
  background: var(--wui-color-action-highlight);
}
.wui-chat-input__config-menu .wui-chat-input__config-item:focus-visible,
.wui-chat-input__config-submenu .wui-chat-input__config-choice:focus-visible {
  outline: var(--wui-focus-width) solid var(--wui-color-focus);
  outline-offset: calc(-1 * var(--wui-focus-width));
}
.wui-chat-input__config-item-value {
  display: inline-flex;
  align-items: center;
  gap: var(--wui-space-1);
  color: var(--wui-color-disabled-text);
}
.wui-chat-input__config-check {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: none;
  inline-size: 1rem;
  block-size: 1rem;
  color: var(--wui-color-primary);
}
.wui-chat-input__config-check svg {
  inline-size: 1rem;
  block-size: 1rem;
}
.wui-chat-input__config-choice-text {
  display: flex;
  flex-direction: column;
  min-inline-size: 0;
}
.wui-chat-input__config-choice-label,
.wui-chat-input__config-choice-desc {
  overflow-wrap: anywhere;
}
.wui-chat-input__config-choice-desc {
  color: var(--wui-color-disabled-text);
}
@media (forced-colors: active) {
  .wui-chat-input__actions .wui-chat-input__config-trigger {
    border-color: ButtonText;
  }
  .wui-chat-input__actions .wui-chat-input__config-trigger:disabled {
    border-color: GrayText;
    color: GrayText;
  }
  .wui-chat-input__actions .wui-chat-input__config-trigger:focus-visible {
    outline-color: Highlight;
  }
  .wui-chat-input__config-menu,
  .wui-chat-input__config-submenu {
    border-color: CanvasText;
    box-shadow: none;
  }
  .wui-chat-input__config-menu .wui-chat-input__config-item:focus-visible,
  .wui-chat-input__config-submenu .wui-chat-input__config-choice:focus-visible {
    outline-color: Highlight;
  }
}
.wui-chat-input__error {
  color: var(--wui-color-error);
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
