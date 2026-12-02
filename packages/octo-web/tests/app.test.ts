import { flushPromises, mount } from '@vue/test-utils';
import { describe, expect, it, vi } from 'vitest';
import App from '../src/App.vue';
import type {
  ChatApiClient,
  ChatEventEnvelope,
  SubmitTurnResponse,
} from '../src/api/client.js';

function makeStubClient() {
  let onEvent: ((ev: ChatEventEnvelope) => void) | undefined;
  let resolveSubmit: ((val: SubmitTurnResponse) => void) | undefined;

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
      id: 'c-new',
      providerId,
      title: 'New chat',
      sessionState: 'unbound' as const,
      tipTurnId: null,
      resumeToken: null,
      latestSeq: 0,
      createdAt: '2026-01-01T00:00:00Z',
      updatedAt: '2026-01-01T00:00:00Z',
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
    })),
    deleteConversation: vi.fn(async () => {}),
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

    expect(wrapper.text()).toContain('Streaming hello');
    expect(wrapper.text()).toContain('Run tests');

    const allowBtn = wrapper
      .findAll('button')
      .find((b) => b.text().trim() === 'allow_once');
    expect(allowBtn).toBeDefined();
    await allowBtn!.trigger('click');
    expect(stub.client.decideApproval).toHaveBeenCalledWith(
      'apr-1',
      'allow_once',
    );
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
});
