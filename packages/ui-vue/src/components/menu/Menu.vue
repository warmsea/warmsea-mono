<script setup lang="ts">
import {
  computed,
  nextTick,
  onBeforeUnmount,
  onMounted,
  ref,
  useId,
  watch,
  type VNode,
} from 'vue';

export interface MenuItem {
  id: string;
  label: string;
  description?: string;
  value?: string;
  checked?: boolean;
  disabled?: boolean;
  children?: readonly MenuItem[];
}
export interface MenuProps {
  label: string;
  items: readonly MenuItem[];
  disabled?: boolean;
}
export interface MenuTriggerProps {
  'aria-haspopup': 'menu';
  'aria-expanded': boolean;
  'aria-controls': string;
  disabled: boolean;
  onClick: (event: MouseEvent) => void;
  onKeydown: (event: KeyboardEvent) => void;
}
export interface MenuTriggerSlotProps {
  triggerProps: MenuTriggerProps;
  opened: boolean;
}
interface SubmenuLevel {
  depth: number;
  parentId: string;
  id: string;
  label: string;
  items: readonly MenuItem[];
}
const props = withDefaults(defineProps<MenuProps>(), {
  disabled: false,
});
const emit = defineEmits<{ select: [item: MenuItem] }>();
defineSlots<{
  trigger: (props: MenuTriggerSlotProps) => VNode[];
}>();
const id = `wui-menu-${useId()}`;
const root = ref<HTMLElement>();
const menu = ref<HTMLElement>();
const opened = ref(false);
const supported = ref(false);
const openSubmenuIds = ref<string[]>([]);
const submenuEls = new Map<number, HTMLElement>();
let invoker: HTMLElement | undefined;
let observer: ResizeObserver | undefined;
let mutationObserver: MutationObserver | undefined;
let focusedPath: { depth: number; id: string } | undefined;
let generation = 0;
let frame: number | undefined;

function hasSubmenu(item: MenuItem): boolean {
  return Boolean(item.children?.length);
}
function hasCheckable(list: readonly MenuItem[]): boolean {
  return list.some((item) => item.checked !== undefined);
}
const openSubmenus = computed<SubmenuLevel[]>(() => {
  if (!opened.value) return [];
  const levels: SubmenuLevel[] = [];
  let current: readonly MenuItem[] = props.items;
  for (let i = 0; i < openSubmenuIds.value.length; i++) {
    const parentId = openSubmenuIds.value[i];
    const parent = current.find(
      (item) => item.id === parentId && !item.disabled && hasSubmenu(item),
    );
    if (!parent?.children?.length) break;
    levels.push({
      depth: i + 1,
      parentId: parent.id,
      id: `${id}-sub-${i + 1}`,
      label: parent.label,
      items: parent.children,
    });
    current = parent.children;
  }
  return levels;
});
function setSubmenuEl(depth: number, el: unknown) {
  if (el instanceof HTMLElement) submenuEls.set(depth, el);
  else submenuEls.delete(depth);
}
function menuElAt(depth: number): HTMLElement | undefined {
  return depth === 0 ? menu.value : submenuEls.get(depth);
}
function itemsAt(depth: number): readonly MenuItem[] {
  if (depth === 0) return props.items;
  return openSubmenus.value[depth - 1]?.items ?? [];
}
function buttons(surface: HTMLElement | undefined = menu.value) {
  return Array.from(
    surface?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') ?? [],
  );
}
function findItemButton(
  surface: HTMLElement | undefined,
  itemId: string,
): HTMLButtonElement | undefined {
  if (!surface) return undefined;
  return Array.from(surface.querySelectorAll<HTMLButtonElement>('button')).find(
    (button) => button.dataset.wuiMenuItemId === itemId,
  );
}
function setStyle(element: HTMLElement, property: string, value: string) {
  if (element.style.getPropertyValue(property) !== value)
    element.style.setProperty(property, value);
}
function hideSubmenuPopoversFrom(fromDepth: number) {
  for (let d = openSubmenuIds.value.length; d >= fromDepth; d--) {
    const el = submenuEls.get(d);
    if (el) {
      observer?.unobserve(el);
      if (typeof el.hidePopover === 'function') {
        try {
          if (el.matches(':popover-open')) el.hidePopover();
        } catch {
          el.hidePopover();
        }
      }
    }
  }
}
function closeSubmenusFrom(fromDepth: number, focusParent = false) {
  if (openSubmenuIds.value.length < fromDepth) return;
  const parentId = focusParent
    ? openSubmenuIds.value[fromDepth - 1]
    : undefined;
  const parentDepth = fromDepth - 1;
  hideSubmenuPopoversFrom(fromDepth);
  openSubmenuIds.value = openSubmenuIds.value.slice(0, fromDepth - 1);
  if (focusParent && parentId) {
    const parentBtn = findItemButton(menuElAt(parentDepth), parentId);
    if (parentBtn && !parentBtn.disabled) parentBtn.focus();
  }
}
function isDisabledElement(element: HTMLElement): boolean {
  return (
    element.matches(':disabled') ||
    element.getAttribute('aria-disabled') === 'true'
  );
}
function position() {
  const surface = menu.value;
  if (!opened.value || !surface || !invoker) return;
  const trigger = invoker.getBoundingClientRect();
  const triggerStyle = window.getComputedStyle(invoker);
  if (
    !invoker.isConnected ||
    isDisabledElement(invoker) ||
    !trigger.width ||
    !trigger.height ||
    triggerStyle.visibility === 'hidden' ||
    triggerStyle.visibility === 'collapse'
  ) {
    close(false);
    return;
  }
  const viewport = window.visualViewport;
  const x = viewport?.offsetLeft ?? 0;
  const y = viewport?.offsetTop ?? 0;
  const width = viewport?.width ?? document.documentElement.clientWidth;
  const height = viewport?.height ?? document.documentElement.clientHeight;
  setStyle(surface, 'max-width', `min(20rem, ${Math.max(0, width - 16)}px)`);
  setStyle(surface, 'max-height', `${Math.max(0, height - 16)}px`);
  const box = surface.getBoundingClientRect();
  const rtl = triggerStyle.direction === 'rtl';
  const left = Math.max(
    x + 8,
    Math.min(
      rtl ? trigger.left : trigger.right - box.width,
      x + width - box.width - 8,
    ),
  );
  const preferredTop =
    trigger.bottom + box.height + 8 <= y + height
      ? trigger.bottom + 4
      : trigger.top - box.height - 4;
  const top = Math.max(
    y + 8,
    Math.min(preferredTop, y + height - box.height - 8),
  );
  setStyle(surface, 'left', `${left}px`);
  setStyle(surface, 'top', `${top}px`);

  for (const sub of openSubmenus.value) {
    const subEl = submenuEls.get(sub.depth);
    const parentPopup = menuElAt(sub.depth - 1);
    const parentBtn = findItemButton(parentPopup, sub.parentId);
    if (!subEl || !parentPopup || !parentBtn) continue;
    setStyle(subEl, 'max-width', `min(20rem, ${Math.max(0, width - 16)}px)`);
    setStyle(subEl, 'max-height', `${Math.max(0, height - 16)}px`);
    const parentRect = parentPopup.getBoundingClientRect();
    const anchorRect = parentBtn.getBoundingClientRect();
    const subBox = subEl.getBoundingClientRect();
    const gap = 4;
    const preferredSubLeft = rtl
      ? parentRect.left - gap - subBox.width >= x + 8
        ? parentRect.left - subBox.width - gap
        : parentRect.right + gap
      : parentRect.right + gap + subBox.width + 8 <= x + width
        ? parentRect.right + gap
        : parentRect.left - subBox.width - gap;
    const subLeft = Math.max(
      x + 8,
      Math.min(preferredSubLeft, x + width - subBox.width - 8),
    );
    const subTop = Math.max(
      y + 8,
      Math.min(anchorRect.top - 4, y + height - subBox.height - 8),
    );
    setStyle(subEl, 'left', `${subLeft}px`);
    setStyle(subEl, 'top', `${subTop}px`);
  }
}
function isOwnedPopupNode(node: Node): boolean {
  if (menu.value && (node === menu.value || menu.value.contains(node)))
    return true;
  for (const subEl of submenuEls.values()) {
    if (node === subEl || subEl.contains(node)) return true;
  }
  return false;
}
function schedulePosition() {
  if (!opened.value || frame !== undefined) return;
  const current = generation;
  frame = window.requestAnimationFrame(() => {
    if (current !== generation || !opened.value) return;
    frame = undefined;
    position();
  });
}
function close(focus = true) {
  generation++;
  if (frame !== undefined) window.cancelAnimationFrame(frame);
  frame = undefined;
  if (!opened.value) return;
  hideSubmenuPopoversFrom(1);
  openSubmenuIds.value = [];
  opened.value = false;
  focusedPath = undefined;
  observer?.disconnect();
  observer = undefined;
  mutationObserver?.disconnect();
  mutationObserver = undefined;
  document.removeEventListener('pointerdown', outside, true);
  document.removeEventListener('focusin', outside);
  window.removeEventListener('resize', schedulePosition);
  window.removeEventListener('scroll', schedulePosition, true);
  window.visualViewport?.removeEventListener('resize', schedulePosition);
  window.visualViewport?.removeEventListener('scroll', schedulePosition);
  menu.value?.hidePopover?.();
  if (focus && invoker?.isConnected && !isDisabledElement(invoker))
    invoker.focus();
}
async function open(event: Event, last = false) {
  const target =
    event.currentTarget instanceof HTMLElement
      ? event.currentTarget
      : undefined;
  if (props.disabled || !target || isDisabledElement(target)) return;
  invoker = target;
  if (opened.value) return;
  const current = ++generation;
  opened.value = true;
  openSubmenuIds.value = [];
  await nextTick();
  if (current !== generation || !opened.value || !menu.value?.isConnected)
    return;
  menu.value?.showPopover?.();
  position();
  if (current !== generation || !opened.value) return;
  document.addEventListener('pointerdown', outside, true);
  document.addEventListener('focusin', outside);
  window.addEventListener('resize', schedulePosition);
  window.addEventListener('scroll', schedulePosition, true);
  window.visualViewport?.addEventListener('resize', schedulePosition);
  window.visualViewport?.addEventListener('scroll', schedulePosition);
  if (typeof ResizeObserver !== 'undefined') {
    observer = new ResizeObserver(() => {
      if (current === generation) schedulePosition();
    });
    observer.observe(invoker);
    observer.observe(menu.value);
  }
  if (typeof MutationObserver !== 'undefined') {
    const observedRoot =
      root.value?.getRootNode() instanceof ShadowRoot
        ? (root.value.getRootNode() as ShadowRoot)
        : document.documentElement;
    if (observedRoot) {
      mutationObserver = new MutationObserver((records) => {
        if (current !== generation) return;
        if (records.every((record) => isOwnedPopupNode(record.target))) return;
        schedulePosition();
      });
      mutationObserver.observe(observedRoot, {
        attributes: true,
        attributeFilter: ['style', 'class', 'dir', 'hidden', 'disabled'],
        childList: true,
        subtree: true,
      });
    }
  }
  const targets = buttons();
  ((last ? targets.at(-1) : targets[0]) ?? menu.value)?.focus();
}
async function openSubmenu(depth: number, item: MenuItem, focusFirst = false) {
  if (!opened.value || props.disabled || item.disabled || !hasSubmenu(item))
    return;
  const targetDepth = depth + 1;
  if (
    openSubmenuIds.value[depth] === item.id &&
    openSubmenuIds.value.length === targetDepth
  ) {
    if (focusFirst) {
      const subEl = submenuEls.get(targetDepth);
      if (subEl) (buttons(subEl)[0] ?? subEl).focus();
    }
    return;
  }
  const current = generation;
  hideSubmenuPopoversFrom(targetDepth);
  openSubmenuIds.value = [...openSubmenuIds.value.slice(0, depth), item.id];
  await nextTick();
  if (
    current !== generation ||
    !opened.value ||
    openSubmenuIds.value[depth] !== item.id
  )
    return;
  const subEl = submenuEls.get(targetDepth);
  if (!subEl?.isConnected) return;
  if (typeof subEl.showPopover === 'function') {
    try {
      if (!subEl.matches(':popover-open')) subEl.showPopover();
    } catch {
      subEl.showPopover();
    }
  }
  observer?.observe(subEl);
  position();
  if (current !== generation || !opened.value) return;
  if (focusFirst) (buttons(subEl)[0] ?? subEl).focus();
}
function toggle(event: MouseEvent) {
  if (opened.value) close();
  else void open(event);
}
function onTriggerKeydown(event: KeyboardEvent) {
  if (event.key === 'ArrowDown') {
    event.preventDefault();
    void open(event);
  } else if (event.key === 'ArrowUp') {
    event.preventDefault();
    void open(event, true);
  }
}
const triggerProps = computed<MenuTriggerProps>(() => ({
  'aria-haspopup': 'menu',
  'aria-expanded': opened.value,
  'aria-controls': id,
  disabled: props.disabled,
  onClick: toggle,
  onKeydown: onTriggerKeydown,
}));
function keydown(event: KeyboardEvent, depth: number) {
  const surface = menuElAt(depth);
  if (!surface) return;
  const targets = buttons(surface);
  const index = targets.indexOf(document.activeElement as HTMLButtonElement);
  const key = event.key;
  const rtl = window.getComputedStyle(surface).direction === 'rtl';
  const openKey = rtl ? 'ArrowLeft' : 'ArrowRight';
  const closeKey = rtl ? 'ArrowRight' : 'ArrowLeft';
  if (key === 'Escape') {
    event.preventDefault();
    event.stopPropagation();
    if (depth > 0) closeSubmenusFrom(depth, true);
    else close();
  } else if (key === 'Tab') {
    close();
  } else if (key === openKey) {
    const active = targets[index];
    const itemId = active?.dataset.wuiMenuItemId;
    const item = itemsAt(depth).find((entry) => entry.id === itemId);
    if (item && !item.disabled && hasSubmenu(item)) {
      event.preventDefault();
      void openSubmenu(depth, item, true);
    }
  } else if (key === closeKey) {
    if (depth > 0) {
      event.preventDefault();
      closeSubmenusFrom(depth, true);
    }
  } else if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(key)) {
    event.preventDefault();
    if (!targets.length) return;
    const next =
      key === 'Home'
        ? 0
        : key === 'End'
          ? targets.length - 1
          : (index + (key === 'ArrowDown' ? 1 : -1) + targets.length) %
            targets.length;
    const target = targets[next];
    if (target) {
      if (openSubmenuIds.value.length > depth)
        closeSubmenusFrom(depth + 1, false);
      target.focus();
    }
  } else if (
    key.length === 1 &&
    key !== ' ' &&
    !event.isComposing &&
    !event.ctrlKey &&
    !event.metaKey &&
    !event.altKey
  ) {
    const ordered = [
      ...targets.slice(index + 1),
      ...targets.slice(0, index + 1),
    ];
    const match = ordered.find((button) =>
      (
        button.querySelector('.wui-menu__label')?.textContent ??
        button.textContent
      )
        ?.trim()
        .toLowerCase()
        .startsWith(key.toLowerCase()),
    );
    if (match) {
      event.preventDefault();
      if (openSubmenuIds.value.length > depth)
        closeSubmenusFrom(depth + 1, false);
      match.focus();
    }
  }
}
function outside(event: Event) {
  if (opened.value && !root.value?.contains(event.target as Node)) close(false);
}
function toggled(event: Event) {
  if (
    (event as Event & { newState: string }).newState === 'closed' &&
    !menu.value?.matches(':popover-open')
  )
    close(false);
}
function subToggled(event: Event, depth: number) {
  if (
    (event as Event & { newState: string }).newState === 'closed' &&
    !submenuEls.get(depth)?.matches(':popover-open')
  )
    closeSubmenusFrom(depth, false);
}
function onItemPointerEnter(
  event: PointerEvent,
  depth: number,
  item: MenuItem,
) {
  if (!opened.value || props.disabled || event.pointerType === 'touch') return;
  if (!item.disabled && hasSubmenu(item)) {
    void openSubmenu(depth, item, false);
  } else if (openSubmenuIds.value.length > depth) {
    closeSubmenusFrom(depth + 1, false);
  }
}
function onItemClick(depth: number, item: MenuItem) {
  if (!opened.value || props.disabled || item.disabled) return;
  if (hasSubmenu(item)) {
    void openSubmenu(depth, item, true);
    return;
  }
  close();
  emit('select', item);
}
watch(
  () => [props.disabled, props.items],
  () => {
    if (!opened.value) return;
    if (props.disabled) {
      close(false);
      return;
    }
    const validDepth = openSubmenus.value.length;
    if (openSubmenuIds.value.length > validDepth) {
      hideSubmenuPopoversFrom(validDepth + 1);
      openSubmenuIds.value = openSubmenuIds.value.slice(0, validDepth);
    }
    const focusDepth = focusedPath?.depth ?? 0;
    if (focusDepth > validDepth) {
      const fallbackSurface = menuElAt(validDepth) ?? menu.value;
      (buttons(fallbackSurface)[0] ?? fallbackSurface)?.focus();
    } else {
      const list = itemsAt(focusDepth);
      const current = list.find((item) => item.id === focusedPath?.id);
      if (!current || current.disabled) {
        const surface = menuElAt(focusDepth) ?? menu.value;
        (buttons(surface)[0] ?? surface)?.focus();
      }
    }
    position();
  },
  { deep: true, flush: 'post' },
);
onMounted(() => {
  supported.value = typeof menu.value?.showPopover === 'function';
});
onBeforeUnmount(() => {
  close(false);
});
</script>

<template>
  <span ref="root" class="wui-menu">
    <slot name="trigger" :trigger-props="triggerProps" :opened="opened" />
    <div
      v-show="opened"
      :id="id"
      ref="menu"
      class="wui-menu__popup"
      :popover="supported ? 'manual' : undefined"
      role="menu"
      tabindex="-1"
      :aria-label="label"
      @keydown="keydown($event, 0)"
      @toggle="toggled"
    >
      <button
        v-for="item in items"
        :key="item.id"
        type="button"
        class="wui-menu__item"
        :class="{
          'wui-menu__item--submenu-open': openSubmenuIds[0] === item.id,
        }"
        :role="item.checked !== undefined ? 'menuitemradio' : 'menuitem'"
        :aria-checked="item.checked"
        :aria-haspopup="hasSubmenu(item) ? 'menu' : undefined"
        :aria-expanded="
          hasSubmenu(item) ? openSubmenuIds[0] === item.id : undefined
        "
        :aria-controls="
          hasSubmenu(item) && openSubmenuIds[0] === item.id
            ? `${id}-sub-1`
            : undefined
        "
        :data-wui-menu-item-id="item.id"
        tabindex="-1"
        :disabled="item.disabled"
        @focus="focusedPath = { depth: 0, id: item.id }"
        @pointerenter="onItemPointerEnter($event, 0, item)"
        @click="onItemClick(0, item)"
      >
        <span
          v-if="hasCheckable(items)"
          class="wui-menu__check"
          aria-hidden="true"
        >
          <svg
            v-if="item.checked"
            viewBox="0 0 16 16"
            fill="none"
            focusable="false"
          >
            <path
              d="M3.5 8.5 6.5 11.5 12.5 4.5"
              stroke="currentColor"
              stroke-width="1.75"
              stroke-linecap="round"
              stroke-linejoin="round"
            />
          </svg>
        </span>
        <span class="wui-menu__content">
          <span class="wui-menu__label">{{ item.label }}</span>
          <span v-if="item.description" class="wui-menu__description">{{
            item.description
          }}</span>
        </span>
        <span v-if="item.value" class="wui-menu__value">{{ item.value }}</span>
        <span
          v-if="hasSubmenu(item)"
          class="wui-menu__chevron"
          aria-hidden="true"
        >
          <svg viewBox="0 0 16 16" fill="none" focusable="false">
            <path
              d="M6 3.5 10.5 8 6 12.5"
              stroke="currentColor"
              stroke-width="1.75"
              stroke-linecap="round"
              stroke-linejoin="round"
            />
          </svg>
        </span>
      </button>
    </div>
    <div
      v-for="sub in openSubmenus"
      :id="sub.id"
      :key="`${sub.depth}-${sub.parentId}`"
      :ref="(el) => setSubmenuEl(sub.depth, el)"
      class="wui-menu__popup wui-menu__submenu"
      :popover="supported ? 'manual' : undefined"
      role="menu"
      tabindex="-1"
      :aria-label="sub.label"
      @keydown="keydown($event, sub.depth)"
      @toggle="subToggled($event, sub.depth)"
    >
      <button
        v-for="item in sub.items"
        :key="item.id"
        type="button"
        class="wui-menu__item"
        :class="{
          'wui-menu__item--submenu-open': openSubmenuIds[sub.depth] === item.id,
        }"
        :role="item.checked !== undefined ? 'menuitemradio' : 'menuitem'"
        :aria-checked="item.checked"
        :aria-haspopup="hasSubmenu(item) ? 'menu' : undefined"
        :aria-expanded="
          hasSubmenu(item) ? openSubmenuIds[sub.depth] === item.id : undefined
        "
        :aria-controls="
          hasSubmenu(item) && openSubmenuIds[sub.depth] === item.id
            ? `${id}-sub-${sub.depth + 1}`
            : undefined
        "
        :data-wui-menu-item-id="item.id"
        tabindex="-1"
        :disabled="item.disabled"
        @focus="focusedPath = { depth: sub.depth, id: item.id }"
        @pointerenter="onItemPointerEnter($event, sub.depth, item)"
        @click="onItemClick(sub.depth, item)"
      >
        <span
          v-if="hasCheckable(sub.items)"
          class="wui-menu__check"
          aria-hidden="true"
        >
          <svg
            v-if="item.checked"
            viewBox="0 0 16 16"
            fill="none"
            focusable="false"
          >
            <path
              d="M3.5 8.5 6.5 11.5 12.5 4.5"
              stroke="currentColor"
              stroke-width="1.75"
              stroke-linecap="round"
              stroke-linejoin="round"
            />
          </svg>
        </span>
        <span class="wui-menu__content">
          <span class="wui-menu__label">{{ item.label }}</span>
          <span v-if="item.description" class="wui-menu__description">{{
            item.description
          }}</span>
        </span>
        <span v-if="item.value" class="wui-menu__value">{{ item.value }}</span>
        <span
          v-if="hasSubmenu(item)"
          class="wui-menu__chevron"
          aria-hidden="true"
        >
          <svg viewBox="0 0 16 16" fill="none" focusable="false">
            <path
              d="M6 3.5 10.5 8 6 12.5"
              stroke="currentColor"
              stroke-width="1.75"
              stroke-linecap="round"
              stroke-linejoin="round"
            />
          </svg>
        </span>
      </button>
    </div>
  </span>
</template>

<style>
.wui-menu {
  display: inline-flex;
}
.wui-menu__popup {
  box-sizing: border-box;
  position: fixed;
  inset: auto;
  margin: 0;
  padding: var(--wui-space-1);
  inline-size: max-content;
  min-inline-size: min(11rem, calc(100vw - 1rem));
  max-inline-size: min(20rem, calc(100vw - 1rem));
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
  box-shadow: 0 4px 16px var(--wui-color-shadow);
}
.wui-menu__popup button {
  display: flex;
  align-items: flex-start;
  gap: var(--wui-space-2);
  inline-size: 100%;
  border: 0;
  border-radius: var(--wui-radius-control);
  padding: var(--wui-space-2) var(--wui-space-3);
  text-align: start;
  white-space: normal;
  overflow-wrap: anywhere;
  font: inherit;
  background: transparent;
  color: inherit;
  cursor: pointer;
}
.wui-menu__popup button:hover:not(:disabled),
.wui-menu__popup button:focus-visible,
.wui-menu__item--submenu-open:not(:disabled) {
  background: var(--wui-color-action-highlight);
}
.wui-menu__popup button:focus-visible {
  outline: var(--wui-focus-width) solid var(--wui-color-focus);
  outline-offset: calc(-1 * var(--wui-focus-width));
}
.wui-menu__popup button:disabled {
  color: var(--wui-color-disabled-text);
  cursor: default;
}
.wui-menu__popup button:disabled .wui-menu__chevron,
.wui-menu__popup button:disabled .wui-menu__description,
.wui-menu__popup button:disabled .wui-menu__value {
  color: inherit;
}
.wui-menu__check,
.wui-menu__chevron {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  inline-size: 1rem;
  block-size: 1.428em;
}
.wui-menu__chevron {
  color: var(--wui-color-text-muted);
}
.wui-menu__check svg,
.wui-menu__chevron svg {
  inline-size: 1em;
  block-size: 1em;
}
.wui-menu__chevron:dir(rtl) svg {
  transform: scaleX(-1);
}
.wui-menu__content {
  display: flex;
  flex-direction: column;
  gap: 0.125rem;
  flex: 1;
  min-inline-size: 0;
}
.wui-menu__description {
  font-size: var(--wui-font-size-control-small);
  line-height: var(--wui-line-height-control);
  color: var(--wui-color-text-muted);
}
.wui-menu__value {
  display: inline-flex;
  align-items: center;
  flex-shrink: 0;
  block-size: 1.428em;
  font-size: var(--wui-font-size-control-small);
  line-height: var(--wui-line-height-control);
  color: var(--wui-color-text-muted);
}
@media (forced-colors: active) {
  .wui-menu__popup {
    border-color: CanvasText;
    box-shadow: none;
  }
  .wui-menu__popup button:focus-visible {
    outline-color: Highlight;
  }
  .wui-menu__popup button:disabled {
    color: GrayText;
  }
  .wui-menu__chevron,
  .wui-menu__description,
  .wui-menu__value {
    color: inherit;
  }
}
</style>
