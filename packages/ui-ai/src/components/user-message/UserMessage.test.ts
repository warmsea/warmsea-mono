import { mount } from '@vue/test-utils';
import { createCommentVNode, createSSRApp, createTextVNode, h } from 'vue';
import { renderToString } from 'vue/server-renderer';
import { afterEach, describe, expect, it } from 'vitest';
import * as library from '../../index';
import UserMessage from './UserMessage.vue';

const wrappers: { unmount(): void }[] = [];
afterEach(() => wrappers.splice(0).forEach((wrapper) => wrapper.unmount()));

function render(
  props: Record<string, unknown> = {},
  slots: Record<string, () => unknown> = {},
  attrs: Record<string, unknown> = {},
) {
  const wrapper = mount(UserMessage, { props, slots, attrs });
  wrappers.push(wrapper);
  return wrapper;
}

describe('UserMessage', () => {
  it('exports UserMessage from the package index and renders a semantic article with default aria-label', () => {
    expect(library).toHaveProperty('UserMessage', UserMessage);
    const wrapper = render({ content: 'Hello there' });
    const article = wrapper.get('article.wui-user-message');
    expect(article.attributes('aria-label')).toBe('User message');
    expect(wrapper.get('.wui-user-message__text').text()).toBe('Hello there');
    expect(wrapper.find('.wui-user-message__attachments').exists()).toBe(false);
    expect(wrapper.find('.wui-user-message__footer').exists()).toBe(false);
  });

  it('supports a custom accessible label and forwards root attributes', () => {
    const wrapper = render(
      { content: 'Hi', label: 'Message from Alice' },
      {},
      { class: 'custom-message', dir: 'rtl', 'data-testid': 'alice-msg' },
    );
    const article = wrapper.get('article.wui-user-message');
    expect(article.attributes('aria-label')).toBe('Message from Alice');
    expect(article.classes()).toContain('custom-message');
    expect(article.attributes('dir')).toBe('rtl');
    expect(article.attributes('data-testid')).toBe('alice-msg');
  });

  it('prefers the default slot over the content prop when provided', () => {
    const wrapper = render(
      { content: 'Fallback text' },
      { default: () => h('strong', 'Rich content') },
    );
    expect(wrapper.get('.wui-user-message__bubble').text()).toBe(
      'Rich content',
    );
    expect(wrapper.find('.wui-user-message__text').exists()).toBe(false);
  });

  it('preserves whitespace and newlines in the content prop without trimming', () => {
    const raw = '  Line 1\nLine 2  ';
    const wrapper = render({ content: raw });
    expect(wrapper.get('.wui-user-message__text').element.textContent).toBe(
      raw,
    );
  });

  it('renders optional attachments above and footer below the bubble', () => {
    const wrapper = render(
      { content: 'Please review these files.' },
      {
        attachments: () => h('span', { class: 'chip' }, 'report.pdf'),
        footer: () => h('time', { datetime: '2026-12-02T12:00:00Z' }, '12:00'),
      },
    );
    const children = Array.from(wrapper.get('article').element.children).map(
      (el) => el.className,
    );
    expect(children).toEqual([
      'wui-user-message__attachments',
      'wui-user-message__bubble',
      'wui-user-message__footer',
    ]);
    expect(wrapper.get('.wui-user-message__attachments').text()).toBe(
      'report.pdf',
    );
    expect(wrapper.get('.wui-user-message__footer').text()).toBe('12:00');
  });

  it('omits attachments and footer wrappers when slots contain only comments or whitespace', () => {
    const wrapper = render(
      { content: 'Plain message' },
      {
        attachments: () => createCommentVNode('v-if'),
        footer: () => createTextVNode('  \n '),
      },
    );
    expect(wrapper.find('.wui-user-message__attachments').exists()).toBe(false);
    expect(wrapper.find('.wui-user-message__footer').exists()).toBe(false);
  });

  it('renders cleanly during SSR without accessing browser globals', async () => {
    const app = createSSRApp({
      render: () =>
        h(
          UserMessage,
          { content: 'SSR message', label: 'Sent message' },
          {
            attachments: () => h('span', 'spec.md'),
            footer: () => h('span', 'Just now'),
          },
        ),
    });
    const html = await renderToString(app);
    expect(html).toContain('aria-label="Sent message"');
    expect(html).toContain('wui-user-message__bubble');
    expect(html).toContain('SSR message');
    expect(html).toContain('spec.md');
    expect(html).toContain('Just now');
  });
});
