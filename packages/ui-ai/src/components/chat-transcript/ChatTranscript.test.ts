import { flushPromises, mount } from '@vue/test-utils';
import { h, nextTick, ref } from 'vue';
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as library from '../../index';
import ChatTranscript from './ChatTranscript.vue';

const wrappers: { unmount(): void }[] = [];
afterEach(() => {
  wrappers.splice(0).forEach((wrapper) => wrapper.unmount());
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function setScrollMetrics(
  element: HTMLElement,
  metrics: { scrollHeight: number; clientHeight: number; scrollTop: number },
) {
  let scrollHeight = metrics.scrollHeight;
  let clientHeight = metrics.clientHeight;
  let scrollTop = metrics.scrollTop;

  Object.defineProperty(element, 'scrollHeight', {
    configurable: true,
    get: () => scrollHeight,
    set: (value: number) => {
      scrollHeight = value;
    },
  });
  Object.defineProperty(element, 'clientHeight', {
    configurable: true,
    get: () => clientHeight,
    set: (value: number) => {
      clientHeight = value;
    },
  });
  Object.defineProperty(element, 'scrollTop', {
    configurable: true,
    get: () => scrollTop,
    set: (value: number) => {
      scrollTop = Math.max(0, Math.min(value, scrollHeight));
    },
  });

  return {
    setHeight(nextHeight: number) {
      scrollHeight = nextHeight;
    },
    setScrollTop(nextTop: number) {
      scrollTop = nextTop;
    },
    getScrollTop() {
      return scrollTop;
    },
  };
}

async function flushAnimationFrame() {
  await new Promise<void>((resolve) => {
    requestAnimationFrame(() => resolve());
  });
}

describe('ChatTranscript', () => {
  it('exports ChatTranscript and renders an accessible log region with defaults', () => {
    expect(library).toHaveProperty('ChatTranscript', ChatTranscript);
    const wrapper = mount(ChatTranscript, {
      slots: { default: () => h('p', 'Hello') },
    });
    wrappers.push(wrapper);

    const viewport = wrapper.get('[role="log"]');
    expect(viewport.attributes('aria-live')).toBe('polite');
    expect(viewport.attributes('aria-relevant')).toBe('additions');
    expect(viewport.attributes('aria-busy')).toBeUndefined();
    expect(viewport.attributes('aria-label')).toBe('Conversation');
    expect(viewport.attributes('tabindex')).toBe('0');
    expect(wrapper.text()).toContain('Hello');
    expect(wrapper.find('button').exists()).toBe(false);
  });

  it('suppresses live-region chatter while streaming and restores polite announcements when idle', async () => {
    const wrapper = mount(ChatTranscript, {
      props: { streaming: true },
      slots: { default: () => h('p', 'Streaming chunk') },
    });
    wrappers.push(wrapper);

    const viewport = wrapper.get('[role="log"]');
    expect(viewport.attributes('aria-live')).toBe('off');
    expect(viewport.attributes('aria-busy')).toBe('true');
    expect(viewport.attributes('aria-relevant')).toBe('additions');
    expect(viewport.attributes('data-streaming')).toBe('true');

    await wrapper.setProps({ streaming: false });
    expect(viewport.attributes('aria-live')).toBe('polite');
    expect(viewport.attributes('aria-busy')).toBeUndefined();
    expect(viewport.attributes('data-streaming')).toBeUndefined();
  });

  it('supports custom labels and falls back to defaults for whitespace-only labels', async () => {
    const wrapper = mount(ChatTranscript, {
      props: { label: 'Support thread', jumpToLatestLabel: 'Latest messages' },
      slots: { default: () => h('p', 'Message') },
    });
    wrappers.push(wrapper);

    const viewport = wrapper.get('[role="log"]');
    expect(viewport.attributes('aria-label')).toBe('Support thread');

    setScrollMetrics(viewport.element as HTMLElement, {
      scrollHeight: 1200,
      clientHeight: 300,
      scrollTop: 100,
    });
    await viewport.trigger('scroll');
    expect(wrapper.get('button').text()).toBe('Latest messages');

    await wrapper.setProps({ label: '   ', jumpToLatestLabel: '   ' });
    expect(viewport.attributes('aria-label')).toBe('Conversation');
    expect(wrapper.get('button').text()).toBe('Jump to latest');
  });

  it('renders the empty slot when empty is true and hides the jump button', async () => {
    const wrapper = mount(ChatTranscript, {
      props: { empty: true },
      slots: {
        default: () => h('p', 'Turn 1'),
        empty: () => h('p', 'No messages yet'),
      },
    });
    wrappers.push(wrapper);

    expect(wrapper.find('.wui-chat-transcript__empty').exists()).toBe(true);
    expect(wrapper.find('.wui-chat-transcript__content').exists()).toBe(false);
    expect(wrapper.text()).toContain('No messages yet');
    expect(wrapper.text()).not.toContain('Turn 1');
    expect(wrapper.find('button').exists()).toBe(false);

    await wrapper.setProps({ empty: false });
    expect(wrapper.find('.wui-chat-transcript__empty').exists()).toBe(false);
    expect(wrapper.find('.wui-chat-transcript__content').exists()).toBe(true);
    expect(wrapper.text()).toContain('Turn 1');
  });

  it('sticks to bottom on new content when following and pauses when scrolled up', async () => {
    const messages = ref(['Message 1', 'Message 2']);
    const wrapper = mount(
      () =>
        h(ChatTranscript, null, {
          default: () =>
            messages.value.map((text, index) => h('p', { key: index }, text)),
        }),
      { attachTo: document.body },
    );
    wrappers.push(wrapper);

    const viewport = wrapper.get('[role="log"]');
    const metrics = setScrollMetrics(viewport.element as HTMLElement, {
      scrollHeight: 1000,
      clientHeight: 300,
      scrollTop: 700,
    });

    // Grow content while following
    metrics.setHeight(1300);
    messages.value.push('Message 3');
    await nextTick();
    await flushPromises();
    await flushAnimationFrame();
    expect(metrics.getScrollTop()).toBe(1300);
    expect(wrapper.find('button').exists()).toBe(false);

    // User scrolls up
    metrics.setScrollTop(200);
    await viewport.trigger('scroll');
    const jumpSurface = wrapper.get('.wui-chat-transcript__jump-surface');
    const jumpButton = jumpSurface.get('button');
    expect(jumpButton.classes()).toContain('wui-button--small');
    expect(jumpButton.classes()).not.toContain(
      'wui-chat-transcript__jump-button',
    );
    expect(jumpButton.text()).toBe('Jump to latest');

    // New content arrives while paused: should NOT auto-scroll
    metrics.setHeight(1600);
    messages.value.push('Message 4');
    await nextTick();
    await flushPromises();
    await flushAnimationFrame();
    expect(metrics.getScrollTop()).toBe(200);
    expect(wrapper.find('button').exists()).toBe(true);

    // User scrolls back near bottom manually: resumes following and hides button
    metrics.setScrollTop(1280);
    await viewport.trigger('scroll');
    expect(wrapper.find('button').exists()).toBe(false);

    metrics.setHeight(1900);
    messages.value.push('Message 5');
    await nextTick();
    await flushPromises();
    await flushAnimationFrame();
    expect(metrics.getScrollTop()).toBe(1900);
  });

  it('respects prefers-reduced-motion when clicking Jump to latest and calling scrollToBottom()', async () => {
    let reducedMotion = false;
    vi.stubGlobal(
      'matchMedia',
      vi.fn(
        (query: string) =>
          ({
            matches:
              query === '(prefers-reduced-motion: reduce)' && reducedMotion,
            media: query,
            onchange: null,
            addListener: vi.fn(),
            removeListener: vi.fn(),
            addEventListener: vi.fn(),
            removeEventListener: vi.fn(),
            dispatchEvent: vi.fn(),
          }) as MediaQueryList,
      ),
    );

    const wrapper = mount(ChatTranscript, {
      slots: { default: () => h('p', 'Hello') },
    });
    wrappers.push(wrapper);

    const viewport = wrapper.get('[role="log"]');
    const el = viewport.element as HTMLElement;
    const metrics = setScrollMetrics(el, {
      scrollHeight: 1500,
      clientHeight: 300,
      scrollTop: 100,
    });
    const scrollToSpy = vi.fn((options?: ScrollToOptions | number) => {
      if (typeof options === 'object' && options?.top !== undefined) {
        metrics.setScrollTop(options.top);
      }
    });
    el.scrollTo = scrollToSpy as unknown as typeof el.scrollTo;

    await viewport.trigger('scroll');
    await wrapper.get('button').trigger('click');

    expect(scrollToSpy).toHaveBeenLastCalledWith({
      top: 1500,
      behavior: 'smooth',
    });
    expect(wrapper.find('button').exists()).toBe(false);

    // Now enable reduced motion and call exposed scrollToBottom()
    reducedMotion = true;
    metrics.setScrollTop(100);
    await viewport.trigger('scroll');
    expect(wrapper.find('button').exists()).toBe(true);

    wrapper.vm.scrollToBottom();
    await nextTick();
    expect(scrollToSpy).toHaveBeenLastCalledWith({
      top: 1500,
      behavior: 'auto',
    });
    expect(wrapper.find('button').exists()).toBe(false);
  });

  it('cancels smooth auto-scroll when the user scrolls upward mid-animation', async () => {
    vi.stubGlobal(
      'matchMedia',
      vi.fn(
        (query: string) =>
          ({
            matches: false,
            media: query,
            onchange: null,
            addListener: vi.fn(),
            removeListener: vi.fn(),
            addEventListener: vi.fn(),
            removeEventListener: vi.fn(),
            dispatchEvent: vi.fn(),
          }) as MediaQueryList,
      ),
    );

    const wrapper = mount(ChatTranscript, {
      slots: { default: () => h('p', 'Hello') },
    });
    wrappers.push(wrapper);

    const viewport = wrapper.get('[role="log"]');
    const el = viewport.element as HTMLElement;
    const metrics = setScrollMetrics(el, {
      scrollHeight: 1500,
      clientHeight: 300,
      scrollTop: 400,
    });
    el.scrollTo = vi.fn() as unknown as typeof el.scrollTo;

    await viewport.trigger('scroll');
    await wrapper.get('button').trigger('click');
    expect(wrapper.find('button').exists()).toBe(false);

    // Mid-animation scroll event moving downward keeps following
    metrics.setScrollTop(600);
    await viewport.trigger('scroll');
    expect(wrapper.find('button').exists()).toBe(false);

    // User interrupts by scrolling upward
    metrics.setScrollTop(500);
    await viewport.trigger('scroll');
    expect(wrapper.find('button').exists()).toBe(true);
  });

  it('coalesces rapid observer updates into a single requestAnimationFrame scroll sync', async () => {
    const frameCallbacks: FrameRequestCallback[] = [];
    let nextFrameId = 0;
    const rafSpy = vi.fn((cb: FrameRequestCallback) => {
      frameCallbacks.push(cb);
      return ++nextFrameId;
    });
    const cancelRafSpy = vi.fn();
    vi.stubGlobal('requestAnimationFrame', rafSpy);
    vi.stubGlobal('cancelAnimationFrame', cancelRafSpy);

    const messages = ref(['Message 1']);
    const wrapper = mount(
      () =>
        h(ChatTranscript, null, {
          default: () =>
            messages.value.map((text, index) => h('p', { key: index }, text)),
        }),
      { attachTo: document.body },
    );
    wrappers.push(wrapper);

    const viewport = wrapper.get('[role="log"]');
    const el = viewport.element as HTMLElement;
    const metrics = setScrollMetrics(el, {
      scrollHeight: 1000,
      clientHeight: 300,
      scrollTop: 700,
    });
    const scrollToSpy = vi.fn((options?: ScrollToOptions | number) => {
      if (typeof options === 'object' && options?.top !== undefined) {
        metrics.setScrollTop(options.top);
      }
    });
    el.scrollTo = scrollToSpy as unknown as typeof el.scrollTo;

    // Trigger multiple rapid DOM mutations before the next animation frame
    metrics.setHeight(1100);
    messages.value.push('Chunk 1');
    await nextTick();
    await flushPromises();

    metrics.setHeight(1200);
    messages.value.push('Chunk 2');
    await nextTick();
    await flushPromises();

    metrics.setHeight(1300);
    messages.value.push('Chunk 3');
    await nextTick();
    await flushPromises();

    expect(rafSpy).toHaveBeenCalledTimes(1);
    expect(scrollToSpy).not.toHaveBeenCalled();

    // Flush the scheduled animation frame
    frameCallbacks.shift()?.(16);
    expect(scrollToSpy).toHaveBeenCalledTimes(1);
    expect(metrics.getScrollTop()).toBe(1300);

    // Queue another update and unmount before the frame fires -> must cancel rAF
    metrics.setHeight(1400);
    messages.value.push('Chunk 4');
    await nextTick();
    await flushPromises();
    expect(rafSpy).toHaveBeenCalledTimes(2);

    wrapper.unmount();
    expect(cancelRafSpy).toHaveBeenCalledWith(2);
  });
});
