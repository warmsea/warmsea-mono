<script setup lang="ts">
import {
  computed,
  nextTick,
  onBeforeUnmount,
  onMounted,
  ref,
  watch,
} from 'vue';
import { Button } from '@warmsea/ui-vue';

export interface ChatTranscriptProps {
  label?: string;
  jumpToLatestLabel?: string;
  empty?: boolean;
  streaming?: boolean;
}

const props = withDefaults(defineProps<ChatTranscriptProps>(), {
  label: 'Conversation',
  jumpToLatestLabel: 'Jump to latest',
  empty: false,
  streaming: false,
});

defineSlots<{
  default?(): unknown;
  empty?(): unknown;
}>();

const BOTTOM_THRESHOLD_PX = 48;

const viewport = ref<HTMLElement>();
const content = ref<HTMLElement>();
const following = ref(true);
const showJumpToLatest = ref(false);

const resolvedLabel = computed(() => props.label.trim() || 'Conversation');
const resolvedJumpToLatestLabel = computed(
  () => props.jumpToLatestLabel.trim() || 'Jump to latest',
);

let lastScrollTop = 0;
let autoScrollingToBottom = false;
let autoScrollTimer: ReturnType<typeof setTimeout> | undefined;
let pendingScrollSyncFrame: number | undefined;
let contentResizeObserver: ResizeObserver | undefined;
let viewportResizeObserver: ResizeObserver | undefined;
let contentMutationObserver: MutationObserver | undefined;

function distanceFromBottom(element: HTMLElement): number {
  return Math.max(
    0,
    element.scrollHeight - element.clientHeight - element.scrollTop,
  );
}

function isNearBottom(element: HTMLElement): boolean {
  return distanceFromBottom(element) <= BOTTOM_THRESHOLD_PX;
}

function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

function clearAutoScrollGuard() {
  autoScrollingToBottom = false;
  if (autoScrollTimer !== undefined) {
    clearTimeout(autoScrollTimer);
    autoScrollTimer = undefined;
  }
}

function cancelScheduledScrollSync() {
  if (
    pendingScrollSyncFrame !== undefined &&
    typeof cancelAnimationFrame === 'function'
  ) {
    cancelAnimationFrame(pendingScrollSyncFrame);
  }
  pendingScrollSyncFrame = undefined;
}

function scheduleScrollSync() {
  if (pendingScrollSyncFrame !== undefined) return;
  if (typeof requestAnimationFrame !== 'function') {
    syncScrollForContentChange();
    return;
  }
  pendingScrollSyncFrame = requestAnimationFrame(() => {
    pendingScrollSyncFrame = undefined;
    syncScrollForContentChange();
  });
}

function performScroll(element: HTMLElement, behavior: ScrollBehavior) {
  const target = element.scrollHeight;
  if (behavior === 'smooth' && typeof element.scrollTo === 'function') {
    autoScrollingToBottom = true;
    if (autoScrollTimer !== undefined) clearTimeout(autoScrollTimer);
    autoScrollTimer = setTimeout(clearAutoScrollGuard, 600);
    element.scrollTo({ top: target, behavior: 'smooth' });
  } else {
    clearAutoScrollGuard();
    if (typeof element.scrollTo === 'function') {
      element.scrollTo({ top: target, behavior: 'auto' });
    }
    element.scrollTop = target;
  }
  lastScrollTop = element.scrollTop;
}

function scrollToBottom(options?: { behavior?: ScrollBehavior }) {
  cancelScheduledScrollSync();
  following.value = true;
  showJumpToLatest.value = false;
  const element = viewport.value;
  if (!element) return;
  const behavior =
    options?.behavior ?? (prefersReducedMotion() ? 'auto' : 'smooth');
  performScroll(element, behavior);
}

function handleJumpToLatest() {
  scrollToBottom();
}

function syncScrollForContentChange() {
  const element = viewport.value;
  if (!element || props.empty) return;
  if (following.value) {
    performScroll(element, 'auto');
    showJumpToLatest.value = false;
  } else {
    const near = isNearBottom(element);
    if (near) {
      following.value = true;
      showJumpToLatest.value = false;
    } else {
      showJumpToLatest.value = true;
    }
  }
}

function onScroll() {
  const element = viewport.value;
  if (!element || props.empty) return;
  const currentScrollTop = element.scrollTop;
  const near = isNearBottom(element);

  if (autoScrollingToBottom) {
    if (near) {
      clearAutoScrollGuard();
      following.value = true;
      showJumpToLatest.value = false;
    } else if (currentScrollTop < lastScrollTop - 2) {
      clearAutoScrollGuard();
      following.value = false;
      showJumpToLatest.value = true;
    }
    lastScrollTop = currentScrollTop;
    return;
  }

  lastScrollTop = currentScrollTop;
  if (near) {
    following.value = true;
    showJumpToLatest.value = false;
  } else {
    following.value = false;
    showJumpToLatest.value = true;
  }
}

function onScrollEnd() {
  if (autoScrollingToBottom) {
    clearAutoScrollGuard();
    onScroll();
  }
}

function disconnectContentObservers() {
  contentResizeObserver?.disconnect();
  contentResizeObserver = undefined;
  contentMutationObserver?.disconnect();
  contentMutationObserver = undefined;
}

function observeContent() {
  disconnectContentObservers();
  const target = content.value;
  if (!target) return;
  if (typeof ResizeObserver !== 'undefined') {
    contentResizeObserver = new ResizeObserver(() => {
      scheduleScrollSync();
    });
    contentResizeObserver.observe(target);
  }
  if (typeof MutationObserver !== 'undefined') {
    contentMutationObserver = new MutationObserver(() => {
      scheduleScrollSync();
    });
    contentMutationObserver.observe(target, {
      childList: true,
      subtree: true,
      characterData: true,
    });
  }
}

watch(
  () => props.empty,
  (isEmpty) => {
    if (isEmpty) {
      clearAutoScrollGuard();
      cancelScheduledScrollSync();
      disconnectContentObservers();
      following.value = true;
      showJumpToLatest.value = false;
    } else {
      void nextTick(() => {
        observeContent();
        syncScrollForContentChange();
      });
    }
  },
  { flush: 'post' },
);

onMounted(() => {
  const element = viewport.value;
  if (element) {
    if (typeof ResizeObserver !== 'undefined') {
      viewportResizeObserver = new ResizeObserver(() => {
        scheduleScrollSync();
      });
      viewportResizeObserver.observe(element);
    }
    if (!props.empty) {
      observeContent();
      performScroll(element, 'auto');
    }
  }
});

onBeforeUnmount(() => {
  clearAutoScrollGuard();
  cancelScheduledScrollSync();
  disconnectContentObservers();
  viewportResizeObserver?.disconnect();
  viewportResizeObserver = undefined;
});

defineExpose({ scrollToBottom });
</script>

<template>
  <div class="wui-chat-transcript">
    <div
      ref="viewport"
      class="wui-chat-transcript__viewport"
      role="log"
      :aria-live="streaming ? 'off' : 'polite'"
      aria-relevant="additions"
      :aria-busy="streaming ? 'true' : undefined"
      :aria-label="resolvedLabel"
      :data-streaming="streaming ? 'true' : undefined"
      tabindex="0"
      @scroll="onScroll"
      @scrollend="onScrollEnd"
    >
      <div v-if="empty" class="wui-chat-transcript__empty">
        <slot name="empty" />
      </div>
      <div v-else ref="content" class="wui-chat-transcript__content">
        <slot />
      </div>
    </div>
    <div v-if="showJumpToLatest && !empty" class="wui-chat-transcript__jump">
      <span class="wui-chat-transcript__jump-surface">
        <Button
          type="button"
          size="small"
          variant="outlined"
          @click="handleJumpToLatest"
        >
          {{ resolvedJumpToLatestLabel }}
        </Button>
      </span>
    </div>
  </div>
</template>

<style>
.wui-chat-transcript {
  position: relative;
  display: flex;
  flex-direction: column;
  min-block-size: 0;
  min-inline-size: 0;
  background: var(--wui-color-surface);
  color: var(--wui-color-text);
  font-family: var(--wui-font-family);
}

.wui-chat-transcript__viewport {
  box-sizing: border-box;
  flex: 1 1 auto;
  min-block-size: 0;
  overflow-x: hidden;
  overflow-y: auto;
  overscroll-behavior-y: contain;
  padding-block: var(--wui-space-4);
  padding-inline: var(--wui-space-4);
}

.wui-chat-transcript__viewport:focus-visible {
  outline: var(--wui-focus-width) solid var(--wui-color-focus);
  outline-offset: calc(var(--wui-focus-width) * -1);
}

.wui-chat-transcript__content {
  display: flex;
  flex-direction: column;
  gap: var(--wui-space-4);
  inline-size: 100%;
  max-inline-size: var(--wui-chat-transcript-max-inline-size, 48rem);
  min-inline-size: 0;
  margin-inline: auto;
}

.wui-chat-transcript__empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  min-block-size: 100%;
  inline-size: 100%;
  max-inline-size: var(--wui-chat-transcript-max-inline-size, 48rem);
  min-inline-size: 0;
  margin-inline: auto;
}

.wui-chat-transcript__jump {
  position: absolute;
  inset-block-end: var(--wui-space-4);
  inset-inline: 0;
  z-index: 1;
  display: flex;
  justify-content: center;
  pointer-events: none;
}

.wui-chat-transcript__jump-surface {
  display: inline-flex;
  border-radius: var(--wui-radius-control);
  box-shadow: 0 2px 8px var(--wui-color-shadow);
  pointer-events: auto;
}

@media (forced-colors: active) {
  .wui-chat-transcript__jump-surface {
    box-shadow: none;
  }
}
</style>
