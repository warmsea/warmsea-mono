import { mount } from '@vue/test-utils';
import { createCommentVNode, createTextVNode, h } from 'vue';
import { afterEach, describe, expect, it } from 'vitest';
import * as library from '../../index';
import ApprovalCard, {
  type ApprovalCardProps,
  type ApprovalChoice,
} from './ApprovalCard.vue';

const wrappers: { unmount(): void }[] = [];
afterEach(() => wrappers.splice(0).forEach((wrapper) => wrapper.unmount()));

function render(
  props: ApprovalCardProps,
  slots: Record<string, () => unknown> = {},
  attrs: Record<string, unknown> = {},
) {
  const wrapper = mount(ApprovalCard, {
    props,
    slots,
    attrs,
  });
  wrappers.push(wrapper);
  return wrapper;
}

describe('ApprovalCard', () => {
  it('is exported from the package entry and renders an accessible pending region', () => {
    expect(library).toHaveProperty('ApprovalCard', ApprovalCard);
    const wrapper = render({
      action: 'Run database migration on staging',
      choices: ['Approve', 'Deny'],
    });
    const region = wrapper.get('section.wui-approval-card');
    expect(region.attributes('role')).toBeUndefined();
    expect(region.attributes('aria-label')).toBe('Approval required');
    expect(region.attributes('data-status')).toBe('pending');
    expect(region.classes()).toContain('wui-approval-card--pending');
    expect(wrapper.get('.wui-approval-card__title').text()).toBe(
      'Approval required',
    );
    expect(wrapper.get('.wui-approval-card__action').text()).toBe(
      'Run database migration on staging',
    );
    expect(wrapper.find('.wui-approval-card__details').exists()).toBe(false);
    expect(wrapper.find('.wui-approval-card__badge').exists()).toBe(false);

    const actionsGroup = wrapper.get('.wui-approval-card__actions');
    expect(actionsGroup.attributes('role')).toBe('group');
    expect(actionsGroup.attributes('aria-label')).toBe('Approval actions');
    expect(actionsGroup.attributes('aria-label')).not.toBe(
      region.attributes('aria-label'),
    );

    const buttons = wrapper.findAll('button');
    expect(buttons).toHaveLength(2);
    expect(buttons[0].text()).toBe('Approve');
    expect(buttons[0].classes()).toContain('wui-button--primary');
    expect(buttons[0].classes()).toContain('wui-button--small');
    expect(buttons[1].text()).toBe('Deny');
    expect(buttons[1].classes()).toContain('wui-button--outlined');
    expect(buttons[1].classes()).toContain('wui-button--small');
  });

  it('supports object choices with custom variants and emits the choice value', async () => {
    const choices: ApprovalChoice[] = [
      { value: 'allow-once', label: 'Allow once', variant: 'primary' },
      {
        value: 'allow-session',
        label: 'Allow for session',
        variant: 'secondary',
      },
      { value: 'deny', label: 'Deny', variant: 'subtle' },
    ];
    const wrapper = render({
      title: 'Shell command approval',
      action: 'Execute npm test in packages/ui-ai',
      choices,
    });

    expect(wrapper.get('section').attributes('aria-label')).toBe(
      'Shell command approval',
    );
    const buttons = wrapper.findAll('button');
    expect(buttons.map((b) => b.text())).toEqual([
      'Allow once',
      'Allow for session',
      'Deny',
    ]);
    expect(buttons[0].classes()).toContain('wui-button--primary');
    expect(buttons[1].classes()).toContain('wui-button--outlined');
    expect(buttons[2].classes()).toContain('wui-button--subtle');

    await buttons[1].trigger('click');
    expect(wrapper.emitted('decide')).toEqual([['allow-session']]);
  });

  it('disables decision buttons and prevents emitting decide when disabled', async () => {
    const wrapper = render({
      action: 'Delete temporary branch',
      choices: ['Approve', 'Cancel'],
      disabled: true,
    });

    const buttons = wrapper.findAll('button');
    expect(buttons).toHaveLength(2);
    for (const button of buttons) {
      expect(button.attributes('disabled')).toBeDefined();
      await button.trigger('click');
    }
    expect(wrapper.emitted('decide')).toBeUndefined();
    expect(wrapper.get('section').classes()).toContain(
      'wui-approval-card--disabled',
    );
  });

  it('renders approved and rejected resolved states with matched choice labels', async () => {
    const wrapper = render({
      action: 'Publish package to registry',
      choices: [
        { value: 'allow', label: 'Allow publish', variant: 'primary' },
        { value: 'deny', label: 'Reject publish', variant: 'subtle' },
      ],
      status: 'approved',
      decidedChoice: 'allow',
    });

    expect(wrapper.get('section').attributes('data-status')).toBe('approved');
    expect(wrapper.get('section').classes()).toContain(
      'wui-approval-card--approved',
    );
    expect(wrapper.get('.wui-approval-card__badge').text()).toBe('Approved');
    expect(wrapper.get('.wui-approval-card__resolution').text()).toBe(
      'Allow publish',
    );
    expect(wrapper.findAll('button')).toHaveLength(0);

    await wrapper.setProps({
      status: 'rejected',
      decidedChoice: 'Custom rejection reason',
    });
    expect(wrapper.get('section').attributes('data-status')).toBe('rejected');
    expect(wrapper.get('.wui-approval-card__badge').text()).toBe('Rejected');
    expect(wrapper.get('.wui-approval-card__resolution').text()).toBe(
      'Custom rejection reason',
    );
  });

  it('renders optional default and details slot content', () => {
    const defaultSlotWrapper = render(
      {
        action: 'Run git push',
        choices: ['Approve', 'Deny'],
      },
      {
        default: () => h('code', 'git push origin feat-branch'),
      },
    );
    expect(
      defaultSlotWrapper.get('.wui-approval-card__details code').text(),
    ).toBe('git push origin feat-branch');

    const detailsSlotWrapper = render(
      {
        action: 'Edit config file',
        choices: ['Approve', 'Deny'],
      },
      {
        details: () => h('pre', '- timeout: 30\n+ timeout: 60'),
      },
    );
    expect(
      detailsSlotWrapper.get('.wui-approval-card__details pre').text(),
    ).toBe('- timeout: 30\n+ timeout: 60');
  });

  it('does not render details container for comment-only or whitespace-only slots', () => {
    const commentWrapper = render(
      {
        action: 'Run lint',
        choices: ['Approve', 'Deny'],
      },
      {
        default: () => createCommentVNode('v-if'),
        details: () => createTextVNode('   '),
      },
    );
    expect(commentWrapper.find('.wui-approval-card__details').exists()).toBe(
      false,
    );
  });

  it('forwards native attributes and merges consumer classes onto the root section', () => {
    const wrapper = render(
      {
        action: 'Continue execution',
        choices: ['Approve'],
      },
      {},
      { id: 'approval-1', class: 'custom-card', dir: 'rtl', 'data-id': '9' },
    );
    const section = wrapper.get('section');
    expect(section.attributes('id')).toBe('approval-1');
    expect(section.attributes('dir')).toBe('rtl');
    expect(section.attributes('data-id')).toBe('9');
    expect(section.classes()).toContain('wui-approval-card');
    expect(section.classes()).toContain('custom-card');
  });
});
