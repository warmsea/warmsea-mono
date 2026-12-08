import { createCommentVNode, h, nextTick, ref } from 'vue';
import { afterEach, describe, expect, it } from 'vitest';
import { mount, type VueWrapper } from '@vue/test-utils';
import ChatComposer from './ChatComposer.vue';

const wrappers: VueWrapper[] = [];

afterEach(() => {
  while (wrappers.length) wrappers.pop()?.unmount();
});

describe('ChatComposer', () => {
  it('renders only the body when optional slots are omitted or empty', () => {
    const wrapper = mount(ChatComposer, {
      slots: {
        default: () => h('div', { class: 'input-stub' }, 'Input'),
        header: () => [createCommentVNode('v-if')],
        'footer-start': () => [],
        'footer-end': () => [createCommentVNode('v-if')],
      },
    });
    wrappers.push(wrapper);

    expect(wrapper.classes()).toContain('wui-chat-composer');
    expect(wrapper.find('.wui-chat-composer__header').exists()).toBe(false);
    expect(wrapper.find('.wui-chat-composer__body .input-stub').exists()).toBe(
      true,
    );
    expect(wrapper.find('.wui-chat-composer__footer').exists()).toBe(false);
  });

  it('renders header, body, footer-start, and footer-end in order', () => {
    const wrapper = mount(ChatComposer, {
      attrs: { 'aria-label': 'Prompt composer' },
      slots: {
        header: () => h('div', { class: 'banner' }, 'Banner'),
        default: () => h('div', { class: 'input-stub' }, 'Input'),
        'footer-start': () => h('span', { class: 'status' }, 'Ready'),
        'footer-end': () => h('span', { class: 'picker' }, 'Model'),
      },
    });
    wrappers.push(wrapper);

    expect(wrapper.attributes('aria-label')).toBe('Prompt composer');
    expect(wrapper.get('.wui-chat-composer__header').text()).toBe('Banner');
    expect(wrapper.get('.wui-chat-composer__body').text()).toBe('Input');
    expect(wrapper.get('.wui-chat-composer__footer-start').text()).toBe(
      'Ready',
    );
    expect(wrapper.get('.wui-chat-composer__footer-end').text()).toBe('Model');
  });

  it('reactively toggles header and footer wrappers when slot content appears and disappears', async () => {
    const showHeader = ref(false);
    const showFooterEnd = ref(false);

    const wrapper = mount(ChatComposer, {
      slots: {
        header: () =>
          showHeader.value
            ? h('div', 'Reply banner')
            : createCommentVNode('v-if'),
        default: () => h('div', 'Input'),
        'footer-end': () =>
          showFooterEnd.value
            ? h('button', { type: 'button' }, 'Mode')
            : createCommentVNode('v-if'),
      },
    });
    wrappers.push(wrapper);

    expect(wrapper.find('.wui-chat-composer__header').exists()).toBe(false);
    expect(wrapper.find('.wui-chat-composer__footer').exists()).toBe(false);

    showHeader.value = true;
    showFooterEnd.value = true;
    await nextTick();

    expect(wrapper.find('.wui-chat-composer__header').exists()).toBe(true);
    expect(wrapper.find('.wui-chat-composer__footer').exists()).toBe(true);
    expect(wrapper.find('.wui-chat-composer__footer-start').exists()).toBe(
      false,
    );
    expect(wrapper.find('.wui-chat-composer__footer-end').exists()).toBe(true);

    showFooterEnd.value = false;
    await nextTick();
    expect(wrapper.find('.wui-chat-composer__footer').exists()).toBe(false);
  });
});
