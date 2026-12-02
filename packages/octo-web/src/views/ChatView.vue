<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import {
  AgentTurn,
  ApprovalCard,
  ChatInput,
  ChatTranscript,
  MarkdownContent,
  ToolActivity,
  UserMessage,
  type ChatInputConfigChange,
  type ToolActivityItem,
} from '@warmsea/ui-ai';
import { Button } from '@warmsea/ui-vue';
import {
  createChatApiClient,
  type ApprovalRecord,
  type ChatApiClient,
  type ChatEventEnvelope,
  type ConversationRecord,
  type MessageRecord,
  type ProviderDescriptor,
  type SessionConfigOption,
  type ToolStatusRecord,
  type TurnRecord,
} from '../api/client.js';

const props = defineProps<{
  apiClient?: ChatApiClient;
}>();

const client: ChatApiClient = props.apiClient ?? createChatApiClient();

const providers = ref<ProviderDescriptor[]>([]);
const selectedProviderId = ref<string>('');
const conversations = ref<ConversationRecord[]>([]);
const activeConversationId = ref<string | null>(null);
const activeConversation = ref<ConversationRecord | null>(null);
const messages = ref<MessageRecord[]>([]);
const activeTurn = ref<TurnRecord | null>(null);
const streamingText = ref<string>('');
const toolStatuses = ref<ToolStatusRecord[]>([]);
const pendingApprovals = ref<ApprovalRecord[]>([]);
const configOptions = ref<SessionConfigOption[]>([]);
const updatingConfig = ref<boolean>(false);
const draft = ref<string>('');
const isSubmitting = ref<boolean>(false);
const errorText = ref<string>('');
const lastSeq = ref<number>(0);

let unsubscribeEvents: (() => void) | null = null;
const settledTurnIds = new Set<string>();

const canSubmit = computed(() => {
  if (!activeConversation.value) return false;
  if (activeConversation.value.sessionState === 'session_lost') return false;
  if (isSubmitting.value) return false;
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

function stopSubscription() {
  if (unsubscribeEvents) {
    unsubscribeEvents();
    unsubscribeEvents = null;
  }
}

function applyEvent(event: ChatEventEnvelope) {
  if (event.seq <= lastSeq.value) return;
  lastSeq.value = event.seq;

  switch (event.type) {
    case 'message.created': {
      const msg = event.payload.message as MessageRecord | undefined;
      if (msg && !messages.value.some((m) => m.id === msg.id)) {
        messages.value = [...messages.value, msg];
      }
      break;
    }
    case 'turn.started': {
      const turn = event.payload.turn as TurnRecord | undefined;
      if (turn) {
        activeTurn.value = turn;
      }
      streamingText.value = '';
      toolStatuses.value = [];
      break;
    }
    case 'turn.delta': {
      const delta = event.payload.text;
      if (typeof delta === 'string') {
        streamingText.value += delta;
      }
      break;
    }
    case 'turn.tool': {
      const toolId = String(event.payload.toolId ?? '');
      const description = String(event.payload.description ?? 'Running tool');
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
      const approval = event.payload.approval as ApprovalRecord | undefined;
      if (
        approval &&
        !pendingApprovals.value.some((a) => a.id === approval.id)
      ) {
        pendingApprovals.value = [...pendingApprovals.value, approval];
      }
      if (activeTurn.value) {
        activeTurn.value = { ...activeTurn.value, status: 'waiting_approval' };
      }
      break;
    }
    case 'approval.resolved': {
      const approval = event.payload.approval as ApprovalRecord | undefined;
      if (approval) {
        pendingApprovals.value = pendingApprovals.value.filter(
          (a) => a.id !== approval.id,
        );
      }
      break;
    }
    case 'session.state': {
      const state = event.payload.sessionState as
        ConversationRecord['sessionState'] | undefined;
      if (state && activeConversation.value) {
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
      const next = event.payload.configOptions;
      if (Array.isArray(next)) {
        configOptions.value =
          activeConversation.value?.sessionState === 'session_lost'
            ? []
            : (next as SessionConfigOption[]);
      }
      break;
    }
    case 'turn.completed':
    case 'turn.cancelled':
    case 'turn.failed':
    case 'turn.interrupted': {
      const turn = event.payload.turn as TurnRecord | undefined;
      if (turn?.id) {
        settledTurnIds.add(turn.id);
      }
      const assistantMsg = event.payload.assistantMessage as
        MessageRecord | undefined;
      if (
        assistantMsg &&
        !messages.value.some((m) => m.id === assistantMsg.id)
      ) {
        messages.value = [...messages.value, assistantMsg];
      }
      if (event.type === 'turn.failed' || event.type === 'turn.interrupted') {
        const failureCode = turn?.failureCode;
        const failureMsg =
          turn?.failureMessage ??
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
      break;
    }
  }
}

async function selectConversation(id: string) {
  stopSubscription();
  settledTurnIds.clear();
  errorText.value = '';
  streamingText.value = '';
  toolStatuses.value = [];

  try {
    const snapshot = await client.getConversation(id);
    activeConversationId.value = id;
    activeConversation.value = snapshot.conversation;
    messages.value = snapshot.messages;
    activeTurn.value = snapshot.activeTurn;
    pendingApprovals.value = snapshot.pendingApprovals;
    streamingText.value = snapshot.streamingText ?? '';
    toolStatuses.value = snapshot.toolStatuses ?? [];
    configOptions.value =
      snapshot.conversation.sessionState === 'session_lost'
        ? []
        : (snapshot.configOptions ?? []);
    lastSeq.value = snapshot.latestSeq;

    unsubscribeEvents = client.subscribeEvents(
      id,
      snapshot.latestSeq,
      applyEvent,
    );
  } catch (err) {
    errorText.value =
      err instanceof Error ? err.message : 'Failed to load conversation';
  }
}

async function handleCreateConversation() {
  const providerId = selectedProviderId.value || providers.value[0]?.id;
  if (!providerId) return;
  errorText.value = '';
  try {
    const created = await client.createConversation(providerId);
    conversations.value = [created.conversation, ...conversations.value];
    configOptions.value =
      created.conversation.sessionState === 'session_lost'
        ? []
        : created.configOptions;
    await selectConversation(created.conversation.id);
  } catch (err) {
    errorText.value =
      err instanceof Error ? err.message : 'Failed to create conversation';
  }
}

async function handleDeleteConversation(id: string) {
  errorText.value = '';
  try {
    await client.deleteConversation(id);
    conversations.value = conversations.value.filter((c) => c.id !== id);
    if (activeConversationId.value === id) {
      stopSubscription();
      activeConversationId.value = null;
      activeConversation.value = null;
      messages.value = [];
      activeTurn.value = null;
      pendingApprovals.value = [];
      configOptions.value = [];
      if (conversations.value.length > 0) {
        await selectConversation(conversations.value[0].id);
      }
    }
  } catch (err) {
    errorText.value =
      err instanceof Error ? err.message : 'Failed to delete conversation';
  }
}

async function handleSelectConfig(change: ChatInputConfigChange) {
  const initial = activeConversation.value;
  if (
    !initial ||
    initial.sessionState === 'session_lost' ||
    updatingConfig.value
  ) {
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
    errorText.value =
      err instanceof Error
        ? err.message
        : 'Failed to update session configuration';
  } finally {
    updatingConfig.value = false;
  }
}

async function handleSubmit(submittedText: string) {
  if (!activeConversationId.value) return;
  const trimmed = submittedText.trim();
  if (!trimmed) return;

  isSubmitting.value = true;
  errorText.value = '';
  const clientRequestId = generateRequestId();
  try {
    const res = await client.submitTurn(
      activeConversationId.value,
      submittedText,
      clientRequestId,
    );
    if (!messages.value.some((m) => m.id === res.userMessage.id)) {
      messages.value = [...messages.value, res.userMessage];
    }
    if (
      !settledTurnIds.has(res.turn.id) &&
      activeTurn.value?.id !== res.turn.id
    ) {
      activeTurn.value = res.turn;
    }
    // Clear draft ONLY after server ack and ONLY if user hasn't edited it since submit
    if (draft.value === submittedText) {
      draft.value = '';
    }
  } catch (err) {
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
  try {
    await client.decideApproval(approvalId, choice);
    pendingApprovals.value = pendingApprovals.value.filter(
      (a) => a.id !== approvalId,
    );
  } catch (err) {
    errorText.value =
      err instanceof Error ? err.message : 'Failed to submit decision';
  }
}

onMounted(async () => {
  try {
    const [providerList, convList] = await Promise.all([
      client.listProviders(),
      client.listConversations(),
    ]);
    providers.value = providerList;
    selectedProviderId.value =
      providerList.find((p) => p.available)?.id ?? providerList[0]?.id ?? '';
    conversations.value = convList;

    if (convList.length > 0) {
      await selectConversation(convList[0].id);
    } else if (selectedProviderId.value) {
      await handleCreateConversation();
    }
  } catch (err) {
    errorText.value =
      err instanceof Error ? err.message : 'Failed to initialize Octo Chat';
  }
});

onBeforeUnmount(() => {
  stopSubscription();
});
</script>

<template>
  <div class="octo-shell">
    <aside class="octo-sidebar" aria-label="Conversations">
      <header class="octo-sidebar-header">
        <h1 class="octo-brand">Octo</h1>
        <div class="octo-new-chat">
          <label class="octo-sr-only" for="provider-select">Provider</label>
          <select
            id="provider-select"
            v-model="selectedProviderId"
            class="octo-select"
          >
            <option
              v-for="p in providers"
              :key="p.id"
              :value="p.id"
              :disabled="!p.available"
            >
              {{ p.label }}{{ p.available ? '' : ' (unavailable)' }}
            </option>
          </select>
          <Button
            size="small"
            variant="outlined"
            :disabled="!selectedProviderId"
            @click="handleCreateConversation"
          >
            New chat
          </Button>
        </div>
      </header>

      <ul class="octo-conv-list">
        <li
          v-for="conv in conversations"
          :key="conv.id"
          class="octo-conv-item"
          :class="{ 'is-active': conv.id === activeConversationId }"
        >
          <button
            type="button"
            class="octo-conv-select"
            @click="selectConversation(conv.id)"
          >
            <span class="octo-conv-title">{{ conv.title }}</span>
            <span class="octo-conv-meta">{{ conv.providerId }}</span>
          </button>
          <button
            type="button"
            class="octo-conv-delete"
            :aria-label="`Delete ${conv.title}`"
            @click="handleDeleteConversation(conv.id)"
          >
            ×
          </button>
        </li>
      </ul>
    </aside>

    <main class="octo-main">
      <div
        v-if="activeConversation?.sessionState === 'session_lost'"
        class="octo-banner octo-banner-warning"
        role="alert"
      >
        <span>
          This provider session can no longer be resumed. Start a new chat to
          continue.
        </span>
        <Button
          size="small"
          variant="outlined"
          @click="handleCreateConversation"
        >
          New chat
        </Button>
      </div>

      <ChatTranscript
        class="octo-transcript-pane"
        label="Messages"
        :empty="isTranscriptEmpty"
      >
        <template #empty>
          <div class="octo-empty-state">
            <p class="octo-empty-title">Start a conversation</p>
            <p class="octo-empty-subtitle">
              Send a message below to chat with Octo.
            </p>
          </div>
        </template>

        <template v-for="msg in messages" :key="msg.id">
          <UserMessage v-if="msg.role === 'user'" :content="msg.text" />
          <AgentTurn
            v-else
            :label="
              msg.role === 'system' ? 'System message' : 'Assistant response'
            "
          >
            <MarkdownContent :content="msg.text" />
          </AgentTurn>
        </template>

        <AgentTurn v-if="hasActiveContent" :streaming="true">
          <ToolActivity
            v-if="toolStatuses.length === 1"
            :summary="toolStatuses[0].description"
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

      <footer class="octo-composer">
        <div v-if="isTurnActive" class="octo-active-bar">
          <span>Generating response…</span>
          <Button size="small" variant="outlined" @click="handleCancel">
            Stop
          </Button>
        </div>

        <ChatInput
          v-model="draft"
          label="Message"
          placeholder="Ask anything…"
          submit-label="Send"
          :can-submit="canSubmit"
          :disabled="
            !activeConversation ||
            activeConversation.sessionState === 'session_lost'
          "
          :config-options="configOptions"
          :config-disabled="
            updatingConfig ||
            !activeConversation ||
            activeConversation.sessionState === 'session_lost'
          "
          :error-text="errorText"
          @submit="handleSubmit"
          @select-config="handleSelectConfig"
        />
      </footer>
    </main>
  </div>
</template>
