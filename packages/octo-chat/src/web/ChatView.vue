<script setup lang="ts">
import {
  computed,
  onActivated,
  onBeforeUnmount,
  onDeactivated,
  onMounted,
  ref,
} from 'vue';
import type { WebShellService } from '@warmsea/reef-web';
import {
  AgentTurn,
  ApprovalCard,
  ChatComposer,
  ChatInput,
  ChatTranscript,
  MarkdownContent,
  ModePicker,
  ModelPicker,
  ToolActivity,
  UserMessage,
  type ModelPickerChange,
  type ToolActivityItem,
} from '@warmsea/ui-ai';
import { Button, IconButton, Menu, type MenuItem } from '@warmsea/ui-vue';
import type {
  ApprovalDto,
  ChatSettingsDto,
  ChatSseEvent,
  ConversationDto,
  ConversationSnapshotDto,
  MessageDto,
  ProviderDescriptorDto,
  SessionConfigOptionDto,
  ToolStatusDto,
  TurnDto,
  TurnStatus,
} from '../protocol.js';
import { ApiError, createChatApiClient, type ChatApiClient } from './client.js';

type ClientTurnStatus = TurnStatus | 'waiting_approval';
type ClientTurnViewModel = Omit<TurnDto, 'status'> & {
  status: ClientTurnStatus;
};

const props = defineProps<{
  apiClient?: ChatApiClient;
  pluginId?: string;
  shell?: WebShellService;
}>();

const client: ChatApiClient =
  props.apiClient ?? createChatApiClient({ baseUrl: props.shell?.apiBaseUrl });

const providers = ref<ProviderDescriptorDto[]>([]);
const providersLoaded = ref<boolean>(false);
const noProviderLoaded = ref<boolean>(false);
const defaultProviderId = ref<string | null>(null);
const selectedProviderId = ref<string | null>(null);
const conversations = ref<ConversationDto[]>([]);
const activeConversationId = ref<string | null>(null);
const activeConversation = ref<ConversationDto | null>(null);
const messages = ref<MessageDto[]>([]);
const activeTurn = ref<ClientTurnViewModel | null>(null);
const streamingText = ref<string>('');
const toolStatuses = ref<ToolStatusDto[]>([]);
const pendingApprovals = ref<ApprovalDto[]>([]);
const configOptions = ref<SessionConfigOptionDto[]>([]);
const updatingConfig = ref<boolean>(false);
const switchingProvider = ref<boolean>(false);
const draft = ref<string>('');
const isSubmitting = ref<boolean>(false);
const errorText = ref<string>('');
const connectionStatus = ref<'connected' | 'reconnecting'>('connected');
const lastSeq = ref<number>(0);

let unsubscribeEvents: (() => void) | null = null;
let unsubscribePluginEvents: (() => void) | null = null;
let selectionRequestId = 0;
let selectionAbortController: AbortController | null = null;
let providerRefreshId = 0;
let providerSwitchRequestId = 0;
let draftConfigAbortController: AbortController | null = null;
let isUnmounted = false;
let isDeactivated = false;
let needsProviderRefreshOnActivate = false;
let isCreatingConversation = false;
let ssePaused = false;
const settledTurnIds = new Set<string>();
const providerConfigCache = new Map<string, SessionConfigOptionDto[]>();
const pendingDraftConfig = new Map<string, string>();

const isZeroProvider = computed(
  () =>
    noProviderLoaded.value ||
    (providersLoaded.value && providers.value.length === 0),
);

const hasAvailableProvider = computed(() =>
  providers.value.some((p) => p.available),
);

function resolveDefaultProviderId(): string | null {
  if (defaultProviderId.value) {
    const preferred = providers.value.find(
      (p) => p.id === defaultProviderId.value && p.available,
    );
    if (preferred) return preferred.id;
  }
  return providers.value.find((p) => p.available)?.id ?? null;
}

const canCreateConversation = computed(
  () => resolveDefaultProviderId() !== null,
);

const activeProviderId = computed<string | null>(
  () => activeConversation.value?.providerId ?? selectedProviderId.value,
);

const activeProviderLabel = computed<string>(() => {
  const id = activeProviderId.value;
  if (!id) return '';
  return providers.value.find((p) => p.id === id)?.label ?? id;
});

const providerMenuItems = computed<MenuItem[]>(() =>
  providers.value.map((p) => ({
    id: p.id,
    label: p.available ? p.label : `${p.label} (unavailable)`,
    checked: p.id === activeProviderId.value,
    disabled: !p.available,
  })),
);

const isProviderLocked = computed(
  () =>
    messages.value.length > 0 ||
    activeTurn.value !== null ||
    isSubmitting.value ||
    activeConversation.value?.sessionState === 'session_lost',
);

const showComposerProvider = computed(() => Boolean(activeProviderId.value));

const canPickProvider = computed(
  () =>
    !isProviderLocked.value &&
    !isZeroProvider.value &&
    hasAvailableProvider.value,
);

const isComposerDisabled = computed(
  () =>
    isZeroProvider.value ||
    (!activeConversation.value && !hasAvailableProvider.value) ||
    activeConversation.value?.sessionState === 'session_lost',
);

const canSubmit = computed(() => {
  if (isComposerDisabled.value) return false;
  if (isSubmitting.value || switchingProvider.value) return false;
  if (
    activeTurn.value &&
    ['queued', 'running', 'waiting_approval'].includes(activeTurn.value.status)
  ) {
    return false;
  }
  return draft.value.trim().length > 0;
});

const isTurnActive = computed(
  () =>
    activeTurn.value !== null &&
    ['queued', 'running', 'waiting_approval'].includes(activeTurn.value.status),
);

const hasActiveContent = computed(
  () =>
    isTurnActive.value &&
    (streamingText.value.length > 0 || toolStatuses.value.length > 0),
);

const isTranscriptEmpty = computed(
  () =>
    messages.value.length === 0 &&
    !hasActiveContent.value &&
    pendingApprovals.value.length === 0,
);

const toolActivityItems = computed<ToolActivityItem[]>(() =>
  toolStatuses.value.map((tool) => ({
    id: tool.toolId,
    summary: tool.description,
    status: 'running',
  })),
);

function generateRequestId(): string {
  if (
    typeof crypto !== 'undefined' &&
    typeof crypto.randomUUID === 'function'
  ) {
    return crypto.randomUUID();
  }
  return `req-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function isNoProviderLoadedError(err: unknown): boolean {
  return (
    err instanceof ApiError &&
    err.status === 503 &&
    err.code === 'no_provider_loaded'
  );
}

function markZeroProviderState() {
  noProviderLoaded.value = true;
  providers.value = [];
  selectedProviderId.value = null;
  errorText.value = '';
}

function applyProviders(
  providerList: ProviderDescriptorDto[],
  nextDefaultProvider?: string | null,
) {
  providers.value = providerList;
  providersLoaded.value = true;
  noProviderLoaded.value = providerList.length === 0;

  if (nextDefaultProvider !== undefined) {
    const prevDefault = defaultProviderId.value;
    defaultProviderId.value = nextDefaultProvider;
    if (
      nextDefaultProvider !== prevDefault &&
      nextDefaultProvider !== null &&
      providerList.some((p) => p.id === nextDefaultProvider && p.available)
    ) {
      selectedProviderId.value = nextDefaultProvider;
      return;
    }
  }

  const currentStillAvailable =
    selectedProviderId.value !== null &&
    providerList.some((p) => p.id === selectedProviderId.value && p.available);
  if (!currentStillAvailable) {
    const preferred = defaultProviderId.value
      ? providerList.find(
          (p) => p.id === defaultProviderId.value && p.available,
        )
      : undefined;
    const firstAvailable = providerList.find((p) => p.available);
    selectedProviderId.value = preferred?.id ?? firstAvailable?.id ?? null;
  }
}

function stopPluginEventsSubscription() {
  if (unsubscribePluginEvents) {
    unsubscribePluginEvents();
    unsubscribePluginEvents = null;
  }
}

function startPluginEventsSubscription() {
  if (unsubscribePluginEvents || !client.subscribePluginEvents) return;
  unsubscribePluginEvents = client.subscribePluginEvents(() => {
    void refreshProviders();
  });
}

async function refreshProviders() {
  const requestId = ++providerRefreshId;
  const wasZeroProvider = isZeroProvider.value;
  try {
    const [providerList, settings] = await Promise.all([
      client.listProviders(),
      client.getSettings().catch(() => undefined),
    ]);
    if (isUnmounted || requestId !== providerRefreshId) return;
    applyProviders(
      providerList,
      settings !== undefined ? (settings.defaultProvider ?? null) : undefined,
    );
    if (
      wasZeroProvider &&
      conversations.value.length === 0 &&
      !activeConversationId.value &&
      hasAvailableProvider.value
    ) {
      await handleCreateConversation();
    }
  } catch (err) {
    if (isUnmounted || requestId !== providerRefreshId) return;
    if (isNoProviderLoadedError(err)) {
      markZeroProviderState();
    }
  }
}

function handleOpenPluginSettings() {
  props.shell?.setActiveView('settings', 'plugins');
}

function stopSubscription() {
  if (unsubscribeEvents) {
    unsubscribeEvents();
    unsubscribeEvents = null;
  }
  connectionStatus.value = 'connected';
}

function subscribeToConversation(id: string, afterSeq: number) {
  stopSubscription();
  ssePaused = false;
  unsubscribeEvents = client.subscribeEvents(
    id,
    afterSeq,
    (event) => {
      if (event.conversationId !== activeConversationId.value) return;
      connectionStatus.value = 'connected';
      applyEvent(event);
    },
    () => {
      if (activeConversationId.value === id) {
        connectionStatus.value = 'reconnecting';
      }
    },
    () => {
      if (activeConversationId.value === id) {
        connectionStatus.value = 'connected';
      }
    },
  );
}

function cancelPendingSelection() {
  selectionRequestId += 1;
  if (selectionAbortController) {
    selectionAbortController.abort();
    selectionAbortController = null;
  }
}

function cancelPendingDraftConfig() {
  if (draftConfigAbortController) {
    draftConfigAbortController.abort();
    draftConfigAbortController = null;
  }
}

function cacheProviderConfig(
  providerId: string | null | undefined,
  options: SessionConfigOptionDto[],
) {
  if (providerId && options.length > 0) {
    providerConfigCache.set(providerId, options);
  }
}

async function loadDraftProviderConfigOptions(
  providerId: string | null,
  model?: string,
) {
  cancelPendingDraftConfig();
  const reqId = ++providerSwitchRequestId;

  if (
    !providerId ||
    !providers.value.some((p) => p.id === providerId && p.available)
  ) {
    configOptions.value = [];
    return;
  }

  if (!model) {
    const cached = providerConfigCache.get(providerId);
    configOptions.value = cached ?? [];
  }

  const controller = new AbortController();
  draftConfigAbortController = controller;

  try {
    const fetched = await client.getProviderConfigOptions(providerId, {
      model,
      signal: controller.signal,
    });
    if (
      isUnmounted ||
      reqId !== providerSwitchRequestId ||
      activeConversation.value !== null ||
      selectedProviderId.value !== providerId
    ) {
      return;
    }
    draftConfigAbortController = null;
    if (!model) {
      cacheProviderConfig(providerId, fetched);
    }
    configOptions.value = fetched;
  } catch (err) {
    if (
      isUnmounted ||
      reqId !== providerSwitchRequestId ||
      controller.signal.aborted
    ) {
      return;
    }
    draftConfigAbortController = null;
    if (isNoProviderLoadedError(err)) {
      markZeroProviderState();
    }
  }
}

function applySnapshot(snapshot: ConversationSnapshotDto) {
  activeConversation.value = snapshot.conversation;
  selectedProviderId.value = snapshot.conversation.providerId;
  conversations.value = conversations.value.map((conv) =>
    conv.id === snapshot.conversation.id
      ? { ...conv, ...snapshot.conversation }
      : conv,
  );
  messages.value = snapshot.messages;
  activeTurn.value = snapshot.activeTurn
    ? {
        ...snapshot.activeTurn,
        status:
          snapshot.pendingApprovals.length > 0
            ? 'waiting_approval'
            : snapshot.activeTurn.status,
      }
    : null;
  pendingApprovals.value = snapshot.pendingApprovals;
  streamingText.value = snapshot.streamingText ?? '';
  toolStatuses.value = snapshot.toolStatuses ?? [];
  const nextOptions =
    snapshot.conversation.sessionState === 'session_lost'
      ? []
      : (snapshot.configOptions ?? []);
  configOptions.value = nextOptions;
  cacheProviderConfig(snapshot.conversation.providerId, nextOptions);
  lastSeq.value = snapshot.latestSeq;
}

function applyEvent(event: ChatSseEvent) {
  if (event.conversationId !== activeConversationId.value) return;
  if (event.seq <= lastSeq.value) return;
  lastSeq.value = event.seq;

  switch (event.type) {
    case 'conversation.snapshot': {
      applySnapshot(event.payload.snapshot);
      break;
    }
    case 'conversation.updated': {
      const updated = event.payload.conversation;
      const nextTitle =
        typeof event.payload.title === 'string'
          ? event.payload.title
          : updated?.title;
      if (updated) {
        conversations.value = conversations.value.map((conv) =>
          conv.id === updated.id ? { ...conv, ...updated } : conv,
        );
        if (activeConversation.value?.id === updated.id) {
          activeConversation.value = {
            ...activeConversation.value,
            ...updated,
          };
        }
      } else if (nextTitle) {
        conversations.value = conversations.value.map((conv) =>
          conv.id === event.conversationId
            ? { ...conv, title: nextTitle }
            : conv,
        );
        if (activeConversation.value?.id === event.conversationId) {
          activeConversation.value = {
            ...activeConversation.value,
            title: nextTitle,
          };
        }
      }
      break;
    }
    case 'message.created': {
      const msg = event.payload.message;
      if (!messages.value.some((m) => m.id === msg.id)) {
        messages.value = [...messages.value, msg];
      }
      break;
    }
    case 'turn.started': {
      activeTurn.value = event.payload.turn;
      streamingText.value = '';
      toolStatuses.value = [];
      break;
    }
    case 'turn.delta': {
      streamingText.value += event.payload.text;
      break;
    }
    case 'turn.tool': {
      const { toolId, description } = event.payload;
      const next = [...toolStatuses.value];
      const idx = next.findIndex((t) => t.toolId === toolId);
      if (idx >= 0) {
        next[idx] = { toolId, description };
      } else {
        next.push({ toolId, description });
      }
      toolStatuses.value = next;
      break;
    }
    case 'approval.requested': {
      const approval = event.payload.approval;
      if (!pendingApprovals.value.some((a) => a.id === approval.id)) {
        pendingApprovals.value = [...pendingApprovals.value, approval];
      }
      if (activeTurn.value) {
        activeTurn.value = { ...activeTurn.value, status: 'waiting_approval' };
      }
      break;
    }
    case 'approval.resolved': {
      const approval = event.payload.approval;
      pendingApprovals.value = pendingApprovals.value.filter(
        (a) => a.id !== approval.id,
      );
      break;
    }
    case 'session.state': {
      const state = event.payload.sessionState;
      if (activeConversation.value) {
        activeConversation.value = {
          ...activeConversation.value,
          sessionState: state,
        };
        if (state === 'session_lost') {
          configOptions.value = [];
        }
      }
      break;
    }
    case 'session.config': {
      configOptions.value =
        activeConversation.value?.sessionState === 'session_lost'
          ? []
          : event.payload.configOptions;
      break;
    }
    case 'turn.completed':
    case 'turn.cancelled':
    case 'turn.failed':
    case 'turn.interrupted': {
      const turn = event.payload.turn;
      if (turn.id) {
        settledTurnIds.add(turn.id);
      }
      const assistantMsg = event.payload.assistantMessage;
      if (
        assistantMsg &&
        !messages.value.some((m) => m.id === assistantMsg.id)
      ) {
        messages.value = [...messages.value, assistantMsg];
      }
      if (event.type === 'turn.failed' || event.type === 'turn.interrupted') {
        const failureCode = turn.failureCode;
        const failureMsg =
          turn.failureMessage ??
          (typeof event.payload.message === 'string'
            ? event.payload.message
            : '');
        if (failureCode === 'auth_required') {
          errorText.value =
            failureMsg ||
            'Authentication required. Sign in to the provider CLI locally and retry.';
        } else if (failureMsg.length > 0) {
          errorText.value = failureMsg;
        }
      }
      activeTurn.value = null;
      streamingText.value = '';
      toolStatuses.value = [];
      pendingApprovals.value = [];
      if (isDeactivated && unsubscribeEvents) {
        stopSubscription();
        ssePaused = true;
      }
      break;
    }
  }
}

async function selectConversation(id: string) {
  cancelPendingSelection();
  const requestId = selectionRequestId;
  const controller = new AbortController();
  selectionAbortController = controller;

  stopSubscription();
  ssePaused = false;
  settledTurnIds.clear();
  errorText.value = '';
  streamingText.value = '';
  toolStatuses.value = [];

  try {
    const snapshot = await client.getConversation(id, {
      signal: controller.signal,
    });
    if (requestId !== selectionRequestId) return;

    selectionAbortController = null;
    activeConversationId.value = id;
    applySnapshot(snapshot);

    if (isDeactivated && !isTurnActive.value) {
      ssePaused = true;
    } else {
      subscribeToConversation(id, snapshot.latestSeq);
    }
  } catch (err) {
    if (requestId !== selectionRequestId || controller.signal.aborted) return;
    selectionAbortController = null;
    errorText.value =
      err instanceof Error ? err.message : 'Failed to load conversation';
  }
}

async function handleCreateConversation() {
  if (isCreatingConversation) return;
  const providerId = resolveDefaultProviderId();
  if (!providerId) return;
  cancelPendingDraftConfig();
  pendingDraftConfig.clear();
  isCreatingConversation = true;
  errorText.value = '';
  selectedProviderId.value = providerId;
  try {
    const created = await client.createConversation(providerId);
    conversations.value = [created.conversation, ...conversations.value];
    const nextOptions =
      created.conversation.sessionState === 'session_lost'
        ? []
        : created.configOptions;
    configOptions.value = nextOptions;
    cacheProviderConfig(created.conversation.providerId, nextOptions);
    await selectConversation(created.conversation.id);
  } catch (err) {
    if (isNoProviderLoadedError(err)) {
      markZeroProviderState();
      return;
    }
    errorText.value =
      err instanceof Error ? err.message : 'Failed to create conversation';
  } finally {
    isCreatingConversation = false;
  }
}

async function handleDeleteConversation(id: string) {
  errorText.value = '';
  try {
    await client.deleteConversation(id);
    conversations.value = conversations.value.filter((c) => c.id !== id);
    if (activeConversationId.value === id) {
      cancelPendingSelection();
      stopSubscription();
      ssePaused = false;
      activeConversationId.value = null;
      activeConversation.value = null;
      messages.value = [];
      activeTurn.value = null;
      pendingApprovals.value = [];
      configOptions.value = [];
      pendingDraftConfig.clear();
      if (conversations.value.length > 0) {
        await selectConversation(conversations.value[0]!.id);
      } else {
        const nextProvider = resolveDefaultProviderId();
        selectedProviderId.value = nextProvider;
        void loadDraftProviderConfigOptions(nextProvider);
      }
    }
  } catch (err) {
    errorText.value =
      err instanceof Error ? err.message : 'Failed to delete conversation';
  }
}

async function handleSelectProvider(item: MenuItem) {
  if (
    !canPickProvider.value ||
    switchingProvider.value ||
    updatingConfig.value
  ) {
    return;
  }
  const nextProviderId = item.id;
  if (!nextProviderId || nextProviderId === activeProviderId.value) return;
  if (!providers.value.some((p) => p.id === nextProviderId && p.available)) {
    return;
  }

  const currentConv = activeConversation.value;
  if (!currentConv) {
    selectedProviderId.value = nextProviderId;
    pendingDraftConfig.clear();
    void loadDraftProviderConfigOptions(nextProviderId);
    return;
  }

  const conversationId = currentConv.id;
  const previousProviderId = currentConv.providerId;
  const previousConfigOptions = configOptions.value;
  const reqId = ++providerSwitchRequestId;

  switchingProvider.value = true;
  errorText.value = '';
  selectedProviderId.value = nextProviderId;
  configOptions.value = providerConfigCache.get(nextProviderId) ?? [];

  try {
    const updated = await client.updateConversationProvider(
      conversationId,
      nextProviderId,
    );
    if (
      isUnmounted ||
      reqId !== providerSwitchRequestId ||
      activeConversationId.value !== conversationId
    ) {
      return;
    }
    activeConversation.value = updated.conversation;
    conversations.value = conversations.value.map((conv) =>
      conv.id === updated.conversation.id
        ? { ...conv, ...updated.conversation }
        : conv,
    );
    const nextOptions =
      updated.conversation.sessionState === 'session_lost'
        ? []
        : updated.configOptions;
    configOptions.value = nextOptions;
    cacheProviderConfig(updated.conversation.providerId, nextOptions);
  } catch (err) {
    if (isUnmounted || reqId !== providerSwitchRequestId) return;
    if (isNoProviderLoadedError(err)) {
      markZeroProviderState();
      return;
    }
    selectedProviderId.value = previousProviderId;
    configOptions.value = previousConfigOptions;
    errorText.value =
      err instanceof Error ? err.message : 'Failed to switch provider';
  } finally {
    if (reqId === providerSwitchRequestId) {
      switchingProvider.value = false;
    }
  }
}

const modelConfigOptions = computed(() =>
  configOptions.value.filter(
    (option) =>
      option.options.length > 0 && (option.category as string) !== 'mode',
  ),
);

const modeConfigOption = computed(() =>
  configOptions.value.find(
    (option) =>
      option.options.length > 0 && (option.category as string) === 'mode',
  ),
);

async function handleSelectConfig(change: ModelPickerChange) {
  if (updatingConfig.value || switchingProvider.value) {
    return;
  }
  const initial = activeConversation.value;
  if (!initial) {
    if (!selectedProviderId.value) return;
    pendingDraftConfig.set(change.optionId, change.value);
    const matchedOption = configOptions.value.find(
      (opt) => opt.id === change.optionId,
    );
    configOptions.value = configOptions.value.map((opt) =>
      opt.id === change.optionId ? { ...opt, currentValue: change.value } : opt,
    );
    if (matchedOption?.category === 'model') {
      void loadDraftProviderConfigOptions(
        selectedProviderId.value,
        change.value,
      );
    }
    return;
  }
  if (initial.sessionState === 'session_lost') {
    return;
  }
  const conversationId = initial.id;
  updatingConfig.value = true;
  errorText.value = '';
  try {
    const result = await client.updateConfigOption(
      conversationId,
      change.optionId,
      change.value,
    );
    const current = activeConversation.value;
    if (
      current?.id === conversationId &&
      current.sessionState !== 'session_lost'
    ) {
      configOptions.value = result.configOptions;
    }
  } catch (err) {
    if (isNoProviderLoadedError(err)) {
      markZeroProviderState();
      return;
    }
    errorText.value =
      err instanceof Error
        ? err.message
        : 'Failed to update session configuration';
  } finally {
    updatingConfig.value = false;
  }
}

async function handleSubmit(submittedText: string) {
  const trimmed = submittedText.trim();
  if (!trimmed) return;

  isSubmitting.value = true;
  errorText.value = '';
  const clientRequestId = generateRequestId();
  try {
    let targetConversationId = activeConversationId.value;
    if (!targetConversationId) {
      const providerId = selectedProviderId.value ?? resolveDefaultProviderId();
      if (!providerId) return;
      cancelPendingDraftConfig();
      const created = await client.createConversation(providerId);
      targetConversationId = created.conversation.id;
      conversations.value = [created.conversation, ...conversations.value];
      activeConversationId.value = targetConversationId;
      activeConversation.value = created.conversation;
      let nextOptions =
        created.conversation.sessionState === 'session_lost'
          ? []
          : created.configOptions;
      cacheProviderConfig(created.conversation.providerId, nextOptions);
      if (pendingDraftConfig.size > 0) {
        const entries = [...pendingDraftConfig.entries()];
        pendingDraftConfig.clear();
        for (const [optionId, value] of entries) {
          try {
            const updated = await client.updateConfigOption(
              targetConversationId,
              optionId,
              value,
            );
            nextOptions = updated.configOptions;
          } catch {
            // Keep session default if draft option no longer applies
          }
        }
      }
      configOptions.value = nextOptions;
      lastSeq.value = created.conversation.latestSeq;
      subscribeToConversation(
        targetConversationId,
        created.conversation.latestSeq,
      );
    }

    const res = await client.submitTurn(
      targetConversationId,
      submittedText,
      clientRequestId,
    );
    if (activeConversationId.value === targetConversationId) {
      if (!messages.value.some((m) => m.id === res.userMessage.id)) {
        messages.value = [...messages.value, res.userMessage];
      }
      if (
        !settledTurnIds.has(res.turn.id) &&
        activeTurn.value?.id !== res.turn.id
      ) {
        activeTurn.value = res.turn;
      }
    }
    // Clear draft ONLY after server ack and ONLY if user hasn't edited it since submit
    if (draft.value === submittedText) {
      draft.value = '';
    }
  } catch (err) {
    if (isNoProviderLoadedError(err)) {
      markZeroProviderState();
      return;
    }
    errorText.value =
      err instanceof Error ? err.message : 'Failed to send message';
  } finally {
    isSubmitting.value = false;
  }
}

async function handleCancel() {
  if (!activeConversationId.value || !activeTurn.value) return;
  try {
    await client.cancelTurn(activeConversationId.value, activeTurn.value.id);
  } catch (err) {
    errorText.value =
      err instanceof Error ? err.message : 'Failed to cancel turn';
  }
}

async function handleApprovalDecision(approvalId: string, choice: string) {
  const targetConversationId = activeConversationId.value;
  try {
    await client.decideApproval(approvalId, choice);
    if (activeConversationId.value === targetConversationId) {
      pendingApprovals.value = pendingApprovals.value.filter(
        (a) => a.id !== approvalId,
      );
    }
  } catch (err) {
    errorText.value =
      err instanceof Error ? err.message : 'Failed to submit decision';
  }
}

onMounted(async () => {
  startPluginEventsSubscription();
  const initRefreshId = ++providerRefreshId;
  try {
    const [providerList, convList, settings] = await Promise.all([
      client.listProviders(),
      client.listConversations(),
      client.getSettings().catch((): ChatSettingsDto => ({})),
    ]);
    if (isUnmounted) return;
    if (initRefreshId === providerRefreshId) {
      applyProviders(providerList, settings.defaultProvider ?? null);
    }
    conversations.value = convList;

    if (convList.length > 0) {
      await selectConversation(convList[0]!.id);
    } else if (hasAvailableProvider.value) {
      await handleCreateConversation();
    }
  } catch (err) {
    if (isUnmounted) return;
    if (isNoProviderLoadedError(err)) {
      markZeroProviderState();
      return;
    }
    errorText.value =
      err instanceof Error ? err.message : 'Failed to initialize Octo Chat';
  }
});

onDeactivated(() => {
  isDeactivated = true;
  needsProviderRefreshOnActivate = true;
  stopPluginEventsSubscription();
  if (!isTurnActive.value && unsubscribeEvents) {
    stopSubscription();
    ssePaused = true;
  }
});

onActivated(() => {
  isDeactivated = false;
  if (needsProviderRefreshOnActivate) {
    needsProviderRefreshOnActivate = false;
    startPluginEventsSubscription();
    void refreshProviders();
  }
  if (ssePaused && activeConversationId.value && !unsubscribeEvents) {
    subscribeToConversation(activeConversationId.value, lastSeq.value);
  }
});

onBeforeUnmount(() => {
  isUnmounted = true;
  cancelPendingSelection();
  cancelPendingDraftConfig();
  stopSubscription();
  stopPluginEventsSubscription();
  ssePaused = false;
});
</script>

<template>
  <div class="octo-chat-layout" data-testid="octo-chat-view">
    <aside class="octo-chat-sidebar" aria-label="Conversations">
      <header class="octo-chat-sidebar-header">
        <h1 class="octo-chat-brand">Octo</h1>
        <div class="octo-chat-new-chat">
          <button
            type="button"
            class="octo-chat-new-button"
            data-testid="octo-chat-new-button"
            :disabled="!canCreateConversation"
            @click="handleCreateConversation"
          >
            <svg
              class="octo-chat-new-icon"
              viewBox="0 0 16 16"
              width="14"
              height="14"
              fill="none"
              stroke="currentColor"
              stroke-width="1.5"
              stroke-linecap="round"
              aria-hidden="true"
            >
              <path d="M8 3.25v9.5M3.25 8h9.5" />
            </svg>
            <span>New</span>
          </button>
        </div>
      </header>

      <ul class="octo-chat-conv-list">
        <li
          v-for="conv in conversations"
          :key="conv.id"
          class="octo-chat-conv-item"
          :class="{ 'is-active': conv.id === activeConversationId }"
        >
          <button
            type="button"
            class="octo-chat-conv-select"
            @click="selectConversation(conv.id)"
          >
            <span class="octo-chat-conv-title">{{ conv.title }}</span>
          </button>
          <IconButton
            size="small"
            variant="subtle"
            :label="`Delete ${conv.title}`"
            @click="handleDeleteConversation(conv.id)"
          >
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="2"
              stroke-linecap="round"
              stroke-linejoin="round"
              focusable="false"
            >
              <path d="M18 6 6 18" />
              <path d="m6 6 12 12" />
            </svg>
          </IconButton>
        </li>
      </ul>
    </aside>

    <main class="octo-chat-main">
      <div
        v-if="connectionStatus === 'reconnecting'"
        class="octo-chat-banner octo-chat-banner-info"
        role="status"
        aria-live="polite"
      >
        <span>Connection lost — reconnecting…</span>
      </div>

      <div
        v-if="isZeroProvider && activeConversation && !isTranscriptEmpty"
        class="octo-chat-banner octo-chat-banner-warning"
        data-testid="octo-chat-no-provider"
        role="status"
      >
        <span>
          No agent provider plugin is loaded. Load or enable a provider plugin
          to start new chats or send messages. Existing conversation history
          remains browsable.
        </span>
        <Button
          v-if="props.shell"
          size="small"
          variant="outlined"
          data-testid="octo-chat-open-plugin-settings"
          @click="handleOpenPluginSettings"
        >
          Open Plugin Settings
        </Button>
      </div>

      <div
        v-if="activeConversation?.sessionState === 'session_lost'"
        class="octo-chat-banner octo-chat-banner-warning"
        role="alert"
      >
        <span>
          This provider session can no longer be resumed. Start a new chat to
          continue.
        </span>
        <Button
          size="small"
          variant="outlined"
          :disabled="!canCreateConversation"
          @click="handleCreateConversation"
        >
          New chat
        </Button>
      </div>

      <ChatTranscript
        class="octo-chat-transcript-pane"
        label="Messages"
        :empty="isTranscriptEmpty"
      >
        <template #empty>
          <div
            v-if="isZeroProvider"
            class="octo-chat-empty-state"
            data-testid="octo-chat-no-provider"
          >
            <p class="octo-chat-empty-title">No agent providers loaded</p>
            <p class="octo-chat-empty-subtitle">
              Load or enable an agent provider plugin to start a conversation.
            </p>
            <div v-if="props.shell" class="octo-chat-empty-actions">
              <Button
                size="small"
                variant="outlined"
                data-testid="octo-chat-open-plugin-settings"
                @click="handleOpenPluginSettings"
              >
                Open Plugin Settings
              </Button>
            </div>
          </div>
          <div v-else class="octo-chat-empty-state">
            <p class="octo-chat-empty-title">Start a conversation</p>
            <p class="octo-chat-empty-subtitle">
              {{
                !hasAvailableProvider && providers.length > 0
                  ? 'No providers are currently available.'
                  : 'Send a message below to chat with Octo.'
              }}
            </p>
          </div>
        </template>

        <template v-for="msg in messages" :key="msg.id">
          <UserMessage v-if="msg.role === 'user'" :content="msg.text" />
          <AgentTurn v-else label="Assistant response">
            <MarkdownContent :content="msg.text" />
          </AgentTurn>
        </template>

        <AgentTurn v-if="hasActiveContent" :streaming="true">
          <ToolActivity
            v-if="toolStatuses.length === 1"
            :summary="toolStatuses[0]!.description"
            status="running"
          />
          <ToolActivity
            v-else-if="toolStatuses.length > 1"
            :summary="`Running ${toolStatuses.length} tools`"
            status="running"
            :items="toolActivityItems"
            :default-open="true"
          />
          <MarkdownContent v-if="streamingText" :content="streamingText" />
        </AgentTurn>

        <ApprovalCard
          v-for="approval in pendingApprovals"
          :key="approval.id"
          :action="approval.action"
          :choices="approval.choices"
          @decide="handleApprovalDecision(approval.id, $event)"
        />
      </ChatTranscript>

      <footer class="octo-chat-composer">
        <ChatComposer>
          <template #header>
            <div v-if="isTurnActive" class="octo-chat-active-bar">
              <span>Generating response…</span>
              <Button size="small" variant="outlined" @click="handleCancel">
                Stop
              </Button>
            </div>
          </template>

          <ChatInput
            v-model="draft"
            label="Message"
            placeholder="Ask anything…"
            submit-label="Send"
            :can-submit="canSubmit"
            :disabled="isComposerDisabled"
            :error-text="errorText"
            @submit="handleSubmit"
          />

          <template #footer-end>
            <Menu
              v-if="showComposerProvider"
              class="octo-chat-provider-picker"
              :label="`Provider: ${activeProviderLabel}`"
              :items="providerMenuItems"
              :disabled="
                !canPickProvider || switchingProvider || updatingConfig
              "
              @select="handleSelectProvider"
            >
              <template #trigger="{ triggerProps }">
                <Button
                  variant="subtle"
                  size="small"
                  data-testid="octo-chat-provider-picker"
                  :aria-label="`Provider: ${activeProviderLabel}`"
                  v-bind="triggerProps"
                >
                  <span class="octo-chat-provider-picker-label">
                    {{ activeProviderLabel }}
                  </span>
                  <svg
                    class="octo-chat-provider-picker-chevron"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    stroke-width="2"
                    stroke-linecap="round"
                    stroke-linejoin="round"
                    aria-hidden="true"
                    focusable="false"
                  >
                    <path d="m6 9 6 6 6-6" />
                  </svg>
                </Button>
              </template>
            </Menu>
            <ModelPicker
              v-if="modelConfigOptions.length > 0"
              :options="modelConfigOptions"
              :disabled="
                switchingProvider || updatingConfig || isComposerDisabled
              "
              @select="handleSelectConfig"
            />
            <ModePicker
              v-if="modeConfigOption"
              :model-value="modeConfigOption.currentValue"
              :options="modeConfigOption.options"
              :label="modeConfigOption.label"
              :disabled="
                switchingProvider || updatingConfig || isComposerDisabled
              "
              @select="
                handleSelectConfig({
                  optionId: modeConfigOption.id,
                  value: $event,
                })
              "
            />
          </template>
        </ChatComposer>
      </footer>
    </main>
  </div>
</template>
