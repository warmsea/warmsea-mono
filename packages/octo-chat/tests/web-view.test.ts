// @vitest-environment jsdom
import { defineComponent, h, KeepAlive, nextTick, ref } from 'vue';
import { flushPromises, mount } from '@vue/test-utils';
import {
  appBarSlot,
  settingsSectionSlot,
  viewSlot,
  type WebShellService,
} from '@warmsea/reef-web';
import { createReef, definePlugin } from '@warmsea/reef';
import { ModelPicker } from '@warmsea/ui-ai';
import { describe, expect, it, vi } from 'vitest';
import type {
  ChatSettingsDto,
  ChatSseEvent,
  ConversationDto,
  ConversationSnapshotDto,
  MessageDto,
  ProviderDescriptorDto,
  SessionConfigOptionDto,
  TurnDto,
  UpdateChatSettingsRequestDto,
} from '../src/protocol.js';
import {
  ApiError,
  ChatIcon,
  ChatSettingsSection,
  ChatView,
  chatWebPlugin,
  type ChatApiClient,
  type SubmitTurnResponse,
} from '../src/web/index.js';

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
];

function makeStubShell(): WebShellService {
  return {
    apiBaseUrl: '',
    activeViewId: 'chat',
    setActiveView: vi.fn(),
    onActiveViewChange: vi.fn(() => () => {}),
  };
}

function makeStubClient(options?: {
  providers?: ProviderDescriptorDto[];
  providerConfigOptions?: (
    providerId: string,
    opts?: { model?: string; signal?: AbortSignal },
  ) => Promise<SessionConfigOptionDto[]> | SessionConfigOptionDto[];
  settings?: ChatSettingsDto;
  conversations?: ConversationDto[];
  messagesByConversation?: Record<string, MessageDto[]>;
  configOptions?: SessionConfigOptionDto[];
  latestSeqByConversation?: Record<string, number>;
}) {
  let onEvent: ((ev: ChatSseEvent) => void) | undefined;
  let onPluginChange: (() => void) | undefined;
  let resolveSubmit: ((val: SubmitTurnResponse) => void) | undefined;
  let rejectSubmit: ((err: unknown) => void) | undefined;

  let currentSettings: ChatSettingsDto = { ...(options?.settings ?? {}) };
  let currentProviders: ProviderDescriptorDto[] = options?.providers ?? [
    {
      id: 'copilot',
      label: 'GitHub Copilot',
      capabilities: {
        tools: true,
        approvals: true,
        resume: true,
        fork: 'none',
      },
      available: true,
    },
  ];
  const initialConversations: ConversationDto[] = options?.conversations ?? [
    {
      id: 'c-1',
      providerId: 'copilot',
      title: 'Existing chat',
      sessionState: 'ready',
      tipTurnId: null,
      resumeToken: null,
      latestSeq: options?.latestSeqByConversation?.['c-1'] ?? 0,
      createdAt: '2026-01-01T00:00:00Z',
      updatedAt: '2026-01-01T00:00:00Z',
    },
  ];
  const initialConfig = options?.configOptions ?? [];
  const unsubscribeSpies: Array<ReturnType<typeof vi.fn>> = [];
  const pluginUnsubscribeSpies: Array<ReturnType<typeof vi.fn>> = [];
  const subscribeCalls: Array<{ conversationId: string; afterSeq: number }> =
    [];

  const client: ChatApiClient = {
    listProviders: vi.fn(async () => currentProviders),
    getProviderConfigOptions: vi.fn(
      async (
        providerId: string,
        opts?: { model?: string; signal?: AbortSignal },
      ) => {
        if (options?.providerConfigOptions) {
          return await options.providerConfigOptions(providerId, opts);
        }
        return initialConfig;
      },
    ),
    getSettings: vi.fn(async () => ({ ...currentSettings })),
    updateSettings: vi.fn(async (patch: UpdateChatSettingsRequestDto) => {
      const next: ChatSettingsDto = { ...currentSettings };
      const keys = [
        'defaultProvider',
        'defaultModel',
        'defaultEffort',
        'defaultContextWindow',
        'defaultCwd',
      ] as const;
      for (const key of keys) {
        const val = patch[key];
        if (val === undefined) continue;
        if (val === null || val.trim() === '') {
          delete next[key];
        } else {
          next[key] = val.trim();
        }
      }
      currentSettings = next;
      return { ...currentSettings };
    }),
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
      configOptions: options?.providerConfigOptions
        ? await options.providerConfigOptions(providerId)
        : initialConfig,
    })),
    updateConversationProvider: vi.fn(
      async (conversationId: string, providerId: string) => {
        const existing = initialConversations.find(
          (c) => c.id === conversationId,
        );
        const updated: ConversationDto = {
          id: conversationId,
          providerId,
          title: existing?.title ?? 'New chat',
          sessionState: 'ready' as const,
          tipTurnId: null,
          resumeToken: null,
          latestSeq: (existing?.latestSeq ?? 0) + 1,
          createdAt: existing?.createdAt ?? '2026-01-01T00:00:00Z',
          updatedAt: '2026-01-01T00:00:01Z',
        };
        const idx = initialConversations.findIndex(
          (c) => c.id === conversationId,
        );
        if (idx >= 0) {
          initialConversations[idx] = updated;
        }
        return {
          conversation: updated,
          configOptions: options?.providerConfigOptions
            ? await options.providerConfigOptions(providerId)
            : initialConfig,
        };
      },
    ),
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
      const msgs = options?.messagesByConversation?.[id] ?? [];
      const seq = options?.latestSeqByConversation?.[id] ?? conv.latestSeq;
      return {
        conversation: conv,
        messages: msgs,
        activeTurn: null,
        pendingApprovals: [],
        latestSeq: seq,
        streamingText: '',
        toolStatuses: [],
        configOptions: initialConfig,
      };
    }),
    deleteConversation: vi.fn(async () => {}),
    updateConfigOption: vi.fn(async (_convId, optionId, value) => ({
      configOptions: initialConfig.map((opt) =>
        opt.id === optionId ? { ...opt, currentValue: value } : opt,
      ),
    })),
    submitTurn: vi.fn(
      () =>
        new Promise<SubmitTurnResponse>((resolve, reject) => {
          resolveSubmit = resolve;
          rejectSubmit = reject;
        }),
    ),
    cancelTurn: vi.fn(async () => {}),
    decideApproval: vi.fn(async (approvalId: string, choice: string) => ({
      id: approvalId,
      requestId: 'req-1',
      conversationId: 'c-1',
      turnId: 't-1',
      action: 'Run shell command',
      choices: ['allow_once', 'reject_once'],
      status: 'decided' as const,
      selectedChoice: choice,
      createdAt: '2026-01-01T00:00:00Z',
      resolvedAt: '2026-01-01T00:00:01Z',
    })),
    subscribeEvents: vi.fn(
      (
        conversationId: string,
        afterSeq: number,
        cb: (ev: ChatSseEvent) => void,
      ) => {
        subscribeCalls.push({ conversationId, afterSeq });
        onEvent = cb;
        const unsub = vi.fn();
        unsubscribeSpies.push(unsub);
        return unsub;
      },
    ),
    subscribePluginEvents: vi.fn((cb: () => void) => {
      onPluginChange = cb;
      const unsub = vi.fn(() => {
        if (onPluginChange === cb) {
          onPluginChange = undefined;
        }
      });
      pluginUnsubscribeSpies.push(unsub);
      return unsub;
    }),
  };

  return {
    client,
    setProviders(next: ProviderDescriptorDto[]) {
      currentProviders = next;
    },
    setSettings(next: ChatSettingsDto) {
      currentSettings = { ...next };
    },
    emit(ev: ChatSseEvent) {
      onEvent?.(ev);
    },
    emitPluginChange() {
      onPluginChange?.();
    },
    resolveSubmit(val: SubmitTurnResponse) {
      resolveSubmit?.(val);
    },
    rejectSubmit(err: unknown) {
      rejectSubmit?.(err);
    },
    unsubscribeSpies,
    pluginUnsubscribeSpies,
    subscribeCalls,
  };
}

describe('chatWebPlugin', () => {
  it('injects Chat icon into appBarSlot and ChatView into viewSlot', async () => {
    const reef = createReef();
    const hostPlugin = definePlugin({
      id: 'test-host',
      collects: [appBarSlot, viewSlot],
      activate() {},
    });
    await reef.load(hostPlugin);
    await reef.load(chatWebPlugin);

    const appBarEntries = reef.slot(appBarSlot).entries();
    const viewEntries = reef.slot(viewSlot).entries();

    expect(appBarEntries).toHaveLength(1);
    expect(appBarEntries[0]!.value).toMatchObject({
      id: 'chat',
      label: 'Chat',
      viewId: 'chat',
      component: ChatIcon,
    });

    expect(viewEntries).toHaveLength(1);
    expect(viewEntries[0]!.value).toMatchObject({
      id: 'chat',
      title: 'Chat',
      component: ChatView,
    });

    await reef.dispose();
  });
});

describe('ChatView zero-provider UX', () => {
  it('shows clear guidance state when GET /api/chat/providers returns [] and no conversations exist', async () => {
    const stub = makeStubClient({ providers: [], conversations: [] });
    const wrapper = mount(ChatView, { props: { apiClient: stub.client } });
    await flushPromises();

    expect(stub.client.createConversation).not.toHaveBeenCalled();
    const guidance = wrapper.get('[data-testid="octo-chat-no-provider"]');
    expect(guidance.text()).toContain('No agent providers loaded');
    expect(guidance.text()).toContain('provider plugin');

    const newChatBtn = wrapper.find('[data-testid="octo-chat-new-button"]');
    expect(newChatBtn.attributes('disabled')).toBeDefined();
    expect(wrapper.find('textarea').attributes('disabled')).toBeDefined();
  });

  it('keeps existing conversation history browsable when GET /api/chat/providers returns []', async () => {
    const conversations: ConversationDto[] = [
      {
        id: 'c-1',
        providerId: 'mock',
        title: 'First history chat',
        sessionState: 'ready',
        tipTurnId: 't-1',
        resumeToken: null,
        latestSeq: 2,
        createdAt: '2026-01-01T00:00:00Z',
        updatedAt: '2026-01-01T00:00:02Z',
      },
      {
        id: 'c-2',
        providerId: 'mock',
        title: 'Second history chat',
        sessionState: 'ready',
        tipTurnId: 't-2',
        resumeToken: null,
        latestSeq: 2,
        createdAt: '2026-01-01T00:01:00Z',
        updatedAt: '2026-01-01T00:01:02Z',
      },
    ];
    const stub = makeStubClient({
      providers: [],
      conversations,
      messagesByConversation: {
        'c-1': [
          {
            id: 'm-1',
            conversationId: 'c-1',
            turnId: 't-1',
            role: 'user',
            text: 'Saved question one',
            createdAt: '2026-01-01T00:00:01Z',
          },
          {
            id: 'm-2',
            conversationId: 'c-1',
            turnId: 't-1',
            role: 'assistant',
            text: 'Saved answer one',
            createdAt: '2026-01-01T00:00:02Z',
          },
        ],
        'c-2': [
          {
            id: 'm-3',
            conversationId: 'c-2',
            turnId: 't-2',
            role: 'user',
            text: 'Saved question two',
            createdAt: '2026-01-01T00:01:01Z',
          },
        ],
      },
    });

    const wrapper = mount(ChatView, { props: { apiClient: stub.client } });
    await flushPromises();

    expect(
      wrapper.get('[data-testid="octo-chat-no-provider"]').text(),
    ).toContain('provider plugin');
    expect(wrapper.text()).toContain('Saved question one');
    expect(wrapper.text()).toContain('Saved answer one');

    // Switch to second conversation -> history remains browsable
    const convButtons = wrapper.findAll('.octo-chat-conv-select');
    expect(convButtons).toHaveLength(2);
    await convButtons[1]!.trigger('click');
    await flushPromises();

    expect(wrapper.text()).toContain('Saved question two');
    expect(wrapper.find('textarea').attributes('disabled')).toBeDefined();
  });

  it('transitions to zero-provider guidance and preserves draft on 503 no_provider_loaded', async () => {
    const stub = makeStubClient({
      messagesByConversation: {
        'c-1': [
          {
            id: 'm-0',
            conversationId: 'c-1',
            turnId: 't-0',
            role: 'assistant',
            text: 'Previous assistant reply',
            createdAt: '2026-01-01T00:00:00Z',
          },
        ],
      },
    });
    const wrapper = mount(ChatView, { props: { apiClient: stub.client } });
    await flushPromises();

    const textarea = wrapper.find('textarea');
    await textarea.setValue('Unsent message after provider unload');
    await wrapper.find('form').trigger('submit');

    stub.rejectSubmit(
      new ApiError(503, 'No agent provider is loaded.', 'no_provider_loaded'),
    );
    await flushPromises();

    expect(
      wrapper.get('[data-testid="octo-chat-no-provider"]').text(),
    ).toContain('provider plugin');
    // Draft is preserved because submit failed
    expect((textarea.element as HTMLTextAreaElement).value).toBe(
      'Unsent message after provider unload',
    );
    // Existing history remains browsable
    expect(wrapper.text()).toContain('Previous assistant reply');
  });
});

describe('ChatView invariants', () => {
  it('clears draft only after submit ack and only when draft still matches submitted text', async () => {
    const stub = makeStubClient();
    const wrapper = mount(ChatView, { props: { apiClient: stub.client } });
    await flushPromises();

    const textarea = wrapper.find('textarea');
    await textarea.setValue('Hello Octo');
    await wrapper.find('form').trigger('submit');

    // Draft must NOT be cleared before server ack
    expect((textarea.element as HTMLTextAreaElement).value).toBe('Hello Octo');

    // User edits draft while submit is in flight -> must NOT be overwritten on ack
    await textarea.setValue('Hello Octo edited');
    stub.resolveSubmit({
      turn: makeTurn({ id: 't-1', status: 'queued' }),
      userMessage: {
        id: 'm-1',
        conversationId: 'c-1',
        turnId: 't-1',
        role: 'user',
        text: 'Hello Octo',
        createdAt: '2026-01-01T00:00:00Z',
      },
      duplicate: false,
    });
    await flushPromises();
    expect((textarea.element as HTMLTextAreaElement).value).toBe(
      'Hello Octo edited',
    );

    // Finish turn 1 so we can submit turn 2
    stub.emit({
      conversationId: 'c-1',
      seq: 1,
      type: 'turn.completed',
      payload: { turn: makeTurn({ id: 't-1', status: 'completed' }) },
      createdAt: '2026-01-01T00:00:01Z',
    });
    await flushPromises();

    // Unmodified draft clears on ack
    await textarea.setValue('Second message');
    await wrapper.find('form').trigger('submit');
    stub.resolveSubmit({
      turn: makeTurn({ id: 't-2', status: 'queued' }),
      userMessage: {
        id: 'm-2',
        conversationId: 'c-1',
        turnId: 't-2',
        role: 'user',
        text: 'Second message',
        createdAt: '2026-01-01T00:00:02Z',
      },
      duplicate: false,
    });
    await flushPromises();
    expect((textarea.element as HTMLTextAreaElement).value).toBe('');
  });

  it('renders approval choices verbatim from the server and submits exact choice', async () => {
    const stub = makeStubClient();
    const wrapper = mount(ChatView, { props: { apiClient: stub.client } });
    await flushPromises();

    stub.emit({
      conversationId: 'c-1',
      seq: 1,
      type: 'turn.started',
      payload: { turn: makeTurn({ id: 't-1', status: 'running' }) },
      createdAt: '2026-01-01T00:00:00Z',
    });
    stub.emit({
      conversationId: 'c-1',
      seq: 2,
      type: 'approval.requested',
      payload: {
        approval: {
          id: 'appr-1',
          requestId: 'req-1',
          conversationId: 'c-1',
          turnId: 't-1',
          action: 'Run git push --force',
          choices: ['allow_once', 'allow_always', 'reject_once'],
          status: 'pending',
          selectedChoice: null,
          createdAt: '2026-01-01T00:00:00Z',
          resolvedAt: null,
        },
      },
      createdAt: '2026-01-01T00:00:00Z',
    });
    await flushPromises();

    const approvalButtons = wrapper.findAll('.wui-approval-card button');
    expect(approvalButtons.map((b) => b.text().trim())).toEqual([
      'allow_once',
      'allow_always',
      'reject_once',
    ]);

    await approvalButtons[1]!.trigger('click');
    await flushPromises();
    expect(stub.client.decideApproval).toHaveBeenCalledWith(
      'appr-1',
      'allow_always',
    );
  });

  it('hydrates full state on conversation.snapshot SSE recovery', async () => {
    const stub = makeStubClient();
    const wrapper = mount(ChatView, { props: { apiClient: stub.client } });
    await flushPromises();

    const snapshot: ConversationSnapshotDto = {
      conversation: {
        id: 'c-1',
        providerId: 'copilot',
        title: 'Recovered title',
        sessionState: 'ready',
        tipTurnId: 't-5',
        resumeToken: null,
        latestSeq: 42,
        createdAt: '2026-01-01T00:00:00Z',
        updatedAt: '2026-01-01T00:00:42Z',
      },
      messages: [
        {
          id: 'm-10',
          conversationId: 'c-1',
          turnId: 't-5',
          role: 'user',
          text: 'Recovered prompt',
          createdAt: '2026-01-01T00:00:10Z',
        },
        {
          id: 'm-11',
          conversationId: 'c-1',
          turnId: 't-5',
          role: 'assistant',
          text: 'Recovered answer',
          createdAt: '2026-01-01T00:00:20Z',
        },
      ],
      activeTurn: null,
      pendingApprovals: [],
      latestSeq: 42,
      streamingText: '',
      toolStatuses: [],
      configOptions: DEFAULT_CONFIG_OPTIONS,
    };

    stub.emit({
      conversationId: 'c-1',
      seq: 42,
      type: 'conversation.snapshot',
      payload: { snapshot },
      createdAt: '2026-01-01T00:00:42Z',
    });
    await flushPromises();

    expect(wrapper.find('.octo-chat-conv-title').text()).toBe(
      'Recovered title',
    );
    expect(wrapper.text()).toContain('Recovered prompt');
    expect(wrapper.text()).toContain('Recovered answer');
    expect(wrapper.find('.wui-model-picker > button').text()).toContain(
      'GPT-5',
    );
  });
});

describe('ChatView <KeepAlive> SSE hygiene', () => {
  function mountKeepAliveHost(apiClient: ChatApiClient) {
    const activeTab = ref<'chat' | 'other'>('chat');
    const OtherTab = defineComponent({
      name: 'OtherTab',
      setup() {
        return () => h('div', { 'data-testid': 'other-tab' }, 'Other view');
      },
    });
    const Host = defineComponent({
      name: 'KeepAliveHost',
      setup() {
        return () =>
          h(KeepAlive, null, {
            default: () =>
              activeTab.value === 'chat'
                ? h(ChatView, { key: 'chat', apiClient })
                : h(OtherTab, { key: 'other' }),
          });
      },
    });
    const wrapper = mount(Host);
    return { wrapper, activeTab };
  }

  it('pauses idle SSE on deactivation, preserves draft, and reconnects via afterSeq on activation', async () => {
    const stub = makeStubClient({ latestSeqByConversation: { 'c-1': 5 } });
    const { wrapper, activeTab } = mountKeepAliveHost(stub.client);
    await flushPromises();

    // Initial mount opens exactly one SSE stream at latestSeq = 5 (no duplicate from initial onActivated)
    expect(stub.subscribeCalls).toEqual([
      { conversationId: 'c-1', afterSeq: 5 },
    ]);
    expect(stub.unsubscribeSpies[0]).not.toHaveBeenCalled();

    // Receive an event advancing lastSeq to 7, and type a draft
    stub.emit({
      conversationId: 'c-1',
      seq: 7,
      type: 'conversation.updated',
      payload: { title: 'Updated before switch' },
      createdAt: '2026-01-01T00:00:07Z',
    });
    await flushPromises();
    const textarea = wrapper.find('textarea');
    await textarea.setValue('Draft kept across tab switch');

    // Switch away -> onDeactivated pauses idle SSE
    activeTab.value = 'other';
    await nextTick();
    await flushPromises();

    expect(wrapper.find('[data-testid="other-tab"]').exists()).toBe(true);
    expect(stub.unsubscribeSpies[0]).toHaveBeenCalledTimes(1);

    // Switch back -> onActivated reconnects with afterSeq = 7 and preserves draft
    activeTab.value = 'chat';
    await nextTick();
    await flushPromises();

    expect(stub.subscribeCalls).toEqual([
      { conversationId: 'c-1', afterSeq: 5 },
      { conversationId: 'c-1', afterSeq: 7 },
    ]);
    expect(
      (wrapper.find('textarea').element as HTMLTextAreaElement).value,
    ).toBe('Draft kept across tab switch');
  });

  it('pauses SSE once an in-flight turn completes while deactivated, then resumes on activation', async () => {
    const stub = makeStubClient({ latestSeqByConversation: { 'c-1': 1 } });
    const { wrapper, activeTab } = mountKeepAliveHost(stub.client);
    await flushPromises();

    // Start an active turn
    stub.emit({
      conversationId: 'c-1',
      seq: 2,
      type: 'turn.started',
      payload: { turn: makeTurn({ id: 't-1', status: 'running' }) },
      createdAt: '2026-01-01T00:00:02Z',
    });
    await flushPromises();

    // Switch away while turn is running -> SSE stays open until turn settles
    activeTab.value = 'other';
    await nextTick();
    await flushPromises();
    expect(stub.unsubscribeSpies[0]).not.toHaveBeenCalled();

    // Turn finishes while deactivated -> now-idle SSE closes automatically
    stub.emit({
      conversationId: 'c-1',
      seq: 3,
      type: 'turn.completed',
      payload: {
        turn: makeTurn({ id: 't-1', status: 'completed' }),
        assistantMessage: {
          id: 'm-a1',
          conversationId: 'c-1',
          turnId: 't-1',
          role: 'assistant',
          text: 'Done in background',
          createdAt: '2026-01-01T00:00:03Z',
        },
      },
      createdAt: '2026-01-01T00:00:03Z',
    });
    await flushPromises();
    expect(stub.unsubscribeSpies[0]).toHaveBeenCalledTimes(1);

    // Switch back -> reconnects at afterSeq = 3 and displays completed message
    activeTab.value = 'chat';
    await nextTick();
    await flushPromises();
    expect(stub.subscribeCalls).toEqual([
      { conversationId: 'c-1', afterSeq: 1 },
      { conversationId: 'c-1', afterSeq: 3 },
    ]);
    expect(wrapper.text()).toContain('Done in background');
  });

  it('refreshes providers on <KeepAlive> activation and updates selectedProviderId when providers change', async () => {
    const piProvider: ProviderDescriptorDto = {
      id: 'pi',
      label: 'Pi',
      capabilities: {
        tools: true,
        approvals: true,
        resume: true,
        fork: 'none',
      },
      available: true,
    };
    const stub = makeStubClient();
    const { wrapper, activeTab } = mountKeepAliveHost(stub.client);
    await flushPromises();

    expect(stub.client.listProviders).toHaveBeenCalledTimes(1);
    expect(wrapper.find('[data-testid="octo-chat-no-provider"]').exists()).toBe(
      false,
    );

    // Switch away -> plugin SSE pauses; unload all providers while deactivated
    activeTab.value = 'other';
    await nextTick();
    await flushPromises();
    expect(stub.pluginUnsubscribeSpies[0]).toHaveBeenCalledTimes(1);
    stub.setProviders([]);

    // Switch back -> onActivated refreshes providers and shows zero-provider state
    activeTab.value = 'chat';
    await nextTick();
    await flushPromises();
    expect(stub.client.listProviders).toHaveBeenCalledTimes(2);
    expect(wrapper.find('[data-testid="octo-chat-no-provider"]').exists()).toBe(
      true,
    );
    const newChatBtn = wrapper.find('[data-testid="octo-chat-new-button"]');
    expect(newChatBtn.attributes('disabled')).toBeDefined();

    // Switch away again, load a different provider (pi), then switch back
    activeTab.value = 'other';
    await nextTick();
    await flushPromises();
    stub.setProviders([piProvider]);

    activeTab.value = 'chat';
    await nextTick();
    await flushPromises();
    expect(stub.client.listProviders).toHaveBeenCalledTimes(3);
    expect(wrapper.find('[data-testid="octo-chat-no-provider"]').exists()).toBe(
      false,
    );
    expect(newChatBtn?.attributes('disabled')).toBeUndefined();

    // Clicking "+ New" uses the newly selected 'pi' provider
    await newChatBtn!.trigger('click');
    await flushPromises();
    expect(stub.client.createConversation).toHaveBeenCalledWith('pi');
  });
});

describe('ChatView live provider sync and Plugin Settings action', () => {
  it('syncs providers dynamically on plugin lifecycle events and updates selectedProviderId', async () => {
    const copilotProvider: ProviderDescriptorDto = {
      id: 'copilot',
      label: 'GitHub Copilot',
      capabilities: {
        tools: true,
        approvals: true,
        resume: true,
        fork: 'none',
      },
      available: true,
    };
    const piProvider: ProviderDescriptorDto = {
      id: 'pi',
      label: 'Pi',
      capabilities: {
        tools: true,
        approvals: true,
        resume: true,
        fork: 'none',
      },
      available: true,
    };

    const stub = makeStubClient({ providers: [], conversations: [] });
    const wrapper = mount(ChatView, { props: { apiClient: stub.client } });
    await flushPromises();

    expect(wrapper.find('[data-testid="octo-chat-no-provider"]').exists()).toBe(
      true,
    );
    expect(wrapper.find('textarea').attributes('disabled')).toBeDefined();

    // Hot-load copilot -> empty state clears and conversation auto-creates
    stub.setProviders([copilotProvider]);
    stub.emitPluginChange();
    await flushPromises();

    expect(wrapper.find('[data-testid="octo-chat-no-provider"]').exists()).toBe(
      false,
    );
    expect(stub.client.createConversation).toHaveBeenCalledWith('copilot');
    expect(wrapper.find('textarea').attributes('disabled')).toBeUndefined();

    // Unload copilot and load pi -> selectedProviderId switches to pi
    stub.setProviders([piProvider]);
    stub.emitPluginChange();
    await flushPromises();

    const newChatBtn = wrapper.get('[data-testid="octo-chat-new-button"]');
    await newChatBtn.trigger('click');
    await flushPromises();
    expect(stub.client.createConversation).toHaveBeenLastCalledWith('pi');

    // Unload all providers -> zero-provider guidance returns and composer disables
    stub.setProviders([]);
    stub.emitPluginChange();
    await flushPromises();

    expect(wrapper.find('[data-testid="octo-chat-no-provider"]').exists()).toBe(
      true,
    );
    expect(newChatBtn?.attributes('disabled')).toBeDefined();
    expect(wrapper.find('textarea').attributes('disabled')).toBeDefined();
  });

  it('navigates to Settings -> Plugins when clicking Open Plugin Settings in zero-provider empty state', async () => {
    const shell = makeStubShell();
    const stub = makeStubClient({ providers: [], conversations: [] });
    const wrapper = mount(ChatView, {
      props: { apiClient: stub.client, shell },
    });
    await flushPromises();

    const openSettingsBtn = wrapper.get(
      '[data-testid="octo-chat-open-plugin-settings"]',
    );
    expect(openSettingsBtn.text()).toContain('Open Plugin Settings');

    await openSettingsBtn.trigger('click');
    expect(shell.setActiveView).toHaveBeenCalledWith('settings', 'plugins');
  });

  it('navigates to Settings -> Plugins when clicking Open Plugin Settings in zero-provider history banner', async () => {
    const shell = makeStubShell();
    const stub = makeStubClient({
      providers: [],
      messagesByConversation: {
        'c-1': [
          {
            id: 'm-1',
            conversationId: 'c-1',
            turnId: 't-1',
            role: 'user',
            text: 'Saved prompt',
            createdAt: '2026-01-01T00:00:01Z',
          },
        ],
      },
    });
    const wrapper = mount(ChatView, {
      props: { apiClient: stub.client, shell },
    });
    await flushPromises();

    const openSettingsBtn = wrapper.get(
      '[data-testid="octo-chat-open-plugin-settings"]',
    );
    await openSettingsBtn.trigger('click');
    expect(shell.setActiveView).toHaveBeenCalledWith('settings', 'plugins');
  });
});

describe('ChatSettingsSection and ChatView defaultProvider', () => {
  const twoProviders: ProviderDescriptorDto[] = [
    {
      id: 'copilot',
      label: 'GitHub Copilot',
      capabilities: {
        tools: true,
        approvals: true,
        resume: true,
        fork: 'none',
      },
      available: true,
    },
    {
      id: 'pi',
      label: 'Pi',
      capabilities: {
        tools: true,
        approvals: true,
        resume: true,
        fork: 'none',
      },
      available: true,
    },
  ];

  it('registers Chat settings section via settingsSectionSlot', async () => {
    const collected: unknown[] = [];
    const hostPlugin = definePlugin({
      id: 'host',
      collects: [appBarSlot, viewSlot, settingsSectionSlot],
      activate(ctx) {
        ctx.slot(settingsSectionSlot).subscribe((entries) => {
          collected.splice(0, collected.length, ...entries.map((e) => e.value));
        });
      },
    });
    const reef = createReef();
    await reef.load(hostPlugin);
    await reef.load(chatWebPlugin);
    expect(collected).toEqual([
      expect.objectContaining({
        id: 'chat',
        label: 'Chat',
        component: ChatSettingsSection,
      }),
    ]);
    await reef.dispose();
  });

  it('loads, validates, saves, and resets defaults in ChatSettingsSection with provider-backed ModelPicker', async () => {
    const providerConfigByProvider: Record<
      string,
      (model?: string) => SessionConfigOptionDto[]
    > = {
      copilot: () => [
        {
          id: 'model',
          category: 'model',
          label: 'Model',
          currentValue: 'gpt-5',
          options: [
            { value: 'gpt-5', label: 'GPT-5' },
            { value: 'o3', label: 'o3' },
          ],
        },
      ],
      pi: (model?: string) =>
        model === 'claude-sonnet-4'
          ? [
              {
                id: 'model',
                category: 'model',
                label: 'Model',
                currentValue: 'claude-sonnet-4',
                options: [
                  { value: 'claude-haiku', label: 'Claude Haiku' },
                  { value: 'claude-sonnet-4', label: 'Claude Sonnet 4' },
                ],
              },
              {
                id: 'effort',
                category: 'effort',
                label: 'Effort',
                currentValue: 'medium',
                options: [
                  { value: 'medium', label: 'Medium' },
                  { value: 'high', label: 'High' },
                ],
              },
              {
                id: 'context_window',
                category: 'context_window',
                label: 'Context window',
                currentValue: '100k',
                options: [
                  { value: '100k', label: '100k' },
                  { value: '200k', label: '200k' },
                ],
              },
            ]
          : [
              {
                id: 'model',
                category: 'model',
                label: 'Model',
                currentValue: 'claude-haiku',
                options: [
                  { value: 'claude-haiku', label: 'Claude Haiku' },
                  { value: 'claude-sonnet-4', label: 'Claude Sonnet 4' },
                ],
              },
              {
                id: 'effort',
                category: 'effort',
                label: 'Effort',
                currentValue: 'low',
                options: [{ value: 'low', label: 'Low' }],
              },
            ],
    };

    const stub = makeStubClient({
      providers: twoProviders,
      providerConfigOptions: (providerId, opts) =>
        providerConfigByProvider[providerId]?.(opts?.model) ?? [],
      settings: { defaultProvider: 'copilot', defaultModel: 'gpt-5' },
    });
    const wrapper = mount(ChatSettingsSection, {
      props: { apiClient: stub.client },
    });
    await flushPromises();

    expect(
      (
        wrapper.get('[data-testid="chat-settings-provider"]')
          .element as HTMLSelectElement
      ).value,
    ).toBe('copilot');
    expect(stub.client.getProviderConfigOptions).toHaveBeenCalledWith(
      'copilot',
      expect.objectContaining({ model: 'gpt-5' }),
    );
    const picker = wrapper.findComponent(ModelPicker);
    expect(picker.exists()).toBe(true);
    expect(picker.props('disabled')).toBe(false);
    expect(picker.text()).toContain('GPT-5');

    // Relative cwd triggers client validation error without calling API
    await wrapper
      .get('[data-testid="chat-settings-cwd"]')
      .setValue('relative/dir');
    await wrapper.get('form').trigger('submit');
    await flushPromises();
    expect(wrapper.get('[data-testid="chat-settings-error"]').text()).toContain(
      'absolute path',
    );
    expect(stub.client.updateSettings).not.toHaveBeenCalled();

    // Reset restores last saved values and clears error
    await wrapper.get('[data-testid="chat-settings-reset"]').trigger('click');
    await flushPromises();
    expect(wrapper.find('[data-testid="chat-settings-error"]').exists()).toBe(
      false,
    );
    expect(
      (
        wrapper.get('[data-testid="chat-settings-cwd"]')
          .element as HTMLInputElement
      ).value,
    ).toBe('');

    // Switching provider to 'pi' clears incompatible 'gpt-5' and defaults to Auto
    await wrapper.get('[data-testid="chat-settings-provider"]').setValue('pi');
    await flushPromises();
    expect(picker.text()).toContain('Auto');
    expect(picker.text()).not.toContain('Provider default');

    // Selecting 'claude-sonnet-4' re-queries pi for model-dependent effort & context_window
    // and auto-populates unset effort ('medium') & context_window ('100k') with model defaults
    picker.vm.$emit('select', {
      optionId: 'model',
      value: 'claude-sonnet-4',
    });
    await flushPromises();
    expect(stub.client.getProviderConfigOptions).toHaveBeenLastCalledWith(
      'pi',
      expect.objectContaining({ model: 'claude-sonnet-4' }),
    );
    expect(picker.text()).toContain('Claude Sonnet 4 · Medium · 100k');

    picker.vm.$emit('select', { optionId: 'effort', value: 'high' });
    picker.vm.$emit('select', { optionId: 'context_window', value: '200k' });
    await nextTick();
    expect(picker.text()).toContain('Claude Sonnet 4 · High · 200k');

    await wrapper
      .get('[data-testid="chat-settings-cwd"]')
      .setValue('/workspace/app');
    await wrapper.get('form').trigger('submit');
    await flushPromises();

    expect(stub.client.updateSettings).toHaveBeenCalledWith({
      defaultProvider: 'pi',
      defaultModel: 'claude-sonnet-4',
      defaultEffort: 'high',
      defaultContextWindow: '200k',
      defaultCwd: '/workspace/app',
    });
    expect(
      wrapper.get('[data-testid="chat-settings-status"]').text(),
    ).toContain('Chat defaults saved.');
  });

  it('selects and persists the first available provider when unset, handles empty options, and shows zero-provider fallback', async () => {
    let resolveOptions: ((opts: SessionConfigOptionDto[]) => void) | undefined;
    const stub = makeStubClient({
      providers: twoProviders,
      providerConfigOptions: () =>
        new Promise<SessionConfigOptionDto[]>((resolve) => {
          resolveOptions = resolve;
        }),
      settings: {},
    });
    const wrapper = mount(ChatSettingsSection, {
      props: { apiClient: stub.client },
    });
    await flushPromises();

    const providerSelect = wrapper.get(
      '[data-testid="chat-settings-provider"]',
    );
    expect(providerSelect.text()).not.toContain('Auto (first available)');
    expect((providerSelect.element as HTMLSelectElement).value).toBe('copilot');
    expect(stub.client.updateSettings).toHaveBeenCalledWith({
      defaultProvider: 'copilot',
    });

    // Immediately loads options for the first available provider ('copilot')
    const picker = wrapper.findComponent(ModelPicker);
    expect(picker.props('disabled')).toBe(true);
    expect(picker.props('placeholder')).toBe('Loading options…');
    expect(wrapper.get('[data-testid="chat-settings-model-hint"]').text()).toBe(
      'Loading options…',
    );

    // Resolve with no options -> shows empty-options hint
    resolveOptions?.([]);
    await flushPromises();
    expect(picker.props('placeholder')).toBe('No configurable options');
    expect(wrapper.get('[data-testid="chat-settings-model-hint"]').text()).toBe(
      'No configurable options.',
    );

    // Zero-provider fallback stays clean and disabled
    const emptyStub = makeStubClient({
      providers: [],
      settings: {},
    });
    const emptyWrapper = mount(ChatSettingsSection, {
      props: { apiClient: emptyStub.client },
    });
    await flushPromises();
    const emptyPicker = emptyWrapper.findComponent(ModelPicker);
    expect(emptyPicker.props('disabled')).toBe(true);
    expect(emptyPicker.props('placeholder')).toBe('No providers available');
    expect(emptyStub.client.updateSettings).not.toHaveBeenCalled();
  });

  it('applies model defaults for unset or incompatible effort/context_window while preserving valid explicit selections', async () => {
    const modelOptions: Record<string, SessionConfigOptionDto[]> = {
      'model-a': [
        {
          id: 'model',
          category: 'model',
          label: 'Model',
          currentValue: 'model-a',
          options: [
            { value: 'model-a', label: 'Model A' },
            { value: 'model-b', label: 'Model B' },
            { value: 'model-c', label: 'Model C' },
          ],
        },
        {
          id: 'effort',
          category: 'effort',
          label: 'Effort',
          currentValue: 'medium',
          options: [
            { value: 'medium', label: 'Medium' },
            { value: 'high', label: 'High' },
          ],
        },
        {
          id: 'context_window',
          category: 'context_window',
          label: 'Context window',
          currentValue: '100k',
          options: [
            { value: '100k', label: '100k' },
            { value: '200k', label: '200k' },
          ],
        },
      ],
      'model-b': [
        {
          id: 'model',
          category: 'model',
          label: 'Model',
          currentValue: 'model-b',
          options: [
            { value: 'model-a', label: 'Model A' },
            { value: 'model-b', label: 'Model B' },
            { value: 'model-c', label: 'Model C' },
          ],
        },
        {
          id: 'effort',
          category: 'effort',
          label: 'Effort',
          currentValue: 'low',
          options: [
            { value: 'low', label: 'Low' },
            { value: 'high', label: 'High' },
          ],
        },
        {
          id: 'context_window',
          category: 'context_window',
          label: 'Context window',
          currentValue: '128k',
          options: [
            { value: '128k', label: '128k' },
            { value: '200k', label: '200k' },
          ],
        },
      ],
      'model-c': [
        {
          id: 'model',
          category: 'model',
          label: 'Model',
          currentValue: 'model-c',
          options: [
            { value: 'model-a', label: 'Model A' },
            { value: 'model-b', label: 'Model B' },
            { value: 'model-c', label: 'Model C' },
          ],
        },
        {
          id: 'effort',
          category: 'effort',
          label: 'Effort',
          currentValue: 'low',
          options: [{ value: 'low', label: 'Low' }],
        },
      ],
    };

    const stub = makeStubClient({
      providers: twoProviders,
      providerConfigOptions: (_providerId, opts) =>
        modelOptions[opts?.model ?? 'model-a'] ?? [],
      settings: { defaultProvider: 'pi' },
    });
    const wrapper = mount(ChatSettingsSection, {
      props: { apiClient: stub.client },
    });
    await flushPromises();

    const picker = wrapper.findComponent(ModelPicker);
    expect(stub.client.getProviderConfigOptions).toHaveBeenCalledTimes(1);

    // 1. Picking the currently-active default model ('model-a') populates its defaults synchronously
    picker.vm.$emit('select', { optionId: 'model', value: 'model-a' });
    await nextTick();
    expect(stub.client.getProviderConfigOptions).toHaveBeenCalledTimes(1);
    await wrapper.get('form').trigger('submit');
    await flushPromises();
    expect(stub.client.updateSettings).toHaveBeenLastCalledWith({
      defaultProvider: 'pi',
      defaultModel: 'model-a',
      defaultEffort: 'medium',
      defaultContextWindow: '100k',
      defaultCwd: null,
    });

    // 2. Explicitly choose 'high' effort and '200k' context_window, then switch to 'model-b'
    // which ALSO supports 'high' and '200k' -> both explicit selections are preserved
    picker.vm.$emit('select', { optionId: 'effort', value: 'high' });
    picker.vm.$emit('select', { optionId: 'context_window', value: '200k' });
    picker.vm.$emit('select', { optionId: 'model', value: 'model-b' });
    await flushPromises();
    await wrapper.get('form').trigger('submit');
    await flushPromises();
    expect(stub.client.updateSettings).toHaveBeenLastCalledWith({
      defaultProvider: 'pi',
      defaultModel: 'model-b',
      defaultEffort: 'high',
      defaultContextWindow: '200k',
      defaultCwd: null,
    });

    // 3. Switch to 'model-c' where 'high' is invalid (only 'low') and context_window is absent
    // -> effort resets to 'low' (model-c's default) and context_window clears to null
    picker.vm.$emit('select', { optionId: 'model', value: 'model-c' });
    await flushPromises();
    await wrapper.get('form').trigger('submit');
    await flushPromises();
    expect(stub.client.updateSettings).toHaveBeenLastCalledWith({
      defaultProvider: 'pi',
      defaultModel: 'model-c',
      defaultEffort: 'low',
      defaultContextWindow: null,
      defaultCwd: null,
    });

    // 4. Switching back to previously loaded 'model-b' or 'model-a' hits the local cache
    // synchronously without re-fetching or showing the loading hint
    expect(stub.client.getProviderConfigOptions).toHaveBeenCalledTimes(3);
    picker.vm.$emit('select', { optionId: 'model', value: 'model-b' });
    await nextTick();
    expect(stub.client.getProviderConfigOptions).toHaveBeenCalledTimes(3);
    expect(picker.props('disabled')).toBe(false);
    expect(
      wrapper.find('[data-testid="chat-settings-model-hint"]').exists(),
    ).toBe(false);

    picker.vm.$emit('select', { optionId: 'model', value: 'model-a' });
    await nextTick();
    expect(stub.client.getProviderConfigOptions).toHaveBeenCalledTimes(3);
  });

  it('uses Auto instead of Provider default and locks effort and context window to read-only Auto when model is Auto', async () => {
    const stub = makeStubClient({
      providers: twoProviders,
      providerConfigOptions: (providerId) =>
        providerId === 'copilot'
          ? [
              {
                id: 'model',
                category: 'model',
                label: 'Model',
                currentValue: 'gpt-5',
                options: [
                  { value: 'auto', label: 'Auto' },
                  { value: 'gpt-5', label: 'GPT-5' },
                ],
              },
              {
                id: 'reasoning_effort',
                category: 'effort',
                label: 'Reasoning Effort',
                currentValue: 'medium',
                options: [
                  { value: 'low', label: 'Low' },
                  { value: 'medium', label: 'Medium' },
                ],
              },
              {
                id: 'contextTier',
                category: 'context_window',
                label: 'Context Size',
                currentValue: 'default',
                options: [
                  { value: 'default', label: '272K' },
                  { value: 'long_context', label: '1.1M' },
                ],
              },
            ]
          : [
              {
                id: 'model',
                category: 'model',
                label: 'Model',
                currentValue: 'claude-sonnet-4',
                options: [
                  { value: 'claude-sonnet-4', label: 'Claude Sonnet 4' },
                  { value: 'claude-haiku', label: 'Claude Haiku' },
                ],
              },
              {
                id: 'effort',
                category: 'effort',
                label: 'Effort',
                currentValue: 'medium',
                options: [
                  { value: 'medium', label: 'Medium' },
                  { value: 'high', label: 'High' },
                ],
              },
              {
                id: 'context_window',
                category: 'context_window',
                label: 'Context window',
                currentValue: '200k',
                options: [
                  { value: '200k', label: '200K' },
                  { value: '1m', label: '1M' },
                ],
              },
            ],
      settings: { defaultProvider: 'copilot' },
    });
    const wrapper = mount(ChatSettingsSection, {
      props: { apiClient: stub.client },
    });
    await flushPromises();

    const picker = wrapper.findComponent(ModelPicker);
    expect(picker.get('button[aria-haspopup="menu"]').text()).toBe('Auto');
    expect(wrapper.text()).not.toContain('Provider default');
    expect(wrapper.text()).not.toContain('provider default');
    expect(
      wrapper.find('[data-testid="chat-settings-model-clear"]').exists(),
    ).toBe(false);

    // Native 'auto' choice is reused without duplication; effort & context_window are locked to read-only Auto
    const copilotOpts = picker.props('options');
    const copilotModel = copilotOpts.find((o) => o.category === 'model')!;
    expect(copilotModel.currentValue).toBe('auto');
    expect(copilotModel.options.map((c) => c.value)).toEqual(['auto', 'gpt-5']);
    expect(copilotOpts.find((o) => o.category === 'effort')).toMatchObject({
      currentValue: '__auto__',
      options: [{ value: '__auto__', label: 'Auto' }],
    });
    expect(
      copilotOpts.find((o) => o.category === 'context_window'),
    ).toMatchObject({
      currentValue: '__auto__',
      options: [{ value: '__auto__', label: 'Auto' }],
    });

    // Picking an explicit model unlocks effort & context_window options
    picker.vm.$emit('select', { optionId: 'model', value: 'gpt-5' });
    await flushPromises();
    expect(
      picker
        .props('options')
        .find((o) => o.category === 'effort')!
        .options.map((c) => c.value),
    ).toEqual(['low', 'medium']);
    expect(
      picker
        .props('options')
        .find((o) => o.category === 'context_window')!
        .options.map((c) => c.value),
    ).toEqual(['default', 'long_context']);

    // Picking Auto again resets model, effort, and context_window to Auto (saved as null)
    picker.vm.$emit('select', { optionId: 'model', value: 'auto' });
    await flushPromises();
    expect(picker.get('button[aria-haspopup="menu"]').text()).toBe('Auto');
    expect(
      picker.props('options').find((o) => o.category === 'effort')?.options,
    ).toEqual([{ value: '__auto__', label: 'Auto' }]);
    expect(
      picker.props('options').find((o) => o.category === 'context_window')
        ?.options,
    ).toEqual([{ value: '__auto__', label: 'Auto' }]);

    await wrapper.get('form').trigger('submit');
    await flushPromises();
    expect(stub.client.updateSettings).toHaveBeenLastCalledWith({
      defaultProvider: 'copilot',
      defaultModel: null,
      defaultEffort: null,
      defaultContextWindow: null,
      defaultCwd: null,
    });

    // Switching to a provider without a native 'auto' choice prepends synthetic Auto
    await wrapper.get('[data-testid="chat-settings-provider"]').setValue('pi');
    await flushPromises();
    const piOpts = picker.props('options');
    const piModel = piOpts.find((o) => o.category === 'model')!;
    expect(piModel.currentValue).toBe('__auto__');
    expect(piModel.options.map((c) => c.value)).toEqual([
      '__auto__',
      'claude-sonnet-4',
      'claude-haiku',
    ]);
    expect(piOpts.find((o) => o.category === 'effort')?.options).toEqual([
      { value: '__auto__', label: 'Auto' },
    ]);
    expect(
      piOpts.find((o) => o.category === 'context_window')?.options,
    ).toEqual([{ value: '__auto__', label: 'Auto' }]);
  });

  it('pre-selects defaultProvider in ChatView on mount and refreshes on activation', async () => {
    const stub = makeStubClient({
      providers: twoProviders,
      settings: { defaultProvider: 'pi' },
      conversations: [],
    });

    const activeTab = ref<'chat' | 'settings'>('chat');
    const Host = defineComponent({
      setup() {
        return () =>
          h(KeepAlive, null, {
            default: () =>
              activeTab.value === 'chat'
                ? h(ChatView, { apiClient: stub.client })
                : h('div', { 'data-testid': 'other' }, 'Settings'),
          });
      },
    });

    const wrapper = mount(Host);
    await flushPromises();

    // Auto-created initial conversation uses defaultProvider ('pi')
    expect(stub.client.createConversation).toHaveBeenCalledWith('pi');

    // Switch to Settings, change defaultProvider to 'copilot', switch back
    activeTab.value = 'settings';
    await nextTick();
    stub.setSettings({ defaultProvider: 'copilot' });

    activeTab.value = 'chat';
    await nextTick();
    await flushPromises();

    const newChatBtn = wrapper.get('[data-testid="octo-chat-new-button"]');
    await newChatBtn.trigger('click');
    await flushPromises();
    expect(stub.client.createConversation).toHaveBeenLastCalledWith('copilot');
  });

  it('renders + New in sidebar, allows switching provider before first message, and locks to plain text after first message', async () => {
    const providerModels: Record<string, SessionConfigOptionDto[]> = {
      copilot: [
        {
          id: 'model',
          category: 'model',
          label: 'Model',
          currentValue: 'gpt-5',
          options: [{ value: 'gpt-5', label: 'GPT-5' }],
        },
      ],
      pi: [
        {
          id: 'model',
          category: 'model',
          label: 'Model',
          currentValue: 'claude-sonnet-4',
          options: [{ value: 'claude-sonnet-4', label: 'Claude Sonnet 4' }],
        },
      ],
    };

    const stub = makeStubClient({
      providers: twoProviders,
      providerConfigOptions: (providerId) => providerModels[providerId] ?? [],
      configOptions: providerModels.copilot,
      settings: { defaultProvider: 'copilot' },
    });

    const wrapper = mount(ChatView, { props: { apiClient: stub.client } });
    await flushPromises();

    // Sidebar has "+ New" nav item (plus icon + "New"), no sidebar provider select,
    // and conversation list items omit provider subtitles
    expect(wrapper.find('#octo-chat-provider-select').exists()).toBe(false);
    const newBtn = wrapper.get('[data-testid="octo-chat-new-button"]');
    expect(newBtn.find('.octo-chat-new-icon').exists()).toBe(true);
    expect(newBtn.text().trim()).toBe('New');
    expect(wrapper.find('.octo-chat-conv-meta').exists()).toBe(false);
    expect(wrapper.get('.octo-chat-conv-select').text().trim()).toBe(
      'Existing chat',
    );

    // Before first message: interactive provider picker appears immediately before ModelPicker in footer.octo-chat-composer
    const footerEnd = wrapper.get(
      'footer.octo-chat-composer .wui-chat-composer__footer-end',
    );
    const children = Array.from(footerEnd.element.children);
    const providerIdx = children.findIndex((el) =>
      el.classList.contains('octo-chat-provider-picker'),
    );
    const modelIdx = children.findIndex((el) =>
      el.classList.contains('wui-model-picker'),
    );
    expect(providerIdx).toBeGreaterThanOrEqual(0);
    expect(modelIdx).toBe(providerIdx + 1);

    const pickerTrigger = wrapper.get(
      '[data-testid="octo-chat-provider-picker"]',
    );
    expect(pickerTrigger.text().trim()).toBe('GitHub Copilot');
    expect(pickerTrigger.attributes('disabled')).toBeUndefined();

    // Switch provider to Pi before first message
    await pickerTrigger.trigger('click');
    await nextTick();
    const piItem = wrapper
      .findAll('button[data-wui-menu-item-id]')
      .find((b) => b.attributes('data-wui-menu-item-id') === 'pi');
    expect(piItem).toBeDefined();
    await piItem!.trigger('click');
    await flushPromises();

    expect(stub.client.updateConversationProvider).toHaveBeenCalledWith(
      'c-1',
      'pi',
    );
    expect(
      wrapper.get('[data-testid="octo-chat-provider-picker"]').text().trim(),
    ).toBe('Pi');
    expect(wrapper.find('.wui-model-picker > button').text()).toContain(
      'Claude Sonnet 4',
    );

    // Send first message -> provider picker stays rendered before ModelPicker but becomes disabled
    await wrapper.find('textarea').setValue('Hello Pi');
    await wrapper.find('form').trigger('submit');
    stub.resolveSubmit({
      turn: makeTurn({ id: 't-1', status: 'queued' }),
      userMessage: {
        id: 'm-1',
        conversationId: 'c-1',
        turnId: 't-1',
        role: 'user',
        text: 'Hello Pi',
        createdAt: '2026-01-01T00:00:00Z',
      },
      duplicate: false,
    });
    await flushPromises();

    const lockedPicker = wrapper.get(
      '[data-testid="octo-chat-provider-picker"]',
    );
    expect(lockedPicker.text().trim()).toBe('Pi');
    expect(lockedPicker.attributes('disabled')).toBeDefined();

    const lockedChildren = Array.from(footerEnd.element.children);
    const lockedProviderIdx = lockedChildren.findIndex((el) =>
      el.classList.contains('octo-chat-provider-picker'),
    );
    const lockedModelIdx = lockedChildren.findIndex((el) =>
      el.classList.contains('wui-model-picker'),
    );
    expect(lockedProviderIdx).toBeGreaterThanOrEqual(0);
    expect(lockedModelIdx).toBe(lockedProviderIdx + 1);

    // Clicking "+ New" defaults back to configured defaultProvider ('copilot')
    await wrapper.get('[data-testid="octo-chat-new-button"]').trigger('click');
    await flushPromises();
    expect(stub.client.createConversation).toHaveBeenCalledWith('copilot');
  });

  it('supports switching provider in draft mode after deleting the last conversation and sends to selected provider', async () => {
    const providerModels: Record<string, SessionConfigOptionDto[]> = {
      copilot: [
        {
          id: 'model',
          category: 'model',
          label: 'Model',
          currentValue: 'gpt-5',
          options: [{ value: 'gpt-5', label: 'GPT-5' }],
        },
      ],
      pi: [
        {
          id: 'model',
          category: 'model',
          label: 'Model',
          currentValue: 'claude-sonnet-4',
          options: [{ value: 'claude-sonnet-4', label: 'Claude Sonnet 4' }],
        },
      ],
    };

    const stub = makeStubClient({
      providers: twoProviders,
      providerConfigOptions: (providerId) => providerModels[providerId] ?? [],
      configOptions: providerModels.copilot,
      settings: { defaultProvider: 'copilot' },
    });

    const wrapper = mount(ChatView, { props: { apiClient: stub.client } });
    await flushPromises();

    // Delete the only conversation -> enters draft mode
    const deleteBtn = wrapper.find('button[aria-label^="Delete "]');
    await deleteBtn.trigger('click');
    await flushPromises();

    // Provider picker is still interactive in draft mode
    const pickerTrigger = wrapper.get(
      '[data-testid="octo-chat-provider-picker"]',
    );
    expect(pickerTrigger.text().trim()).toBe('GitHub Copilot');

    await pickerTrigger.trigger('click');
    await nextTick();
    const piItem = wrapper
      .findAll('button[data-wui-menu-item-id]')
      .find((b) => b.attributes('data-wui-menu-item-id') === 'pi');
    await piItem!.trigger('click');
    await flushPromises();

    expect(stub.client.getProviderConfigOptions).toHaveBeenCalledWith(
      'pi',
      expect.any(Object),
    );
    expect(
      wrapper.get('[data-testid="octo-chat-provider-picker"]').text().trim(),
    ).toBe('Pi');
    expect(wrapper.find('.wui-model-picker > button').text()).toContain(
      'Claude Sonnet 4',
    );

    // Submitting in draft mode creates conversation with selected provider ('pi') and submits turn
    await wrapper.find('textarea').setValue('Draft message for Pi');
    await wrapper.find('form').trigger('submit');
    await flushPromises();

    expect(stub.client.createConversation).toHaveBeenCalledWith('pi');
    expect(stub.client.submitTurn).toHaveBeenCalledWith(
      'c-new',
      'Draft message for Pi',
      expect.any(String),
    );
  });
});
