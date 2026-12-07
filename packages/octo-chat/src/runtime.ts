import { randomUUID } from 'node:crypto';
import {
  ProviderError,
  type AgentProvider,
  type AgentProviderRegistry,
  type AgentSession,
  type OpenSessionRequest,
  type SessionConfigCategory,
  type SessionConfigOption,
  type SetSessionConfigRequest,
} from '@warmsea/octo-agent-sdk';
import type { PluginLogger } from '@warmsea/reef';
import type {
  ChatSettingsDto,
  NormalizedChatSettingsPatch,
} from './protocol.js';
import type {
  AdmitTurnResult,
  ApprovalRecord,
  ChatEventRecord,
  ChatStorage,
  ConversationRecord,
  DecideApprovalResult,
  MessageRecord,
  TurnRecord,
} from './storage.js';

export type ChatEventListener = (event: ChatEventRecord) => void;

export interface ChatRuntimeOptions {
  cancelGraceMs?: number;
  maxIdleSessions?: number;
  idleSessionTtlMs?: number;
  idleEvictionIntervalMs?: number;
  providerConfigCacheTtlMs?: number;
  defaultSettings?: ChatSettingsDto;
}

export interface ConversationSnapshot {
  conversation: ConversationRecord;
  messages: MessageRecord[];
  activeTurn: TurnRecord | null;
  pendingApprovals: ApprovalRecord[];
  latestSeq: number;
  streamingText: string;
  toolStatuses: Array<{ toolId: string; description: string }>;
  configOptions: SessionConfigOption[];
}

export type SetSessionConfigResult =
  | { kind: 'not_found' }
  | { kind: 'session_lost' }
  | { kind: 'updated'; configOptions: SessionConfigOption[] };

interface ActiveRun {
  turnId: string;
  conversationId: string;
  abortController: AbortController;
  cancelTimer?: ReturnType<typeof setTimeout>;
  settled: boolean;
  accumulatedText: string;
  toolStatuses: Array<{ toolId: string; description: string }>;
  forceSettle?: () => void;
}

function deriveTitle(text: string): string {
  const cleaned = text.replace(/\s+/g, ' ').trim();
  if (cleaned.length <= 60) return cleaned || 'New chat';
  return `${cleaned.slice(0, 57)}...`;
}

const DEFAULT_MAX_IDLE_SESSIONS = 8;
const DEFAULT_IDLE_SESSION_TTL_MS = 10 * 60_000;
const DEFAULT_PROVIDER_CONFIG_CACHE_TTL_MS = 60_000;

interface CachedProviderConfig {
  provider: AgentProvider;
  options: SessionConfigOption[];
  expiresAt: number;
}

interface InFlightProviderConfig {
  provider: AgentProvider;
  promise: Promise<SessionConfigOption[]>;
}

function cloneConfigOptions(
  options: readonly SessionConfigOption[],
): SessionConfigOption[] {
  return options.map((opt) => ({
    ...opt,
    options: opt.options.map((choice) => ({ ...choice })),
  }));
}

export class ChatRuntime {
  private readonly sessions = new Map<string, AgentSession>();
  private readonly sessionProviders = new Map<string, AgentProvider>();
  private readonly sessionLastUsedAt = new Map<string, number>();
  private readonly openingSessions = new Map<string, Promise<AgentSession>>();
  private readonly configUnsubscribers = new Map<string, () => void>();
  private readonly lastEmittedConfig = new Map<string, string>();
  private readonly providerConfigCache = new Map<
    string,
    CachedProviderConfig
  >();
  private readonly inFlightProviderConfig = new Map<
    string,
    InFlightProviderConfig
  >();
  private readonly activeRuns = new Map<string, ActiveRun>();
  private readonly inFlightApprovals = new Set<string>();
  private readonly listeners = new Map<string, Set<ChatEventListener>>();
  private readonly cancelGraceMs: number;
  private readonly maxIdleSessions: number;
  private readonly idleSessionTtlMs: number;
  private readonly idleEvictionIntervalMs: number;
  private readonly providerConfigCacheTtlMs: number;
  private readonly defaultSettings?: ChatSettingsDto;
  private idleEvictionTimer?: ReturnType<typeof setInterval>;
  private stopped = false;

  constructor(
    readonly storage: ChatStorage,
    readonly providers: AgentProviderRegistry,
    private readonly logger: PluginLogger,
    options?: ChatRuntimeOptions,
  ) {
    this.cancelGraceMs = options?.cancelGraceMs ?? 10_000;
    this.maxIdleSessions = Math.max(
      0,
      Math.floor(options?.maxIdleSessions ?? DEFAULT_MAX_IDLE_SESSIONS),
    );
    this.idleSessionTtlMs =
      options?.idleSessionTtlMs ?? DEFAULT_IDLE_SESSION_TTL_MS;
    this.idleEvictionIntervalMs =
      options?.idleEvictionIntervalMs ??
      Math.min(60_000, Math.max(10, Math.floor(this.idleSessionTtlMs / 2)));
    this.providerConfigCacheTtlMs = Math.max(
      0,
      options?.providerConfigCacheTtlMs ?? DEFAULT_PROVIDER_CONFIG_CACHE_TTL_MS,
    );
    this.defaultSettings = options?.defaultSettings;
  }

  getSettings(): ChatSettingsDto {
    return this.storage.getSettings(this.defaultSettings);
  }

  updateSettings(patch: NormalizedChatSettingsPatch): ChatSettingsDto {
    return this.storage.updateSettings(patch, this.defaultSettings);
  }

  async getProviderConfigOptions(
    providerId: string,
    options?: { model?: string },
  ): Promise<SessionConfigOption[]> {
    let provider: AgentProvider;
    try {
      provider = this.providers.requireProvider(providerId);
    } catch (error) {
      this.invalidateProviderConfigCache(providerId);
      throw error;
    }

    this.pruneStaleProviderConfigCache(providerId, provider);

    const requestedModel = options?.model?.trim() || undefined;
    const cacheKey = `${providerId}\0${requestedModel ?? ''}`;
    const now = Date.now();
    const cached = this.providerConfigCache.get(cacheKey);
    if (cached && cached.provider === provider && cached.expiresAt > now) {
      return cloneConfigOptions(cached.options);
    }
    if (cached) {
      this.providerConfigCache.delete(cacheKey);
    }

    const liveOptions = this.tryGetLiveProviderConfigOptions(
      providerId,
      provider,
      requestedModel,
    );
    if (liveOptions) {
      this.cacheProviderConfigOptions(cacheKey, provider, liveOptions);
      return cloneConfigOptions(liveOptions);
    }

    const inflight = this.inFlightProviderConfig.get(cacheKey);
    if (inflight && inflight.provider === provider) {
      return cloneConfigOptions(await inflight.promise);
    }

    const promise = this.probeProviderConfigOptions(
      providerId,
      provider,
      requestedModel,
    );
    const entry: InFlightProviderConfig = { provider, promise };
    this.inFlightProviderConfig.set(cacheKey, entry);
    try {
      const resolved = await promise;
      if (!this.stopped && this.providers.get(providerId) === provider) {
        this.cacheProviderConfigOptions(cacheKey, provider, resolved);
      }
      return cloneConfigOptions(resolved);
    } finally {
      if (this.inFlightProviderConfig.get(cacheKey) === entry) {
        this.inFlightProviderConfig.delete(cacheKey);
      }
    }
  }

  private invalidateProviderConfigCache(providerId: string): void {
    const prefix = `${providerId}\0`;
    for (const key of this.providerConfigCache.keys()) {
      if (key.startsWith(prefix)) {
        this.providerConfigCache.delete(key);
      }
    }
  }

  private pruneStaleProviderConfigCache(
    providerId: string,
    provider: AgentProvider,
  ): void {
    const prefix = `${providerId}\0`;
    for (const [key, entry] of this.providerConfigCache.entries()) {
      if (key.startsWith(prefix) && entry.provider !== provider) {
        this.providerConfigCache.delete(key);
      }
    }
  }

  private cacheProviderConfigOptions(
    cacheKey: string,
    provider: AgentProvider,
    options: readonly SessionConfigOption[],
  ): void {
    if (this.providerConfigCacheTtlMs <= 0) return;
    this.providerConfigCache.set(cacheKey, {
      provider,
      options: cloneConfigOptions(options),
      expiresAt: Date.now() + this.providerConfigCacheTtlMs,
    });
  }

  private tryGetLiveProviderConfigOptions(
    providerId: string,
    provider: AgentProvider,
    requestedModel: string | undefined,
  ): SessionConfigOption[] | undefined {
    for (const [conversationId, session] of this.sessions.entries()) {
      if (this.sessionProviders.get(conversationId) !== provider) continue;
      const conv = this.storage.getConversation(conversationId);
      if (!conv || conv.providerId !== providerId) continue;

      const options = session.getConfigOptions?.() ?? [];
      if (!requestedModel) {
        return cloneConfigOptions(options);
      }
      const modelOption = options.find((opt) => opt.category === 'model');
      if (
        !modelOption ||
        !session.setConfigOption ||
        modelOption.currentValue === requestedModel
      ) {
        return cloneConfigOptions(options);
      }
    }
    return undefined;
  }

  private async probeProviderConfigOptions(
    providerId: string,
    provider: AgentProvider,
    requestedModel: string | undefined,
  ): Promise<SessionConfigOption[]> {
    const session = await provider.open({
      start: 'fresh',
      branch: `probe:${providerId}:${randomUUID()}`,
    });
    try {
      let configOptions = session.getConfigOptions?.() ?? [];
      if (requestedModel && session.setConfigOption) {
        const modelOption = configOptions.find(
          (opt) => opt.category === 'model',
        );
        if (
          modelOption &&
          modelOption.currentValue !== requestedModel &&
          modelOption.options.some((choice) => choice.value === requestedModel)
        ) {
          configOptions = await session.setConfigOption({
            optionId: modelOption.id,
            value: requestedModel,
          });
        }
      }
      return cloneConfigOptions(configOptions);
    } finally {
      await session.close().catch(() => {});
    }
  }

  start(): void {
    const recovered = this.storage.recoverOnStartup();
    if (
      recovered.interruptedTurns.length > 0 ||
      recovered.expiredApprovals.length > 0
    ) {
      this.logger.info('Recovered interrupted chat turns on startup', {
        interruptedTurns: recovered.interruptedTurns.length,
        expiredApprovals: recovered.expiredApprovals.length,
      });
    }
  }

  subscribe(conversationId: string, listener: ChatEventListener): () => void {
    let set = this.listeners.get(conversationId);
    if (!set) {
      set = new Set();
      this.listeners.set(conversationId, set);
    }
    set.add(listener);
    return () => {
      set?.delete(listener);
      if (set && set.size === 0) {
        this.listeners.delete(conversationId);
      }
    };
  }

  private publish(event: ChatEventRecord): void {
    const set = this.listeners.get(event.conversationId);
    if (!set) return;
    for (const listener of set) {
      try {
        listener(event);
      } catch (error) {
        this.logger.warn('Chat event listener threw', {
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }
  }

  private emitAndPersist(
    conversationId: string,
    type: string,
    payload: Record<string, unknown>,
  ): ChatEventRecord {
    const event = this.storage.appendEvent(conversationId, type, payload);
    this.publish(event);
    return event;
  }

  private emitEphemeral(
    conversationId: string,
    type: string,
    payload: Record<string, unknown>,
  ): ChatEventRecord {
    const event: ChatEventRecord = {
      conversationId,
      seq: this.storage.allocateEphemeralSeq(conversationId),
      type,
      payload,
      createdAt: new Date().toISOString(),
    };
    this.publish(event);
    return event;
  }

  private touchSession(conversationId: string): void {
    if (!this.sessions.has(conversationId)) return;
    this.sessionLastUsedAt.delete(conversationId);
    this.sessionLastUsedAt.set(conversationId, Date.now());
  }

  private startIdleEvictionTimer(): void {
    if (
      this.idleEvictionTimer ||
      this.stopped ||
      !Number.isFinite(this.idleSessionTtlMs) ||
      this.idleSessionTtlMs <= 0
    ) {
      return;
    }
    this.idleEvictionTimer = setInterval(() => {
      if (this.stopped) return;
      this.evictIdleSessions();
    }, this.idleEvictionIntervalMs);
    this.idleEvictionTimer.unref?.();
  }

  private evictIdleSessions(excludeConversationId?: string): void {
    const now = Date.now();
    const evictable: Array<{ id: string; lastUsedAt: number }> = [];

    for (const [id, lastUsedAt] of this.sessionLastUsedAt.entries()) {
      if (id === excludeConversationId) continue;
      if (!this.sessions.has(id)) {
        this.sessionLastUsedAt.delete(id);
        continue;
      }
      if (this.activeRuns.has(id)) continue;
      const conv = this.storage.getConversation(id);
      if (conv && !conv.resumeToken && conv.tipTurnId !== null) {
        continue;
      }
      if (
        Number.isFinite(this.idleSessionTtlMs) &&
        this.idleSessionTtlMs > 0 &&
        now - lastUsedAt >= this.idleSessionTtlMs
      ) {
        void this.evictSession(id);
        continue;
      }
      evictable.push({ id, lastUsedAt });
    }

    const excludeCountsAsIdle =
      excludeConversationId !== undefined &&
      this.sessions.has(excludeConversationId) &&
      !this.activeRuns.has(excludeConversationId);
    const totalIdle = evictable.length + (excludeCountsAsIdle ? 1 : 0);
    const excess = totalIdle - this.maxIdleSessions;
    if (excess > 0) {
      for (let i = 0; i < Math.min(excess, evictable.length); i++) {
        void this.evictSession(evictable[i].id);
      }
    }
  }

  private emitConfigOptionsIfChanged(
    conversationId: string,
    configOptions: SessionConfigOption[],
  ): void {
    const serialized = JSON.stringify(configOptions);
    if (this.lastEmittedConfig.get(conversationId) === serialized) {
      return;
    }
    this.lastEmittedConfig.set(conversationId, serialized);
    this.emitAndPersist(conversationId, 'session.config', {
      configOptions,
    });
  }

  createConversation(input: {
    providerId: string;
    title?: string;
  }): ConversationRecord {
    return this.storage.createConversation(input);
  }

  listConversations(): ConversationRecord[] {
    return this.storage.listConversations();
  }

  getConversationSnapshot(
    conversationId: string,
  ): ConversationSnapshot | undefined {
    const conversation = this.storage.getConversation(conversationId);
    if (!conversation) return undefined;
    const activeRun = this.activeRuns.get(conversationId);
    const configOptions =
      this.sessions.get(conversationId)?.getConfigOptions?.() ?? [];
    return {
      conversation,
      messages: this.storage.listMessages(conversationId),
      activeTurn: this.storage.getActiveTurn(conversationId) ?? null,
      pendingApprovals: this.storage.listPendingApprovals(conversationId),
      latestSeq: Math.max(
        conversation.latestSeq,
        this.storage.getEffectiveLatestSeq(conversationId),
      ),
      streamingText: activeRun?.accumulatedText ?? '',
      toolStatuses: activeRun ? [...activeRun.toolStatuses] : [],
      configOptions,
    };
  }

  async ensureConversationSession(
    conversationId: string,
  ): Promise<ConversationSnapshot | undefined> {
    const conv = this.storage.getConversation(conversationId);
    if (!conv) return undefined;
    if (this.sessions.has(conversationId)) {
      this.touchSession(conversationId);
    } else if (conv.sessionState !== 'session_lost') {
      try {
        await this.ensureSession(conv);
      } catch (error) {
        this.logger.warn('Eager session open failed', {
          conversationId,
          providerId: conv.providerId,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }
    return this.getConversationSnapshot(conversationId);
  }

  async setSessionConfigOption(
    conversationId: string,
    request: SetSessionConfigRequest,
  ): Promise<SetSessionConfigResult> {
    const conv = this.storage.getConversation(conversationId);
    if (!conv) return { kind: 'not_found' };
    if (conv.sessionState === 'session_lost') {
      return { kind: 'session_lost' };
    }

    let session: AgentSession;
    try {
      session = await this.ensureSession(conv);
    } catch (error) {
      if (
        this.storage.getConversation(conversationId)?.sessionState ===
        'session_lost'
      ) {
        return { kind: 'session_lost' };
      }
      throw error;
    }

    if (!session.setConfigOption) {
      throw new ProviderError(
        'unsupported',
        'Provider does not support session configuration options.',
      );
    }

    const configOptions = await session.setConfigOption(request);
    this.emitConfigOptionsIfChanged(conversationId, configOptions);
    return { kind: 'updated', configOptions };
  }

  async deleteConversation(conversationId: string): Promise<boolean> {
    const active = this.activeRuns.get(conversationId);
    if (active) {
      active.settled = true;
      if (active.cancelTimer) {
        clearTimeout(active.cancelTimer);
        active.cancelTimer = undefined;
      }
      this.activeRuns.delete(conversationId);
      const session = this.sessions.get(conversationId);
      if (session) {
        try {
          await session.cancel(active.turnId);
        } catch {
          // Best-effort cancel before deletion
        }
      }
      active.abortController.abort();
    }
    await this.evictSession(conversationId);
    return this.storage.deleteConversation(conversationId);
  }

  submitTurn(input: {
    conversationId: string;
    clientRequestId: string;
    text: string;
  }): AdmitTurnResult | { kind: 'not_found' } | { kind: 'session_lost' } {
    const conv = this.storage.getConversation(input.conversationId);
    if (!conv) return { kind: 'not_found' };
    if (conv.sessionState === 'session_lost') {
      return { kind: 'session_lost' };
    }

    const admitted = this.storage.admitTurn(input);
    if (admitted.kind !== 'created') {
      return admitted;
    }

    this.publish(admitted.messageEvent);
    this.publish(admitted.turnEvent);

    if (conv.title === 'New chat') {
      const nextTitle = deriveTitle(input.text);
      if (nextTitle !== conv.title) {
        const updated = this.storage.updateConversationTitle(
          conv.id,
          nextTitle,
        );
        if (updated) {
          const { providerBindingJson: _omitted, ...conversationDto } = updated;
          void _omitted;
          this.emitAndPersist(conv.id, 'conversation.updated', {
            conversation: conversationDto,
            title: updated.title,
          });
        }
      }
    }

    void this.executeTurn(conv.id, admitted.turn.id, input.text).catch(
      (error) => {
        this.logger.error('Unhandled executeTurn error', {
          conversationId: conv.id,
          turnId: admitted.turn.id,
          error: error instanceof Error ? error.message : String(error),
        });
      },
    );
    return admitted;
  }

  private async ensureSession(
    conversation: ConversationRecord,
  ): Promise<AgentSession> {
    const cached = this.sessions.get(conversation.id);
    if (cached) {
      this.touchSession(conversation.id);
      return cached;
    }

    const inflight = this.openingSessions.get(conversation.id);
    if (inflight) return inflight;

    const opening = this.openSessionInternal(conversation);
    this.openingSessions.set(conversation.id, opening);
    try {
      return await opening;
    } finally {
      if (this.openingSessions.get(conversation.id) === opening) {
        this.openingSessions.delete(conversation.id);
      }
    }
  }

  private async openSessionInternal(
    conversation: ConversationRecord,
  ): Promise<AgentSession> {
    const current = this.storage.getConversation(conversation.id);
    if (!current) {
      throw new ProviderError(
        'context_unavailable',
        'Conversation no longer exists.',
      );
    }

    if (!current.resumeToken && current.tipTurnId !== null) {
      this.storage.updateSessionBinding(current.id, {
        sessionState: 'session_lost',
      });
      this.emitAndPersist(current.id, 'session.state', {
        sessionState: 'session_lost',
      });
      throw new ProviderError(
        'context_unavailable',
        'Conversation cannot be resumed because no resume token was stored.',
      );
    }

    const provider = this.providers.get(current.providerId);
    if (!provider) {
      throw new ProviderError(
        'upstream_failure',
        `Provider "${current.providerId}" is not available`,
      );
    }

    const settings = this.getSettings();
    const shouldResume = Boolean(
      current.resumeToken && current.tipTurnId !== null,
    );
    const request: OpenSessionRequest = shouldResume
      ? {
          start: 'resume',
          branch: current.id,
          tip: current.tipTurnId,
          resumeToken: current.resumeToken!,
        }
      : {
          start: 'fresh',
          branch: current.id,
          ...(settings.defaultCwd ? { cwd: settings.defaultCwd } : {}),
        };

    try {
      const session = await provider.open(request);
      if (this.stopped || !this.storage.getConversation(current.id)) {
        await session.close().catch(() => {});
        throw new ProviderError(
          'context_unavailable',
          'Conversation was closed while opening session.',
        );
      }

      if (request.start === 'fresh') {
        await this.applyDefaultConfigOptions(current.id, session, settings);
        if (this.stopped || !this.storage.getConversation(current.id)) {
          await session.close().catch(() => {});
          throw new ProviderError(
            'context_unavailable',
            'Conversation was closed while opening session.',
          );
        }
      }

      this.sessions.set(current.id, session);
      this.sessionProviders.set(current.id, provider);
      this.touchSession(current.id);
      this.startIdleEvictionTimer();
      this.evictIdleSessions(current.id);
      const initialConfig = session.getConfigOptions?.() ?? [];
      this.lastEmittedConfig.set(current.id, JSON.stringify(initialConfig));

      const prevUnsub = this.configUnsubscribers.get(current.id);
      if (prevUnsub) {
        this.configUnsubscribers.delete(current.id);
        try {
          prevUnsub();
        } catch {
          // ignore unsubscribe errors
        }
      }
      if (session.onConfigOptionsChanged) {
        const unsub = session.onConfigOptionsChanged((options) => {
          if (this.stopped) return;
          if (this.sessions.get(current.id) !== session) return;
          if (!this.storage.getConversation(current.id)) return;
          this.emitConfigOptionsIfChanged(current.id, options);
        });
        this.configUnsubscribers.set(current.id, unsub);
      }

      this.storage.updateSessionBinding(current.id, {
        sessionState: 'ready',
        resumeToken:
          current.tipTurnId !== null
            ? (session.binding.resumeToken ?? current.resumeToken)
            : null,
        providerBindingJson: JSON.stringify(session.binding),
      });
      this.emitAndPersist(current.id, 'session.state', {
        sessionState: 'ready',
      });
      return session;
    } catch (error) {
      const isPermanentSessionLoss =
        error instanceof ProviderError &&
        (error.code === 'context_unavailable' || error.code === 'unsupported');
      if (
        request.start === 'resume' &&
        isPermanentSessionLoss &&
        this.storage.getConversation(current.id)
      ) {
        this.storage.updateSessionBinding(current.id, {
          sessionState: 'session_lost',
        });
        this.emitAndPersist(current.id, 'session.state', {
          sessionState: 'session_lost',
        });
      }
      throw error;
    }
  }

  private async applyDefaultConfigOptions(
    conversationId: string,
    session: AgentSession,
    settings: ChatSettingsDto,
  ): Promise<void> {
    if (!session.setConfigOption || !session.getConfigOptions) {
      return;
    }

    const defaultsToApply: Array<{
      category: SessionConfigCategory;
      value: string | undefined;
    }> = [
      { category: 'model', value: settings.defaultModel },
      { category: 'effort', value: settings.defaultEffort },
      { category: 'context_window', value: settings.defaultContextWindow },
    ];

    let currentOptions = session.getConfigOptions();

    for (const { category, value } of defaultsToApply) {
      if (!value) continue;
      if (this.stopped || !this.storage.getConversation(conversationId)) {
        return;
      }

      const option = currentOptions.find((opt) => opt.category === category);
      if (!option) continue;
      if (!option.options.some((choice) => choice.value === value)) continue;
      if (option.currentValue === value) continue;

      try {
        currentOptions = await session.setConfigOption({
          optionId: option.id,
          value,
        });
      } catch (error) {
        this.logger.warn('Failed to apply default session config option', {
          conversationId,
          category,
          optionId: option.id,
          value,
          error: error instanceof Error ? error.message : String(error),
        });
        currentOptions = session.getConfigOptions();
      }
    }
  }

  private async evictSession(conversationId: string): Promise<void> {
    const unsub = this.configUnsubscribers.get(conversationId);
    if (unsub) {
      this.configUnsubscribers.delete(conversationId);
      try {
        unsub();
      } catch {
        // ignore unsubscribe errors
      }
    }
    this.lastEmittedConfig.delete(conversationId);
    this.sessionLastUsedAt.delete(conversationId);
    this.sessionProviders.delete(conversationId);
    const session = this.sessions.get(conversationId);
    if (!session) return;
    this.sessions.delete(conversationId);
    try {
      await session.close();
    } catch (error) {
      this.logger.warn('Failed to close evicted provider session', {
        conversationId,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  private finalizeTurn(
    run: ActiveRun,
    outcome: {
      status: 'completed' | 'failed' | 'cancelled' | 'interrupted';
      assistantText?: string;
      failureCode?: string | null;
      failureMessage?: string | null;
      resumeToken?: string;
    },
  ): void {
    if (run.settled) return;
    run.settled = true;
    if (run.cancelTimer) {
      clearTimeout(run.cancelTimer);
      run.cancelTimer = undefined;
    }
    this.activeRuns.delete(run.conversationId);

    if (!this.storage.getTurn(run.turnId)) {
      return;
    }

    if (outcome.status !== 'completed') {
      const expired = this.storage.expirePendingApprovalsForTurn(run.turnId);
      for (const item of expired) {
        this.publish(item.event);
      }
      void this.evictSession(run.conversationId);
    }

    if (outcome.status === 'completed') {
      this.storage.updateSessionBinding(run.conversationId, {
        sessionState: 'ready',
        tipTurnId: run.turnId,
        ...(outcome.resumeToken !== undefined
          ? { resumeToken: outcome.resumeToken }
          : {}),
      });
      this.touchSession(run.conversationId);
      this.evictIdleSessions(run.conversationId);
    } else {
      const conv = this.storage.getConversation(run.conversationId);
      if (
        conv &&
        !conv.resumeToken &&
        (conv.tipTurnId !== null || outcome.status === 'interrupted')
      ) {
        this.storage.updateSessionBinding(run.conversationId, {
          sessionState: 'session_lost',
        });
        this.emitAndPersist(run.conversationId, 'session.state', {
          sessionState: 'session_lost',
        });
      }
    }

    const completed = this.storage.completeTurn(run.turnId, {
      status: outcome.status,
      assistantText: outcome.assistantText,
      failureCode: outcome.failureCode,
      failureMessage: outcome.failureMessage,
    });
    if (completed.messageEvent) {
      this.publish(completed.messageEvent);
    }
    this.publish(completed.turnEvent);
  }

  private async executeTurn(
    conversationId: string,
    turnId: string,
    input: string,
  ): Promise<void> {
    const run: ActiveRun = {
      turnId,
      conversationId,
      abortController: new AbortController(),
      settled: false,
      accumulatedText: '',
      toolStatuses: [],
    };
    this.activeRuns.set(conversationId, run);
    this.storage.markTurnRunning(turnId);

    try {
      const conv = this.storage.getConversation(conversationId);
      if (!conv) return;

      const session = await this.ensureSession(conv);
      const stream = session.prompt(
        {
          turnId,
          parentTurnId: conv.tipTurnId,
          input,
        },
        run.abortController.signal,
      );

      for await (const event of stream) {
        if (run.settled) return;
        switch (event.type) {
          case 'text.delta': {
            run.accumulatedText += event.text;
            this.emitEphemeral(conversationId, 'turn.delta', {
              turnId,
              text: event.text,
            });
            break;
          }
          case 'tool.updated': {
            const idx = run.toolStatuses.findIndex(
              (t) => t.toolId === event.toolId,
            );
            const item = {
              toolId: event.toolId,
              description: event.description,
            };
            if (idx >= 0) {
              run.toolStatuses[idx] = item;
            } else {
              run.toolStatuses.push(item);
            }
            this.emitAndPersist(conversationId, 'turn.tool', {
              turnId,
              toolId: event.toolId,
              description: event.description,
            });
            break;
          }
          case 'approval.requested': {
            const { event: approvalEvent } = this.storage.createApproval({
              requestId: event.requestId,
              conversationId,
              turnId,
              action: event.action,
              choices: event.choices,
            });
            this.publish(approvalEvent);
            break;
          }
          case 'completed': {
            this.finalizeTurn(run, {
              status: 'completed',
              assistantText: run.accumulatedText,
              resumeToken: event.resumeToken ?? session.binding.resumeToken,
            });
            return;
          }
          case 'cancelled': {
            this.finalizeTurn(run, {
              status: 'cancelled',
              assistantText:
                run.accumulatedText.length > 0
                  ? run.accumulatedText
                  : undefined,
            });
            return;
          }
          case 'failed': {
            this.finalizeTurn(run, {
              status: 'failed',
              assistantText:
                run.accumulatedText.length > 0
                  ? run.accumulatedText
                  : undefined,
              failureCode: event.error.code,
              failureMessage: event.error.message,
            });
            return;
          }
        }
      }

      if (!run.settled) {
        this.finalizeTurn(run, {
          status: 'failed',
          assistantText:
            run.accumulatedText.length > 0 ? run.accumulatedText : undefined,
          failureCode: 'protocol_error',
          failureMessage: 'Provider stream ended without a terminal event.',
        });
      }
    } catch (error) {
      if (run.settled) return;
      const code =
        error instanceof ProviderError ? error.code : 'upstream_failure';
      const message =
        error instanceof Error ? error.message : 'Unexpected provider error';
      this.finalizeTurn(run, {
        status: 'failed',
        assistantText:
          run.accumulatedText.length > 0 ? run.accumulatedText : undefined,
        failureCode: code,
        failureMessage: message,
      });
    }
  }

  async cancelTurn(
    conversationId: string,
    turnId: string,
  ): Promise<'ok' | 'not_found' | 'not_active'> {
    const turn = this.storage.getTurn(turnId);
    if (!turn || turn.conversationId !== conversationId) {
      return 'not_found';
    }
    const run = this.activeRuns.get(conversationId);
    if (!run || run.turnId !== turnId || run.settled) {
      return 'not_active';
    }

    const session = this.sessions.get(conversationId);
    if (session) {
      try {
        await session.cancel(turnId);
      } catch (error) {
        this.logger.warn('Provider cancel threw', {
          conversationId,
          turnId,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }

    if (!run.settled && !run.cancelTimer) {
      run.cancelTimer = setTimeout(() => {
        if (run.settled) return;
        this.logger.warn('Provider did not terminate within cancel grace', {
          conversationId,
          turnId,
        });
        run.abortController.abort();
        void this.evictSession(conversationId);
        this.finalizeTurn(run, {
          status: 'interrupted',
          assistantText:
            run.accumulatedText.length > 0 ? run.accumulatedText : undefined,
          failureCode: 'outcome_unknown',
          failureMessage: 'Provider did not stop within cancel grace period.',
        });
      }, this.cancelGraceMs);
    }

    return 'ok';
  }

  async decideApproval(
    approvalId: string,
    choice: string,
  ): Promise<DecideApprovalResult> {
    const existing = this.storage.getApproval(approvalId);
    if (!existing) return { kind: 'not_found' };
    if (existing.status !== 'pending') {
      return { kind: 'already_resolved', approval: existing };
    }
    if (!existing.choices.includes(choice)) {
      return { kind: 'invalid_option', approval: existing };
    }
    if (this.inFlightApprovals.has(approvalId)) {
      throw new ProviderError(
        'conflict',
        'Approval decision is already in progress.',
      );
    }

    this.inFlightApprovals.add(approvalId);
    try {
      const session = this.sessions.get(existing.conversationId);
      if (session?.decide) {
        try {
          await session.decide({
            turnId: existing.turnId,
            requestId: existing.requestId,
            choice,
          });
        } catch (error) {
          this.logger.warn('Provider decide threw', {
            approvalId,
            error: error instanceof Error ? error.message : String(error),
          });
          throw error;
        }
      }
      const result = this.storage.decideApproval(approvalId, choice);
      if (result.kind === 'decided') {
        this.publish(result.event);
      }
      return result;
    } finally {
      this.inFlightApprovals.delete(approvalId);
    }
  }

  async stop(): Promise<void> {
    if (this.stopped) return;
    this.stopped = true;
    if (this.idleEvictionTimer) {
      clearInterval(this.idleEvictionTimer);
      this.idleEvictionTimer = undefined;
    }
    for (const run of this.activeRuns.values()) {
      if (run.cancelTimer) clearTimeout(run.cancelTimer);
      run.abortController.abort();
    }
    this.activeRuns.clear();
    this.inFlightApprovals.clear();
    for (const unsub of this.configUnsubscribers.values()) {
      try {
        unsub();
      } catch {
        // ignore unsubscribe errors
      }
    }
    this.configUnsubscribers.clear();
    this.lastEmittedConfig.clear();
    this.sessionLastUsedAt.clear();
    this.sessionProviders.clear();
    this.providerConfigCache.clear();
    this.inFlightProviderConfig.clear();
    this.openingSessions.clear();
    const closeAll = Array.from(this.sessions.values()).map((session) =>
      session.close().catch(() => {}),
    );
    this.sessions.clear();
    await Promise.all(closeAll);
    this.storage.close();
  }
}
