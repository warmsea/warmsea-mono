import { mount } from '@vue/test-utils';
import { createCommentVNode, h } from 'vue';
import { afterEach, describe, expect, it } from 'vitest';
import * as library from '../../index';
import ReasoningBlock from './ReasoningBlock.vue';

const wrappers: { unmount(): void }[] = [];
afterEach(() => wrappers.splice(0).forEach((wrapper) => wrapper.unmount()));

function render(
  props: Record<string, unknown> = {},
  slots: Record<string, () => unknown> = {},
  attrs: Record<string, unknown> = {},
) {
  const wrapper = mount(ReasoningBlock, {
    props,
    slots,
    attrs,
  });
  wrappers.push(wrapper);
  return wrapper;
}

describe('ReasoningBlock', () => {
  it('is exported from the package entry and renders a static status row when no content or slot is provided', () => {
    expect(library).toHaveProperty('ReasoningBlock', ReasoningBlock);
    const wrapper = render();
    const root = wrapper.get('.wui-reasoning-block');
    expect(root.attributes('aria-busy')).toBeUndefined();
    expect(root.attributes('data-thinking')).toBeUndefined();
    expect(root.attributes('data-open')).toBeUndefined();
    expect(wrapper.find('button').exists()).toBe(false);
    expect(wrapper.find('.wui-reasoning-block__panel').exists()).toBe(false);
    expect(wrapper.get('.wui-reasoning-block__status').text()).toBe('Thought');
  });

  it('defaults summary to Thinking… and sets aria-busy and active indicator when thinking is true', async () => {
    const wrapper = render({ thinking: true });
    const root = wrapper.get('.wui-reasoning-block');
    expect(root.attributes('aria-busy')).toBe('true');
    expect(root.attributes('data-thinking')).toBe('true');
    expect(root.classes()).toContain('wui-reasoning-block--thinking');
    expect(wrapper.get('.wui-reasoning-block__summary').text()).toBe(
      'Thinking…',
    );
    expect(
      wrapper.get('.wui-reasoning-block__indicator').attributes('aria-hidden'),
    ).toBe('true');

    await wrapper.setProps({ thinking: false });
    expect(root.attributes('aria-busy')).toBeUndefined();
    expect(root.attributes('data-thinking')).toBeUndefined();
    expect(root.classes()).not.toContain('wui-reasoning-block--thinking');
    expect(wrapper.find('.wui-reasoning-block__indicator').exists()).toBe(
      false,
    );
    expect(wrapper.get('.wui-reasoning-block__summary').text()).toBe('Thought');
  });

  it('uses custom summary text when provided', () => {
    const wrapper = render({ summary: 'Thought for 9s', thinking: false });
    expect(wrapper.get('.wui-reasoning-block__summary').text()).toBe(
      'Thought for 9s',
    );

    const active = render({
      summary: 'Analyzing workspace…',
      thinking: true,
    });
    expect(active.get('.wui-reasoning-block__summary').text()).toBe(
      'Analyzing workspace…',
    );
  });

  it('renders an expandable disclosure when content is provided and toggles uncontrolled state', async () => {
    const wrapper = render({
      summary: 'Thought for 4s',
      content: 'Checked package exports and token usage.',
    });
    const root = wrapper.get('.wui-reasoning-block');
    const button = wrapper.get('button.wui-reasoning-block__trigger');
    const panel = wrapper.get('.wui-reasoning-block__panel');
    const panelId = panel.attributes('id');

    expect(button.attributes('type')).toBe('button');
    expect(button.attributes('aria-expanded')).toBe('false');
    expect(panelId).toBeTruthy();
    expect(button.attributes('aria-controls')).toBe(panelId);
    expect(panel.attributes('hidden')).toBeDefined();
    expect(root.attributes('data-open')).toBeUndefined();

    await button.trigger('click');
    expect(button.attributes('aria-expanded')).toBe('true');
    expect(panel.attributes('hidden')).toBeUndefined();
    expect(root.attributes('data-open')).toBe('true');
    expect(root.classes()).toContain('wui-reasoning-block--open');
    expect(panel.get('.wui-reasoning-block__text').text()).toBe(
      'Checked package exports and token usage.',
    );
    expect(wrapper.emitted('update:open')).toEqual([[true]]);

    await button.trigger('click');
    expect(button.attributes('aria-expanded')).toBe('false');
    expect(panel.attributes('hidden')).toBeDefined();
    expect(root.attributes('data-open')).toBeUndefined();
    expect(wrapper.emitted('update:open')).toEqual([[true], [false]]);
  });

  it('respects defaultOpen in uncontrolled mode', () => {
    const wrapper = render({
      content: 'Initial expanded reasoning.',
      defaultOpen: true,
    });
    expect(wrapper.get('button').attributes('aria-expanded')).toBe('true');
    expect(
      wrapper.get('.wui-reasoning-block__panel').attributes('hidden'),
    ).toBeUndefined();
  });

  it('supports controlled open prop via update:open without mutating internal state', async () => {
    const wrapper = render({
      summary: 'Thought for 9s',
      content: 'Controlled reasoning text.',
      open: false,
    });
    const button = wrapper.get('button.wui-reasoning-block__trigger');
    const panel = wrapper.get('.wui-reasoning-block__panel');

    expect(button.attributes('aria-expanded')).toBe('false');
    expect(panel.attributes('hidden')).toBeDefined();

    await button.trigger('click');
    expect(wrapper.emitted('update:open')).toEqual([[true]]);
    expect(button.attributes('aria-expanded')).toBe('false');
    expect(panel.attributes('hidden')).toBeDefined();

    await wrapper.setProps({ open: true });
    expect(button.attributes('aria-expanded')).toBe('true');
    expect(panel.attributes('hidden')).toBeUndefined();

    await button.trigger('click');
    expect(wrapper.emitted('update:open')).toEqual([[true], [false]]);
    expect(button.attributes('aria-expanded')).toBe('true');
  });

  it('prefers default slot over content prop and treats empty or comment-only slots as non-expandable', () => {
    const withSlot = render(
      { content: 'Fallback text', defaultOpen: true },
      { default: () => h('p', { 'data-slot': 'custom' }, 'Rich reasoning') },
    );
    expect(withSlot.get('[data-slot="custom"]').text()).toBe('Rich reasoning');
    expect(withSlot.find('.wui-reasoning-block__text').exists()).toBe(false);

    const emptySlot = render(
      { content: '' },
      { default: () => createCommentVNode('v-if') },
    );
    expect(emptySlot.find('button').exists()).toBe(false);
    expect(emptySlot.find('.wui-reasoning-block__status').exists()).toBe(true);
  });

  it('forwards native attributes and merges consumer classes onto the root element', () => {
    const wrapper = render(
      { content: 'RTL reasoning' },
      {},
      {
        id: 'reasoning-1',
        class: 'custom-reasoning',
        dir: 'rtl',
        'data-step': '1',
      },
    );
    const root = wrapper.get('.wui-reasoning-block');
    expect(root.attributes('id')).toBe('reasoning-1');
    expect(root.attributes('dir')).toBe('rtl');
    expect(root.attributes('data-step')).toBe('1');
    expect(root.classes()).toContain('wui-reasoning-block');
    expect(root.classes()).toContain('custom-reasoning');
  });
});
