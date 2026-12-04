import { flushPromises, mount } from '@vue/test-utils';
import { describe, expect, it, vi } from 'vitest';
import App from '../src/App.vue';
import type {
  ChatApiClient,
  ChatSseEvent,
  ConversationDto,
  ConversationSnapshotDto,
  ProviderDescriptorDto,
  SessionConfigOptionDto,
  SubmitTurnResponse,
  TurnDto,
} from '../src/api/client.js';

function makeTurn(
  overrides: Partial<TurnDto> & Pick<TurnDto, 'id' | 'status'>,
): TurnDto {
  return {
    conversationId: 'c-1',
    clientRequestId: 'req-1',
    userMessageId: 'm-1',
    assistantMessageId: null,
    failureCode: null,
    failureMessage: null,
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
    completedAt: null,
    ...overrides,
  };
}

const DEFAULT_CONFIG_OPTIONS: SessionConfigOptionDto[] = [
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

function makeStubClient(options?: {
  configOptions?: SessionConfigOptionDto[];
  providers?: ProviderDescriptorDto[];
  conversations?: ConversationDto[];
}) {
  let onEvent: ((ev: ChatSseEvent) => void) | undefined;
  let onError: (() => void) | undefined;
  let onOpen: (() => void) | undefined;
  let resolveSubmit: ((val: SubmitTurnResponse) => void) | undefined;
  const initialConfig = options?.configOptions ?? [];
  const initialProviders: ProviderDescriptorDto[] = options?.providers ?? [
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
  ];
  const initialConversations: ConversationDto[] = options?.conversations ?? [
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
  ];

  const client: ChatApiClient = {
    listProviders: vi.fn(async () => initialProviders),
    listConversations: vi.fn(async () => initialConversations),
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
    getConversation: vi.fn(async (id: string) => {
      const conv = initialConversations.find((c) => c.id === id) ?? {
        id,
        providerId: 'copilot',
        title: 'Existing chat',
        sessionState: 'ready' as const,
        tipTurnId: null,
        resumeToken: null,
        latestSeq: 0,
        createdAt: '2026-01-01T00:00:00Z',
        updatedAt: '2026-01-01T00:00:00Z',
      };
      return {
        conversation: conv,
        messages: [],
        activeTurn: null,
        pendingApprovals: [],
        latestSeq: 0,
        streamingText: '',
        toolStatuses: [],
        configOptions: initialConfig,
      };
    }),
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
    subscribeEvents: vi.fn((_convId, _afterSeq, handler, errCb, openCb) => {
      onEvent = handler;
      onError = errCb;
      onOpen = openCb;
      return () => {
        onEvent = undefined;
        onError = undefined;
        onOpen = undefined;
      };
    }),
  };

  return {
    client,
    emitEvent(ev: ChatSseEvent) {
      onEvent?.(ev);
    },
    emitError() {
      onError?.();
    },
    emitOpen() {
      onOpen?.();
    },
    resolveSubmit(text: string) {
      resolveSubmit?.({
        turn: makeTurn({ id: 't-1', status: 'queued' }),
        userMessage: {
          id: 'm-1',
          conversationId: 'c-1',
          turnId: 't-1',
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
      payload: { turn: makeTurn({ id: 't-1', status: 'running' }) },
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
          conversationId: 'c-1',
          turnId: 't-1',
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
      payload: { turn: makeTurn({ id: 't-1', status: 'running' }) },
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
        turn: makeTurn({ id: 't-1', status: 'completed' }),
        assistantMessage: {
          id: 'm-assistant',
          conversationId: 'c-1',
          turnId: 't-1',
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
      payload: { turn: makeTurn({ id: 't-1', status: 'running' }) },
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
        turn: makeTurn({
          id: 't-1',
          status: 'failed',
          failureCode: 'auth_required',
          failureMessage: 'Please sign in first.',
        }),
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
        payload: { turn: makeTurn({ id: 't-1', status: 'running' }) },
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

    const updatedOptions: SessionConfigOptionDto[] = [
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

  it('prevents conversation-switching races, aborts stale fetches, avoids EventSource leaks, and ignores foreign events', async () => {
    const convs: ConversationDto[] = [
      {
        id: 'c-1',
        providerId: 'copilot',
        title: 'Chat One',
        sessionState: 'ready',
        tipTurnId: null,
        resumeToken: null,
        latestSeq: 0,
        createdAt: '2026-01-01T00:00:00Z',
        updatedAt: '2026-01-01T00:00:00Z',
      },
      {
        id: 'c-2',
        providerId: 'copilot',
        title: 'Chat Two',
        sessionState: 'ready',
        tipTurnId: null,
        resumeToken: null,
        latestSeq: 0,
        createdAt: '2026-01-01T00:00:01Z',
        updatedAt: '2026-01-01T00:00:01Z',
      },
      {
        id: 'c-3',
        providerId: 'copilot',
        title: 'Chat Three',
        sessionState: 'ready',
        tipTurnId: null,
        resumeToken: null,
        latestSeq: 0,
        createdAt: '2026-01-01T00:00:02Z',
        updatedAt: '2026-01-01T00:00:02Z',
      },
    ];

    const stub = makeStubClient({ conversations: convs });
    let activeSubscriptions = 0;
    const handlers = new Map<string, (ev: ChatSseEvent) => void>();

    vi.mocked(stub.client.subscribeEvents).mockImplementation(
      (convId, _afterSeq, handler) => {
        activeSubscriptions += 1;
        handlers.set(convId, handler);
        return () => {
          activeSubscriptions -= 1;
          handlers.delete(convId);
        };
      },
    );

    let resolveC2: ((snap: ConversationSnapshotDto) => void) | undefined;
    let c2Signal: AbortSignal | undefined;

    vi.mocked(stub.client.getConversation).mockImplementation(
      (id: string, opts?: { signal?: AbortSignal }) => {
        if (id === 'c-2') {
          c2Signal = opts?.signal;
          return new Promise<ConversationSnapshotDto>((resolve) => {
            resolveC2 = resolve;
          });
        }
        const conv = convs.find((c) => c.id === id)!;
        return Promise.resolve({
          conversation: conv,
          messages: [
            {
              id: `m-${id}`,
              conversationId: id,
              turnId: null,
              role: 'assistant',
              text: `Message from ${conv.title}`,
              createdAt: '2026-01-01T00:00:00Z',
            },
          ],
          activeTurn: null,
          pendingApprovals: [],
          latestSeq: 1,
          streamingText: '',
          toolStatuses: [],
          configOptions: [],
        });
      },
    );

    const wrapper = mount(App, { props: { apiClient: stub.client } });
    await flushPromises();
    expect(activeSubscriptions).toBe(1);
    expect(wrapper.text()).toContain('Message from Chat One');

    // Click Chat Two (slow), then immediately click Chat Three (fast)
    const convButtons = wrapper.findAll('.octo-conv-select');
    await convButtons[1].trigger('click');
    await convButtons[2].trigger('click');
    await flushPromises();

    // Chat Two's fetch must have been aborted and Chat Three must be active
    expect(c2Signal?.aborted).toBe(true);
    expect(wrapper.text()).toContain('Message from Chat Three');
    expect(activeSubscriptions).toBe(1);

    // Late resolution of Chat Two must NOT overwrite Chat Three or leak a subscription
    resolveC2?.({
      conversation: convs[1],
      messages: [
        {
          id: 'm-c-2-stale',
          conversationId: 'c-2',
          turnId: null,
          role: 'assistant',
          text: 'Stale Chat Two message',
          createdAt: '2026-01-01T00:00:00Z',
        },
      ],
      activeTurn: null,
      pendingApprovals: [],
      latestSeq: 1,
      streamingText: '',
      toolStatuses: [],
      configOptions: [],
    });
    await flushPromises();

    expect(wrapper.text()).toContain('Message from Chat Three');
    expect(wrapper.text()).not.toContain('Stale Chat Two message');
    expect(activeSubscriptions).toBe(1);

    // Foreign event with mismatched conversationId must be ignored
    handlers.get('c-3')?.({
      conversationId: 'c-2',
      seq: 2,
      type: 'message.created',
      payload: {
        message: {
          id: 'm-foreign',
          conversationId: 'c-2',
          turnId: null,
          role: 'assistant',
          text: 'Foreign conversation message',
          createdAt: '2026-01-01T00:00:02Z',
        },
      },
      createdAt: '2026-01-01T00:00:02Z',
    });
    await flushPromises();
    expect(wrapper.text()).not.toContain('Foreign conversation message');

    wrapper.unmount();
    expect(activeSubscriptions).toBe(0);
  });

  it('surfaces SSE reconnecting status on onError and clears it on reconnect', async () => {
    const stub = makeStubClient();
    const wrapper = mount(App, { props: { apiClient: stub.client } });
    await flushPromises();

    expect(wrapper.find('[role="status"]').exists()).toBe(false);

    stub.emitError();
    await flushPromises();
    const statusBanner = wrapper.find('[role="status"]');
    expect(statusBanner.exists()).toBe(true);
    expect(statusBanner.text()).toContain('reconnecting');

    stub.emitOpen();
    await flushPromises();
    expect(wrapper.find('[role="status"]').exists()).toBe(false);
  });

  it('updates sidebar title immediately on conversation.updated SSE event', async () => {
    const stub = makeStubClient({
      conversations: [
        {
          id: 'c-1',
          providerId: 'copilot',
          title: 'New chat',
          sessionState: 'ready',
          tipTurnId: null,
          resumeToken: null,
          latestSeq: 0,
          createdAt: '2026-01-01T00:00:00Z',
          updatedAt: '2026-01-01T00:00:00Z',
        },
      ],
    });
    const wrapper = mount(App, { props: { apiClient: stub.client } });
    await flushPromises();

    expect(wrapper.find('.octo-conv-title').text()).toBe('New chat');

    stub.emitEvent({
      conversationId: 'c-1',
      seq: 1,
      type: 'conversation.updated',
      payload: {
        conversation: {
          id: 'c-1',
          providerId: 'copilot',
          title: 'Summarize quarterly report',
          sessionState: 'ready',
          tipTurnId: null,
          resumeToken: null,
          latestSeq: 1,
          createdAt: '2026-01-01T00:00:00Z',
          updatedAt: '2026-01-01T00:00:01Z',
        },
        title: 'Summarize quarterly report',
      },
      createdAt: '2026-01-01T00:00:01Z',
    });
    await flushPromises();

    expect(wrapper.find('.octo-conv-title').text()).toBe(
      'Summarize quarterly report',
    );
  });

  it('skips auto-creating a conversation on load when no provider is available and uses ui-vue primitives', async () => {
    const stub = makeStubClient({
      providers: [
        {
          id: 'copilot',
          label: 'GitHub Copilot',
          capabilities: {
            tools: true,
            approvals: true,
            resume: true,
            fork: 'none',
          },
          available: false,
          unavailableReason: 'CLI not signed in',
        },
      ],
      conversations: [],
    });
    const wrapper = mount(App, { props: { apiClient: stub.client } });
    await flushPromises();

    expect(stub.client.createConversation).not.toHaveBeenCalled();
    expect(wrapper.find('[role="alert"]').exists()).toBe(false);
    expect(wrapper.text()).toContain('No providers are currently available.');

    const select = wrapper.find('select.wui-select');
    expect(select.exists()).toBe(true);
    expect((select.element as HTMLSelectElement).disabled).toBe(true);

    const newChatBtn = wrapper
      .findAll('button')
      .find((b) => b.text().trim() === 'New chat');
    expect(newChatBtn).toBeDefined();
    expect((newChatBtn!.element as HTMLButtonElement).disabled).toBe(true);
  });

  it('uses @warmsea/ui-vue Select and IconButton in the sidebar', async () => {
    const stub = makeStubClient();
    const wrapper = mount(App, { props: { apiClient: stub.client } });
    await flushPromises();

    expect(wrapper.find('select.wui-select').exists()).toBe(true);
    const deleteBtn = wrapper.find(
      'button.wui-icon-button[aria-label="Delete Existing chat"]',
    );
    expect(deleteBtn.exists()).toBe(true);
    await deleteBtn.trigger('click');
    await flushPromises();
    expect(stub.client.deleteConversation).toHaveBeenCalledWith('c-1');
  });

  it('hydrates full state when receiving a conversation.snapshot SSE event', async () => {
    const stub = makeStubClient();
    const wrapper = mount(App, { props: { apiClient: stub.client } });
    await flushPromises();

    stub.emitEvent({
      conversationId: 'c-1',
      seq: 10,
      type: 'conversation.snapshot',
      payload: {
        snapshot: {
          conversation: {
            id: 'c-1',
            providerId: 'copilot',
            title: 'Recovered title',
            sessionState: 'ready',
            tipTurnId: 't-10',
            resumeToken: null,
            latestSeq: 10,
            createdAt: '2026-01-01T00:00:00Z',
            updatedAt: '2026-01-01T00:00:10Z',
          },
          messages: [
            {
              id: 'm-snap-1',
              conversationId: 'c-1',
              turnId: 't-10',
              role: 'assistant',
              text: 'Recovered snapshot message',
              createdAt: '2026-01-01T00:00:09Z',
            },
          ],
          activeTurn: null,
          pendingApprovals: [],
          latestSeq: 10,
          streamingText: '',
          toolStatuses: [],
          configOptions: DEFAULT_CONFIG_OPTIONS,
        },
      },
      createdAt: '2026-01-01T00:00:10Z',
    });
    await flushPromises();

    expect(wrapper.find('.octo-conv-title').text()).toBe('Recovered title');
    expect(wrapper.text()).toContain('Recovered snapshot message');
    expect(wrapper.find('.wui-chat-input__config > button').text()).toContain(
      'GPT-5 · Medium',
    );
  });
});
