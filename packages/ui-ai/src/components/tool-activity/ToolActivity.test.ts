import { mount } from '@vue/test-utils';
import { createCommentVNode, createTextVNode, h } from 'vue';
import { afterEach, describe, expect, it } from 'vitest';
import * as library from '../../index';
import ToolActivity, { type ToolActivityItem } from './ToolActivity.vue';

const wrappers: { unmount(): void }[] = [];
afterEach(() => wrappers.splice(0).forEach((wrapper) => wrapper.unmount()));

function render(
  props: {
    summary: string;
    status?: 'running' | 'completed' | 'error';
    meta?: string;
    open?: boolean;
    defaultOpen?: boolean;
    items?: ToolActivityItem[];
  },
  slots: Record<string, () => unknown> = {},
  attrs: Record<string, unknown> = {},
) {
  const wrapper = mount(ToolActivity, {
    props,
    slots,
    attrs,
  });
  wrappers.push(wrapper);
  return wrapper;
}

describe('ToolActivity', () => {
  it('is exported from the package entry and renders a non-expandable row when neither items nor default slot is provided', () => {
    expect(library).toHaveProperty('ToolActivity', ToolActivity);
    const wrapper = render({
      summary: 'Created ToolActivity.vue',
      meta: '+289',
      status: 'completed',
    });
    expect(wrapper.find('button.wui-tool-activity__trigger').exists()).toBe(
      false,
    );
    expect(wrapper.find('.wui-tool-activity__panel').exists()).toBe(false);
    expect(wrapper.get('.wui-tool-activity__row').text()).toContain(
      'Created ToolActivity.vue',
    );
    expect(wrapper.get('.wui-tool-activity__meta').text()).toBe('+289');
    expect(wrapper.get('.wui-tool-activity').attributes('data-status')).toBe(
      'completed',
    );
    expect(wrapper.get('.wui-tool-activity__sr-only').text()).toContain(
      'Completed',
    );
  });

  it('toggles uncontrollably from defaultOpen and emits update:open when items are provided', async () => {
    const items: ToolActivityItem[] = [
      { id: '1', summary: 'Read package.json', status: 'completed' },
      { id: '2', summary: 'Run tests', status: 'running', meta: '1.2s' },
    ];
    const wrapper = render({
      summary: 'Start server and 1 other tool call',
      status: 'running',
      items,
      defaultOpen: false,
    });

    const trigger = wrapper.get('button.wui-tool-activity__trigger');
    const panel = wrapper.get('.wui-tool-activity__panel');
    expect(trigger.attributes('aria-expanded')).toBe('false');
    expect(panel.attributes('id')).toBeTruthy();
    expect(trigger.attributes('aria-controls')).toBe(panel.attributes('id'));
    expect(panel.attributes('hidden')).toBeDefined();

    await trigger.trigger('click');
    expect(trigger.attributes('aria-expanded')).toBe('true');
    expect(wrapper.emitted('update:open')).toEqual([[true]]);
    expect(wrapper.get('.wui-tool-activity').attributes('data-open')).toBe(
      'true',
    );
    expect(panel.attributes('hidden')).toBeUndefined();

    expect(trigger.attributes('aria-controls')).toBe(panel.attributes('id'));
    const renderedItems = panel.findAll('.wui-tool-activity__item');
    expect(renderedItems).toHaveLength(2);
    expect(renderedItems[0].text()).toContain('Read package.json');
    expect(renderedItems[1].text()).toContain('Run tests');
    expect(renderedItems[1].text()).toContain('1.2s');

    await trigger.trigger('click');
    expect(trigger.attributes('aria-expanded')).toBe('false');
    expect(wrapper.emitted('update:open')).toEqual([[true], [false]]);
    expect(panel.attributes('hidden')).toBeDefined();
  });

  it('respects defaultOpen=true when open is uncontrolled', () => {
    const wrapper = render(
      {
        summary: 'Inspect diff',
        defaultOpen: true,
      },
      {
        default: () => h('pre', 'diff --git a/file.ts b/file.ts'),
      },
    );
    expect(
      wrapper
        .get('button.wui-tool-activity__trigger')
        .attributes('aria-expanded'),
    ).toBe('true');
    expect(wrapper.get('.wui-tool-activity__content').text()).toContain(
      'diff --git a/file.ts b/file.ts',
    );
  });

  it('supports controlled open state without mutating locally until parent updates', async () => {
    const wrapper = render(
      {
        summary: 'Run linter',
        status: 'error',
        open: false,
        defaultOpen: true,
      },
      {
        default: () => h('p', 'ESLint reported 1 error.'),
      },
    );
    const trigger = wrapper.get('button.wui-tool-activity__trigger');
    const panel = wrapper.get('.wui-tool-activity__panel');
    expect(trigger.attributes('aria-expanded')).toBe('false');
    expect(trigger.attributes('aria-controls')).toBe(panel.attributes('id'));
    expect(panel.attributes('hidden')).toBeDefined();

    await trigger.trigger('click');
    expect(wrapper.emitted('update:open')).toEqual([[true]]);
    expect(trigger.attributes('aria-expanded')).toBe('false');
    expect(panel.attributes('hidden')).toBeDefined();

    await wrapper.setProps({ open: true });
    expect(trigger.attributes('aria-expanded')).toBe('true');
    expect(panel.attributes('hidden')).toBeUndefined();
    expect(wrapper.get('.wui-tool-activity__content').text()).toBe(
      'ESLint reported 1 error.',
    );
  });

  it('treats comment-only and whitespace-only default slots as non-expandable', () => {
    const commentSlot = render(
      { summary: 'Read file', status: 'completed' },
      { default: () => createCommentVNode('v-if') },
    );
    expect(commentSlot.find('button.wui-tool-activity__trigger').exists()).toBe(
      false,
    );
    expect(commentSlot.find('.wui-tool-activity__panel').exists()).toBe(false);
    expect(commentSlot.find('.wui-tool-activity__row').exists()).toBe(true);

    const whitespaceSlot = render(
      { summary: 'Read file', status: 'completed' },
      { default: () => createTextVNode('   \n  ') },
    );
    expect(
      whitespaceSlot.find('button.wui-tool-activity__trigger').exists(),
    ).toBe(false);
    expect(whitespaceSlot.find('.wui-tool-activity__panel').exists()).toBe(
      false,
    );
  });

  it('renders both grouped items and default slot content together when both are provided', () => {
    const wrapper = render(
      {
        summary: 'Build and test',
        open: true,
        items: [{ summary: 'vite build', status: 'completed', meta: '0.8s' }],
      },
      {
        default: () => h('code', 'Exit code 0'),
      },
    );
    expect(wrapper.findAll('.wui-tool-activity__item')).toHaveLength(1);
    expect(wrapper.get('.wui-tool-activity__content').text()).toBe(
      'Exit code 0',
    );
  });

  it('forwards native attributes and merges consumer classes onto the root', () => {
    const wrapper = render(
      { summary: 'Check status' },
      {},
      { id: 'tool-1', class: 'custom-tool', dir: 'rtl', 'data-call': 'abc' },
    );
    const root = wrapper.get('.wui-tool-activity');
    expect(root.attributes('id')).toBe('tool-1');
    expect(root.attributes('dir')).toBe('rtl');
    expect(root.attributes('data-call')).toBe('abc');
    expect(root.classes()).toContain('custom-tool');
  });
});
