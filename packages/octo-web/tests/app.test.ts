import { flushPromises, mount } from '@vue/test-utils';
import { describe, expect, it, vi } from 'vitest';
import App from '../src/App.vue';
import type {
  ChatApiClient,
  ChatEventEnvelope,
  SessionConfigOption,
  SubmitTurnResponse,
} from '../src/api/client.js';

const DEFAULT_CONFIG_OPTIONS: SessionConfigOption[] = [
  {
    id: 'model',
    category: 'model',
    label: 'Model',
    currentValue: 'gpt-5',
    options: [
      { value: 'gpt-5', label: 'GPT-5' },
      { value: 'claude-sonnet-4', label: 'Claude Sonnet 4' },
    ],
  },
  {
    id: 'reasoning_effort',
    category: 'effort',
    label: 'Reasoning effort',
    currentValue: 'medium',
    options: [
      { value: 'low', label: 'Low' },
      { value: 'medium', label: 'Medium' },
      { value: 'high', label: 'High' },
    ],
  },
];

function makeStubClient(options?: { configOptions?: SessionConfigOption[] }) {
  let onEvent: ((ev: ChatEventEnvelope) => void) | undefined;
  let resolveSubmit: ((val: SubmitTurnResponse) => void) | undefined;
  const initialConfig = options?.configOptions ?? [];

  const client: ChatApiClient = {
    listProviders: vi.fn(async () => [
      {
        id: 'copilot',
        label: 'GitHub Copilot',
        capabilities: {
          tools: true,
          approvals: true,
          resume: true,
          fork: 'none' as const,
        },
        available: true,
      },
    ]),
    listConversations: vi.fn(async () => [
      {
        id: 'c-1',
        providerId: 'copilot',
        title: 'Existing chat',
        sessionState: 'ready' as const,
        tipTurnId: null,
        resumeToken: null,
        latestSeq: 0,
        createdAt: '2026-01-01T00:00:00Z',
        updatedAt: '2026-01-01T00:00:00Z',
      },
    ]),
    createConversation: vi.fn(async (providerId: string) => ({
      conversation: {
        id: 'c-new',
        providerId,
        title: 'New chat',
        sessionState: 'ready' as const,
        tipTurnId: null,
        resumeToken: null,
        latestSeq: 0,
        createdAt: '2026-01-01T00:00:00Z',
        updatedAt: '2026-01-01T00:00:00Z',
      },
      configOptions: initialConfig,
    })),
    getConversation: vi.fn(async (id: string) => ({
      conversation: {
        id,
        providerId: 'copilot',
        title: 'Existing chat',
        sessionState: 'ready' as const,
        tipTurnId: null,
        resumeToken: null,
        latestSeq: 0,
        createdAt: '2026-01-01T00:00:00Z',
        updatedAt: '2026-01-01T00:00:00Z',
      },
      messages: [],
      activeTurn: null,
      pendingApprovals: [],
      latestSeq: 0,
      configOptions: initialConfig,
    })),
    deleteConversation: vi.fn(async () => {}),
    updateConfigOption: vi.fn(
      async (_conversationId: string, optionId: string, value: string) => ({
        configOptions: initialConfig.map((opt) =>
          opt.id === optionId ? { ...opt, currentValue: value } : opt,
        ),
      }),
    ),
    submitTurn: vi.fn(
      () =>
        new Promise<SubmitTurnResponse>((resolve) => {
          resolveSubmit = resolve;
        }),
    ),
    cancelTurn: vi.fn(async () => {}),
    decideApproval: vi.fn(async () => ({
      id: 'apr-1',
      requestId: 'req-1',
      conversationId: 'c-1',
      turnId: 't-1',
      action: 'Run tests',
      choices: ['allow', 'deny'],
      status: 'decided' as const,
      selectedChoice: 'allow',
      createdAt: '2026-01-01T00:00:00Z',
      resolvedAt: '2026-01-01T00:00:01Z',
    })),
    subscribeEvents: vi.fn((_convId, _afterSeq, handler) => {
      onEvent = handler;
      return () => {
        onEvent = undefined;
      };
    }),
  };

  return {
    client,
    emitEvent(ev: ChatEventEnvelope) {
      onEvent?.(ev);
    },
    resolveSubmit(text: string) {
      resolveSubmit?.({
        turn: { id: 't-1', status: 'queued' },
        userMessage: {
          id: 'm-1',
          role: 'user',
          text,
          createdAt: '2026-01-01T00:00:00Z',
        },
        duplicate: false,
      });
    },
  };
}

describe('App.vue', () => {
  it('renders AppBar navigation shell with active Chat item and decorative icon', async () => {
    window.history.replaceState(null, '', '/');
    const stub = makeStubClient();
    const wrapper = mount(App, { props: { apiClient: stub.client } });
    await flushPromises();

    const nav = wrapper.find('nav.wui-app-bar[aria-label="Primary"]');
    expect(nav.exists()).toBe(true);

    const chatLink = nav.find('a[aria-label="Chat"]');
    expect(chatLink.exists()).toBe(true);
    expect(chatLink.attributes('href')).toBe('#chat');
    expect(chatLink.attributes('aria-current')).toBe('page');
    expect(chatLink.find('svg[focusable="false"]').exists()).toBe(true);

    // Unmodified primary click is handled in-app and updates hash without losing Chat view
    const clickEvent = new MouseEvent('click', {
      bubbles: true,
      cancelable: true,
      button: 0,
    });
    chatLink.element.dispatchEvent(clickEvent);
    await flushPromises();
    expect(clickEvent.defaultPrevented).toBe(true);
    expect(window.location.hash).toBe('#chat');
    expect(wrapper.find('textarea').exists()).toBe(true);

    // Modified click preserves native browser behavior
    const modifiedEvent = new MouseEvent('click', {
      bubbles: true,
      cancelable: true,
      button: 0,
      ctrlKey: true,
    });
    chatLink.element.dispatchEvent(modifiedEvent);
    expect(modifiedEvent.defaultPrevented).toBe(false);
  });

  it('clears draft only after submit ack and only when draft still matches submitted text', async () => {
    const stub = makeStubClient();
    const wrapper = mount(App, { props: { apiClient: stub.client } });
    await flushPromises();

    const textarea = wrapper.find('textarea');
    await textarea.setValue('First message');
    await wrapper.find('form').trigger('submit');

    // Still in-flight: draft must NOT be cleared yet
    expect((textarea.element as HTMLTextAreaElement).value).toBe(
      'First message',
    );

    // User edits draft while request is in-flight -> ack must preserve new draft!
    await textarea.setValue('User edited while sending');
    stub.resolveSubmit('First message');
    await flushPromises();
    expect((textarea.element as HTMLTextAreaElement).value).toBe(
      'User edited while sending',
    );
  });

  it('renders streaming deltas and verbatim approval buttons', async () => {
    const stub = makeStubClient();
    const wrapper = mount(App, { props: { apiClient: stub.client } });
    await flushPromises();

    stub.emitEvent({
      conversationId: 'c-1',
      seq: 1,
      type: 'turn.started',
      payload: { turn: { id: 't-1', status: 'running' } },
      createdAt: '2026-01-01T00:00:00Z',
    });
    stub.emitEvent({
      conversationId: 'c-1',
      seq: 2,
      type: 'turn.delta',
      payload: { turnId: 't-1', text: 'Streaming hello' },
      createdAt: '2026-01-01T00:00:00Z',
    });
    stub.emitEvent({
      conversationId: 'c-1',
      seq: 3,
      type: 'approval.requested',
      payload: {
        approval: {
          id: 'apr-1',
          requestId: 'req-1',
          conversationId: 'c-1',
          turnId: 't-1',
          action: 'Run tests',
          choices: ['allow_once', 'deny_once'],
          status: 'pending',
          selectedChoice: null,
          createdAt: '2026-01-01T00:00:00Z',
          resolvedAt: null,
        },
      },
      createdAt: '2026-01-01T00:00:00Z',
    });
    await flushPromises();

    expect(wrapper.find('.wui-chat-transcript__empty').exists()).toBe(false);
    const streamingTurn = wrapper.find(
      '.wui-agent-turn[data-streaming="true"]',
    );
    expect(streamingTurn.exists()).toBe(true);
    expect(streamingTurn.attributes('aria-busy')).toBe('true');
    expect(streamingTurn.find('.wui-markdown-content').text()).toContain(
      'Streaming hello',
    );

    const approvalCard = wrapper.find(
      '.wui-approval-card[data-status="pending"]',
    );
    expect(approvalCard.exists()).toBe(true);
    expect(approvalCard.text()).toContain('Run tests');

    const allowBtn = approvalCard
      .findAll('button')
      .find((b) => b.text().trim() === 'allow_once');
    expect(allowBtn).toBeDefined();
    await allowBtn!.trigger('click');
    expect(stub.client.decideApproval).toHaveBeenCalledWith(
      'apr-1',
      'allow_once',
    );
  });

  it('renders empty state, UserMessage, AgentTurn with MarkdownContent, and single/grouped ToolActivity', async () => {
    const stub = makeStubClient();
    const wrapper = mount(App, { props: { apiClient: stub.client } });
    await flushPromises();

    // Empty state before any messages
    expect(wrapper.find('.wui-chat-transcript').exists()).toBe(true);
    expect(wrapper.find('.wui-chat-transcript__empty').exists()).toBe(true);
    expect(wrapper.text()).toContain('Start a conversation');

    // User message renders in UserMessage bubble
    stub.emitEvent({
      conversationId: 'c-1',
      seq: 1,
      type: 'message.created',
      payload: {
        message: {
          id: 'm-user',
          role: 'user',
          text: 'Explain **markdown**',
          createdAt: '2026-01-01T00:00:00Z',
        },
      },
      createdAt: '2026-01-01T00:00:00Z',
    });
    await flushPromises();
    expect(wrapper.find('.wui-chat-transcript__empty').exists()).toBe(false);
    const userMsg = wrapper.find('.wui-user-message');
    expect(userMsg.exists()).toBe(true);
    expect(userMsg.text()).toContain('Explain **markdown**');

    // Active turn with single tool, then grouped tools
    stub.emitEvent({
      conversationId: 'c-1',
      seq: 2,
      type: 'turn.started',
      payload: { turn: { id: 't-1', status: 'running' } },
      createdAt: '2026-01-01T00:00:00Z',
    });
    stub.emitEvent({
      conversationId: 'c-1',
      seq: 3,
      type: 'turn.tool',
      payload: { turnId: 't-1', toolId: 'tool-1', description: 'Reading file' },
      createdAt: '2026-01-01T00:00:00Z',
    });
    await flushPromises();

    const singleTool = wrapper.find(
      '.wui-tool-activity[data-status="running"]',
    );
    expect(singleTool.exists()).toBe(true);
    expect(singleTool.text()).toContain('Reading file');
    expect(singleTool.find('.wui-tool-activity__items').exists()).toBe(false);

    stub.emitEvent({
      conversationId: 'c-1',
      seq: 4,
      type: 'turn.tool',
      payload: {
        turnId: 't-1',
        toolId: 'tool-2',
        description: 'Running tests',
      },
      createdAt: '2026-01-01T00:00:00Z',
    });
    await flushPromises();

    const groupedTool = wrapper.find(
      '.wui-tool-activity[data-status="running"]',
    );
    expect(groupedTool.find('.wui-tool-activity__summary').text()).toBe(
      'Running 2 tools',
    );
    const items = groupedTool.findAll('.wui-tool-activity__item');
    expect(items).toHaveLength(2);
    expect(items[0].text()).toContain('Reading file');
    expect(items[1].text()).toContain('Running tests');

    // Completed assistant message renders in unboxed AgentTurn with MarkdownContent
    stub.emitEvent({
      conversationId: 'c-1',
      seq: 5,
      type: 'turn.completed',
      payload: {
        turn: { id: 't-1', status: 'completed' },
        assistantMessage: {
          id: 'm-assistant',
          role: 'assistant',
          text: 'Here is **bold** text.',
          createdAt: '2026-01-01T00:00:01Z',
        },
      },
      createdAt: '2026-01-01T00:00:01Z',
    });
    await flushPromises();

    const agentTurn = wrapper.find('.wui-agent-turn');
    expect(agentTurn.exists()).toBe(true);
    expect(agentTurn.attributes('data-streaming')).toBeUndefined();
    expect(agentTurn.find('.wui-markdown-content strong').text()).toBe('bold');
  });

  it('renders turn.tool description, turn.failed failureMessage, and ignores stale queued turn after SSE completion', async () => {
    const stub = makeStubClient();
    const wrapper = mount(App, { props: { apiClient: stub.client } });
    await flushPromises();

    // Start submit, let SSE complete the turn BEFORE submitTurn promise resolves
    const textarea = wrapper.find('textarea');
    await textarea.setValue('Fast turn');
    await wrapper.find('form').trigger('submit');

    stub.emitEvent({
      conversationId: 'c-1',
      seq: 1,
      type: 'turn.started',
      payload: { turn: { id: 't-1', status: 'running' } },
      createdAt: '2026-01-01T00:00:00Z',
    });
    stub.emitEvent({
      conversationId: 'c-1',
      seq: 2,
      type: 'turn.tool',
      payload: { turnId: 't-1', toolId: 'tool-1', description: 'Reading file' },
      createdAt: '2026-01-01T00:00:00Z',
    });
    await flushPromises();
    expect(wrapper.text()).toContain('Reading file');

    stub.emitEvent({
      conversationId: 'c-1',
      seq: 3,
      type: 'turn.failed',
      payload: {
        turn: {
          id: 't-1',
          status: 'failed',
          failureCode: 'auth_required',
          failureMessage: 'Please sign in first.',
        },
      },
      createdAt: '2026-01-01T00:00:00Z',
    });
    await flushPromises();
    expect(wrapper.text()).toContain('Please sign in first.');

    // Now submitTurn resolves with the stale queued turn: composer must NOT get stuck
    stub.resolveSubmit('Fast turn');
    await flushPromises();
    expect(wrapper.text()).not.toContain('Generating response');
  });

  it('renders config selector from snapshot and updates option via PATCH even mid-turn', async () => {
    const rectSpy = vi
      .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
      .mockReturnValue(new DOMRect(100, 100, 120, 24));
    const stub = makeStubClient({ configOptions: DEFAULT_CONFIG_OPTIONS });
    const wrapper = mount(App, {
      props: { apiClient: stub.client },
      attachTo: document.body,
    });
    try {
      await flushPromises();

      const trigger = wrapper.find('.wui-chat-input__config > button');
      expect(trigger.exists()).toBe(true);
      expect(trigger.text()).toContain('GPT-5 · Medium');
      expect((trigger.element as HTMLButtonElement).disabled).toBe(false);

      // Start a streaming turn: config selector MUST remain enabled mid-turn
      stub.emitEvent({
        conversationId: 'c-1',
        seq: 1,
        type: 'turn.started',
        payload: { turn: { id: 't-1', status: 'running' } },
        createdAt: '2026-01-01T00:00:00Z',
      });
      await flushPromises();
      expect(wrapper.text()).toContain('Generating response');
      expect((trigger.element as HTMLButtonElement).disabled).toBe(false);

      // Open menu -> open Model submenu -> select Claude Sonnet 4
      await trigger.trigger('click');
      await flushPromises();
      const modelItem = wrapper.find('[data-wui-menu-item-id="model"]');
      expect(modelItem.exists()).toBe(true);
      await modelItem.trigger('click');
      await flushPromises();
      const choiceBtn = wrapper.find(
        '[data-wui-menu-item-id="model:claude-sonnet-4"]',
      );
      expect(choiceBtn.exists()).toBe(true);
      await choiceBtn.trigger('click');
      await flushPromises();

      expect(stub.client.updateConfigOption).toHaveBeenCalledWith(
        'c-1',
        'model',
        'claude-sonnet-4',
      );
      expect(trigger.text()).toContain('Claude Sonnet 4 · Medium');
    } finally {
      rectSpy.mockRestore();
      wrapper.unmount();
    }
  });

  it('syncs config options from session.config SSE event and clears them on session_lost', async () => {
    const stub = makeStubClient({ configOptions: DEFAULT_CONFIG_OPTIONS });
    const wrapper = mount(App, { props: { apiClient: stub.client } });
    await flushPromises();

    const updatedOptions: SessionConfigOption[] = [
      {
        ...DEFAULT_CONFIG_OPTIONS[0],
        currentValue: 'claude-sonnet-4',
      },
      {
        ...DEFAULT_CONFIG_OPTIONS[1],
        currentValue: 'high',
      },
    ];

    stub.emitEvent({
      conversationId: 'c-1',
      seq: 1,
      type: 'session.config',
      payload: { configOptions: updatedOptions },
      createdAt: '2026-01-01T00:00:00Z',
    });
    await flushPromises();

    const trigger = wrapper.find('.wui-chat-input__config > button');
    expect(trigger.text()).toContain('Claude Sonnet 4 · High');

    stub.emitEvent({
      conversationId: 'c-1',
      seq: 2,
      type: 'session.state',
      payload: { sessionState: 'session_lost' },
      createdAt: '2026-01-01T00:00:00Z',
    });
    await flushPromises();

    expect(wrapper.find('.wui-chat-input__config > button').exists()).toBe(
      false,
    );
  });

  it('surfaces config update error without clearing the draft', async () => {
    const rectSpy = vi
      .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
      .mockReturnValue(new DOMRect(100, 100, 120, 24));
    const stub = makeStubClient({ configOptions: DEFAULT_CONFIG_OPTIONS });
    vi.mocked(stub.client.updateConfigOption).mockRejectedValueOnce(
      new Error('Model not available'),
    );
    const wrapper = mount(App, {
      props: { apiClient: stub.client },
      attachTo: document.body,
    });
    try {
      await flushPromises();

      const textarea = wrapper.find('textarea');
      await textarea.setValue('Keep my draft intact');

      await wrapper.find('.wui-chat-input__config > button').trigger('click');
      await flushPromises();
      await wrapper.find('[data-wui-menu-item-id="model"]').trigger('click');
      await flushPromises();
      await wrapper
        .find('[data-wui-menu-item-id="model:claude-sonnet-4"]')
        .trigger('click');
      await flushPromises();

      expect(wrapper.text()).toContain('Model not available');
      expect((textarea.element as HTMLTextAreaElement).value).toBe(
        'Keep my draft intact',
      );
    } finally {
      rectSpy.mockRestore();
      wrapper.unmount();
    }
  });
});
