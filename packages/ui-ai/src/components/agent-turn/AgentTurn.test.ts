import { mount } from '@vue/test-utils';
import { createCommentVNode, createTextVNode, h } from 'vue';
import { afterEach, describe, expect, it } from 'vitest';
import * as library from '../../index';
import AgentTurn from './AgentTurn.vue';

const wrappers: { unmount(): void }[] = [];
afterEach(() => wrappers.splice(0).forEach((wrapper) => wrapper.unmount()));

function render(
  props: Record<string, unknown> = {},
  slots: Record<string, () => unknown> = {},
  attrs: Record<string, unknown> = {},
) {
  const wrapper = mount(AgentTurn, {
    props,
    slots,
    attrs,
  });
  wrappers.push(wrapper);
  return wrapper;
}

describe('AgentTurn', () => {
  it('is exported from the package entry and renders a semantic article with default accessible name', () => {
    expect(library).toHaveProperty('AgentTurn', AgentTurn);
    const wrapper = render({}, { default: () => h('p', 'Hello from agent.') });
    const article = wrapper.get('article.wui-agent-turn');
    expect(article.attributes('aria-label')).toBe('Assistant response');
    expect(article.attributes('aria-busy')).toBeUndefined();
    expect(article.attributes('data-streaming')).toBeUndefined();
    expect(article.classes()).not.toContain('wui-agent-turn--streaming');
  });

  it('uses a custom label for aria-label', () => {
    const wrapper = render({ label: 'Code review response' });
    expect(wrapper.get('article').attributes('aria-label')).toBe(
      'Code review response',
    );
  });

  it('renders heterogeneous default slot blocks in chronological order', () => {
    const wrapper = render(
      {},
      {
        default: () => [
          h('div', { 'data-block': 'reasoning' }, 'Thinking...'),
          h('p', { 'data-block': 'prose' }, 'Checking the workspace.'),
          h('div', { 'data-block': 'tool' }, 'Read packages/ui-ai/README.md'),
          h('p', { 'data-block': 'prose-2' }, 'Everything looks consistent.'),
        ],
      },
    );
    const body = wrapper.get('.wui-agent-turn__body');
    const order = body
      .findAll('[data-block]')
      .map((node) => node.attributes('data-block'));
    expect(order).toEqual(['reasoning', 'prose', 'tool', 'prose-2']);
  });

  it('renders optional header and footer slots only when provided', () => {
    const bare = render({}, { default: () => h('p', 'Body only') });
    expect(bare.find('header.wui-agent-turn__header').exists()).toBe(false);
    expect(bare.find('footer.wui-agent-turn__footer').exists()).toBe(false);

    const full = render(
      {},
      {
        header: () => h('span', 'Assistant · 12:00'),
        default: () => h('p', 'Response content'),
        footer: () => h('button', { type: 'button' }, 'Copy'),
      },
    );
    expect(full.get('header.wui-agent-turn__header').text()).toBe(
      'Assistant · 12:00',
    );
    expect(full.get('footer.wui-agent-turn__footer').text()).toBe('Copy');
  });

  it('omits header and footer wrappers when slots contain only comments or whitespace', () => {
    const commentSlots = render(
      {},
      {
        header: () => createCommentVNode('v-if'),
        default: () => h('p', 'Body only'),
        footer: () => createCommentVNode('v-if'),
      },
    );
    expect(commentSlots.find('header.wui-agent-turn__header').exists()).toBe(
      false,
    );
    expect(commentSlots.find('footer.wui-agent-turn__footer').exists()).toBe(
      false,
    );

    const whitespaceSlots = render(
      {},
      {
        header: () => createTextVNode('   \n  '),
        default: () => h('p', 'Body only'),
        footer: () => createTextVNode(' \t '),
      },
    );
    expect(whitespaceSlots.find('header.wui-agent-turn__header').exists()).toBe(
      false,
    );
    expect(whitespaceSlots.find('footer.wui-agent-turn__footer').exists()).toBe(
      false,
    );
  });

  it('toggles aria-busy, data-streaming, and streaming class with the streaming prop', async () => {
    const wrapper = render({ streaming: true });
    const article = wrapper.get('article');
    expect(article.attributes('aria-busy')).toBe('true');
    expect(article.attributes('data-streaming')).toBe('true');
    expect(article.classes()).toContain('wui-agent-turn--streaming');

    await wrapper.setProps({ streaming: false });
    expect(article.attributes('aria-busy')).toBeUndefined();
    expect(article.attributes('data-streaming')).toBeUndefined();
    expect(article.classes()).not.toContain('wui-agent-turn--streaming');
  });

  it('forwards native attributes and merges consumer classes onto the root article', () => {
    const wrapper = render(
      {},
      { default: () => h('p', 'RTL content') },
      { id: 'turn-1', class: 'custom-turn', dir: 'rtl', 'data-turn': '42' },
    );
    const article = wrapper.get('article');
    expect(article.attributes('id')).toBe('turn-1');
    expect(article.attributes('dir')).toBe('rtl');
    expect(article.attributes('data-turn')).toBe('42');
    expect(article.classes()).toContain('wui-agent-turn');
    expect(article.classes()).toContain('custom-turn');
  });
});
