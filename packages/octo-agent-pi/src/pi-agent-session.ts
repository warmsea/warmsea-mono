import { createHash } from 'node:crypto';
import type {
  AgentSession as NativeSession,
  AgentSessionEvent,
} from '@earendil-works/pi-coding-agent';
import {
  parse,
  ProviderError,
  schemas,
  type AgentSession,
  type FailureCode,
  type PromptRequest,
  type SessionBinding,
  type SessionCapabilities,
  type SessionConfigOption,
  type SetSessionConfigRequest,
  type TurnEvent,
} from '@warmsea/octo-agent-sdk';
import { formatPiResumeToken } from './pi-runtime.js';

export const capabilities = Object.freeze({
  tools: false,
  approvals: false,
  resume: false,
  fork: 'none',
} as const);
export const resumableCapabilities = Object.freeze({
  ...capabilities,
  resume: true,
} as const);
export type NativePiModel = NonNullable<NativeSession['model']>;
export type NativePiThinkingLevel = NativeSession['thinkingLevel'];
export type NativePiSession = Pick<
  NativeSession,
  'subscribe' | 'abort' | 'prompt' | 'dispose'
> & {
  readonly sessionManager?: Pick<
    NativeSession['sessionManager'],
    'isPersisted' | 'getSessionId' | 'getLeafId'
  >;
  readonly model?: NativePiModel;
  readonly thinkingLevel?: NativePiThinkingLevel;
  setModel?: NativeSession['setModel'];
  setThinkingLevel?: NativeSession['setThinkingLevel'];
  getAvailableThinkingLevels?: NativeSession['getAvailableThinkingLevels'];
  supportsThinking?: NativeSession['supportsThinking'];
};

const ALL_THINKING_LEVELS: readonly NativePiThinkingLevel[] = [
  'off',
  'minimal',
  'low',
  'medium',
  'high',
  'xhigh',
  'max',
];

const THINKING_LEVEL_LABELS: Record<string, string> = {
  off: 'Off',
  minimal: 'Minimal',
  low: 'Low',
  medium: 'Medium',
  high: 'High',
  xhigh: 'Extra High',
  max: 'Max',
};

function modelKey(model: Pick<NativePiModel, 'provider' | 'id'>): string {
  return `${model.provider}/${model.id}`;
}

function formatThinkingLevelLabel(level: string): string {
  return (
    THINKING_LEVEL_LABELS[level] ??
    (level.length > 0 ? level[0]!.toUpperCase() + level.slice(1) : level)
  );
}

function formatContextWindowLabel(tokens: number): string {
  if (tokens >= 1_000_000) {
    return `${Number((tokens / 1_000_000).toFixed(1))}M`;
  }
  if (tokens >= 1_000) {
    return `${Number((tokens / 1_000).toFixed(1))}K`;
  }
  return String(tokens);
}

function supportedThinkingLevelsForModel(
  model: NativePiModel,
): NativePiThinkingLevel[] {
  if (!model.reasoning) return [];
  const map = model.thinkingLevelMap;
  return ALL_THINKING_LEVELS.filter((level) => {
    const mapped = map?.[level];
    if (mapped === null) return false;
    if (level === 'xhigh' || level === 'max') return mapped !== undefined;
    return true;
  });
}

function clampThinkingLevel(
  level: NativePiThinkingLevel | undefined,
  available: readonly NativePiThinkingLevel[],
): NativePiThinkingLevel {
  if (level && available.includes(level)) return level;
  const idx = level ? ALL_THINKING_LEVELS.indexOf(level) : -1;
  if (idx !== -1) {
    for (let i = idx; i < ALL_THINKING_LEVELS.length; i++) {
      const candidate = ALL_THINKING_LEVELS[i]!;
      if (available.includes(candidate)) return candidate;
    }
    for (let i = idx - 1; i >= 0; i--) {
      const candidate = ALL_THINKING_LEVELS[i]!;
      if (available.includes(candidate)) return candidate;
    }
  }
  return available[0] ?? 'off';
}
type Terminal = Extract<
  TurnEvent,
  { type: 'completed' | 'cancelled' | 'failed' }
>;
const failed = (code: FailureCode, message: string): Terminal => ({
  type: 'failed',
  error: { code, message },
});
const uncertain = () => failed('outcome_unknown', 'Pi turn outcome is unknown');

const MAX_BUFFERED_TEXT_BYTES = 1024 * 1024;

class Turn {
  readonly queue: string[] = [];
  buffered = 0;
  private readonly streamedHash = createHash('sha256');
  private streamedLength = 0;
  wake?: () => void;
  terminal?: Terminal;
  assistant?: Terminal;
  cancelTimer?: ReturnType<typeof setTimeout>;
  constructor(
    readonly id: string,
    private invalidate: () => void,
  ) {}
  finish(result: Terminal) {
    if (this.terminal) return;
    this.terminal = result;
    clearTimeout(this.cancelTimer);
    if (result.type !== 'completed') this.invalidate();
    this.wake?.();
  }
  private enqueue(delta: string) {
    const bytes = Buffer.byteLength(delta, 'utf8');
    if (this.buffered + bytes > MAX_BUFFERED_TEXT_BYTES) {
      this.finish(failed('outcome_unknown', 'Pi text buffer exceeded'));
      return;
    }
    if (this.queue.length > 0) {
      this.queue[this.queue.length - 1] += delta;
    } else {
      this.queue.push(delta);
    }
    this.buffered += bytes;
    this.wake?.();
  }
  shift(): string | undefined {
    const text = this.queue.shift();
    if (text !== undefined) {
      this.buffered -= Buffer.byteLength(text, 'utf8');
    }
    return text;
  }
  observe = (e: AgentSessionEvent) => {
    if (this.terminal) return;
    if (
      e.type === 'message_update' &&
      e.assistantMessageEvent.type === 'text_delta'
    ) {
      const { delta } = e.assistantMessageEvent;
      this.streamedHash.update(delta, 'utf16le');
      this.streamedLength += delta.length;
      this.enqueue(delta);
    } else if (
      e.type === 'tool_execution_start' ||
      (e.type === 'message_update' &&
        e.assistantMessageEvent.type === 'toolcall_start')
    ) {
      this.finish(failed('unsupported', 'Pi tool calls are disabled'));
    } else if (e.type === 'message_end' && e.message.role === 'assistant') {
      const m = e.message;
      if (
        m.stopReason === 'toolUse' ||
        m.content.some((c) => c.type !== 'text' && c.type !== 'thinking')
      ) {
        this.finish(failed('unsupported', 'Unsupported Pi assistant content'));
      } else if (m.stopReason === 'stop') {
        const final = m.content
          .filter((c) => c.type === 'text')
          .map((c) => c.text)
          .join('');
        // Verify even a split surrogate pair without retaining every streamed chunk.
        const prefix = createHash('sha256')
          .update(final.slice(0, this.streamedLength), 'utf16le')
          .digest();
        if (
          final.length < this.streamedLength ||
          !prefix.equals(this.streamedHash.copy().digest())
        ) {
          this.finish(
            failed(
              'protocol_error',
              'Pi final text disagrees with the streamed reply',
            ),
          );
          return;
        }
        if (final.length > this.streamedLength)
          this.enqueue(final.slice(this.streamedLength));
        this.assistant = { type: 'completed' };
      } else if (m.stopReason === 'aborted')
        this.assistant = { type: 'cancelled' };
      else
        this.assistant = failed(
          'upstream_failure',
          'Pi did not complete the response',
        );
    }
  };
}

export class PiSession implements AgentSession {
  readonly capabilities: SessionCapabilities;
  binding: SessionBinding;
  private active?: Turn;
  private closed = false;
  private readonly knownModels = new Map<string, NativePiModel>();
  private readonly configListeners = new Set<
    (options: SessionConfigOption[]) => void
  >();
  private pendingModel?: NativePiModel;
  private pendingEffort?: NativePiThinkingLevel;
  constructor(
    branch: string,
    private readonly native: NativePiSession,
    initial?: {
      tip?: string | null;
      resumeToken?: string;
      resumable?: boolean;
      availableModels?: readonly NativePiModel[];
    },
  ) {
    const resumable =
      initial?.resumable ?? Boolean(native.sessionManager?.isPersisted());
    this.capabilities = resumable ? resumableCapabilities : capabilities;
    const tip = initial?.tip ?? null;
    this.binding = initial?.resumeToken
      ? { branch, tip, resumeToken: initial.resumeToken }
      : { branch, tip };
    for (const model of initial?.availableModels ?? []) {
      const key = modelKey(model);
      if (!this.knownModels.has(key)) this.knownModels.set(key, model);
    }
    if (native.model) {
      const key = modelKey(native.model);
      if (!this.knownModels.has(key)) this.knownModels.set(key, native.model);
    }
  }
  private getModelCatalog(): Map<string, NativePiModel> {
    const models = new Map(this.knownModels);
    if (this.native.model) {
      const key = modelKey(this.native.model);
      if (!models.has(key)) models.set(key, this.native.model);
    }
    if (this.pendingModel) {
      const key = modelKey(this.pendingModel);
      if (!models.has(key)) models.set(key, this.pendingModel);
    }
    return models;
  }
  private supportsThinkingNow(): boolean {
    return this.native.supportsThinking
      ? this.native.supportsThinking()
      : Boolean(this.native.model?.reasoning);
  }
  private notifyConfigOptionsChanged() {
    for (const listener of [...this.configListeners]) {
      listener(this.getConfigOptions());
    }
  }
  getConfigOptions(): SessionConfigOption[] {
    const options: SessionConfigOption[] = [];
    const catalog = this.getModelCatalog();
    const activeModel = this.pendingModel ?? this.native.model;
    if (activeModel) {
      options.push({
        id: 'model',
        category: 'model',
        label: 'Model',
        currentValue: modelKey(activeModel),
        options: [...catalog.entries()].map(([value, model]) => ({
          value,
          label: model.name || model.id,
        })),
      });
    }
    const supportsThinking = this.pendingModel
      ? Boolean(this.pendingModel.reasoning)
      : this.supportsThinkingNow();
    if (supportsThinking) {
      const availableLevels = this.pendingModel
        ? supportedThinkingLevelsForModel(this.pendingModel)
        : this.native.getAvailableThinkingLevels
          ? this.native.getAvailableThinkingLevels()
          : this.native.model
            ? supportedThinkingLevelsForModel(this.native.model)
            : [];
      if (availableLevels.length > 0) {
        const currentValue = clampThinkingLevel(
          this.pendingEffort ?? this.native.thinkingLevel,
          availableLevels,
        );
        options.push({
          id: 'effort',
          category: 'effort',
          label: 'Effort',
          currentValue,
          options: availableLevels.map((value) => ({
            value,
            label: formatThinkingLevelLabel(value),
          })),
        });
      }
    }
    if (
      activeModel &&
      typeof activeModel.contextWindow === 'number' &&
      Number.isFinite(activeModel.contextWindow) &&
      activeModel.contextWindow > 0
    ) {
      const value = String(activeModel.contextWindow);
      options.push({
        id: 'context_window',
        category: 'context_window',
        label: 'Context window',
        currentValue: value,
        options: [
          {
            value,
            label: formatContextWindowLabel(activeModel.contextWindow),
          },
        ],
      });
    }
    return options;
  }
  onConfigOptionsChanged(
    listener: (options: SessionConfigOption[]) => void,
  ): () => void {
    if (this.closed) return () => {};
    this.configListeners.add(listener);
    return () => {
      this.configListeners.delete(listener);
    };
  }
  async setConfigOption(
    request: SetSessionConfigRequest,
  ): Promise<SessionConfigOption[]> {
    const { optionId, value } = parse(schemas.setSessionConfig, request);
    if (this.closed) {
      throw new ProviderError('invalid_request', 'Pi session is closed');
    }
    const current = this.getConfigOptions();
    const option = current.find((entry) => entry.id === optionId);
    if (!option || !option.options.some((choice) => choice.value === value)) {
      throw new ProviderError(
        'invalid_request',
        `Invalid config option value for ${optionId}`,
      );
    }
    if (optionId === 'model') {
      const targetModel = this.getModelCatalog().get(value);
      if (!targetModel) {
        throw new ProviderError(
          'invalid_request',
          `Unknown model option: ${value}`,
        );
      }
      if (!this.native.setModel) {
        throw new ProviderError(
          'unsupported',
          'Pi session does not support changing the model',
        );
      }
      if (this.active) {
        this.pendingModel = targetModel;
        if (!targetModel.reasoning) {
          this.pendingEffort = undefined;
        } else if (this.pendingEffort !== undefined) {
          const levels = supportedThinkingLevelsForModel(targetModel);
          this.pendingEffort =
            levels.length > 0
              ? clampThinkingLevel(this.pendingEffort, levels)
              : undefined;
        }
      } else {
        try {
          await this.native.setModel(targetModel);
        } catch (error) {
          if (error instanceof ProviderError) throw error;
          throw new ProviderError(
            'upstream_failure',
            'Unable to change the Pi session model',
          );
        }
      }
    } else if (optionId === 'effort') {
      if (!this.native.setThinkingLevel) {
        throw new ProviderError(
          'unsupported',
          'Pi session does not support changing effort',
        );
      }
      const level = value as NativePiThinkingLevel;
      if (this.active) {
        this.pendingEffort = level;
      } else {
        this.native.setThinkingLevel(level);
      }
    } else {
      throw new ProviderError(
        'invalid_request',
        `Unsupported config option: ${optionId}`,
      );
    }
    this.notifyConfigOptionsChanged();
    return this.getConfigOptions();
  }
  private async flushPendingConfig(): Promise<void> {
    if (this.closed) {
      this.pendingModel = undefined;
      this.pendingEffort = undefined;
      return;
    }
    if (!this.pendingModel && this.pendingEffort === undefined) return;
    const before = JSON.stringify(this.getConfigOptions());
    while (
      !this.closed &&
      (this.pendingModel || this.pendingEffort !== undefined)
    ) {
      const model = this.pendingModel;
      const effort = this.pendingEffort;
      this.pendingModel = undefined;
      this.pendingEffort = undefined;
      try {
        if (model && this.native.setModel) {
          await this.native.setModel(model);
        }
        if (
          effort !== undefined &&
          this.native.setThinkingLevel &&
          this.supportsThinkingNow()
        ) {
          this.native.setThinkingLevel(effort);
        }
      } catch {
        // Keep the session consistent with native state if a queued change fails.
      }
    }
    if (!this.closed && JSON.stringify(this.getConfigOptions()) !== before) {
      this.notifyConfigOptionsChanged();
    }
  }
  private dispose() {
    if (!this.closed) {
      this.closed = true;
      this.pendingModel = undefined;
      this.pendingEffort = undefined;
      this.configListeners.clear();
      this.native.dispose();
    }
  }
  async close() {
    this.active?.finish(uncertain());
    this.dispose();
  }
  async cancel(turnId: string) {
    const t = this.active;
    if (!t || t.terminal || t.id !== turnId)
      throw new ProviderError('conflict', 'No matching active turn');
    if (t.cancelTimer) return;
    t.cancelTimer = setTimeout(() => t.finish(uncertain()), 2000);
    void this.native.abort().catch(() => t.finish(uncertain()));
  }
  prompt(
    req: PromptRequest,
    loss?: AbortSignal,
  ): AsyncIterableIterator<TurnEvent> {
    const abandon = new AbortController();
    const stream = this.run(
      req,
      loss ? AbortSignal.any([loss, abandon.signal]) : abandon.signal,
    );
    return {
      [Symbol.asyncIterator]() {
        return this;
      },
      next: () => stream.next(),
      return: () => {
        // AsyncGenerator.return() alone waits behind an outstanding next().
        abandon.abort();
        return stream.return();
      },
    };
  }
  private async *run(
    req: PromptRequest,
    loss?: AbortSignal,
  ): AsyncGenerator<TurnEvent, void> {
    if (this.closed || loss?.aborted)
      throw new ProviderError('context_unavailable', 'Pi session unavailable');
    if (this.active || req.parentTurnId !== this.binding.tip)
      throw new ProviderError('conflict', 'Active turn or stale branch tip');
    if (this.pendingModel || this.pendingEffort !== undefined) {
      await this.flushPendingConfig();
      if (this.closed || loss?.aborted)
        throw new ProviderError(
          'context_unavailable',
          'Pi session unavailable',
        );
      if (this.active || req.parentTurnId !== this.binding.tip)
        throw new ProviderError('conflict', 'Active turn or stale branch tip');
    }
    const t = new Turn(req.turnId, () => this.dispose());
    this.active = t;
    const lost = () => t.finish(uncertain());
    const unsubscribe = this.native.subscribe(t.observe);
    loss?.addEventListener('abort', lost, { once: true });
    let delivered = false;
    let dispatched = false;
    let terminal: Terminal | undefined;
    try {
      void this.native
        .prompt(req.input, {
          expandPromptTemplates: false,
          preflightResult: (disposition) => {
            dispatched = disposition === 'started';
            // Abort can race Pi's async auth preflight, before a run exists.
            if (disposition === 'started' && (t.cancelTimer || this.closed))
              queueMicrotask(() => {
                void this.native.abort().catch(lost);
              });
          },
        })
        .then(
          () => t.finish(t.assistant ?? uncertain()),
          () =>
            t.finish(
              dispatched
                ? uncertain()
                : failed(
                    'upstream_failure',
                    'Pi rejected the prompt before dispatch',
                  ),
            ),
        );
      for (;;) {
        const text = t.shift();
        if (text !== undefined) {
          yield { type: 'text.delta', text };
        } else if (t.terminal) break;
        else
          await new Promise<void>((resolve) => {
            t.wake = () => {
              t.wake = undefined;
              resolve();
            };
          });
      }
      terminal = t.terminal;
      if (terminal.type === 'completed') {
        await this.flushPendingConfig();
        const sm = this.native.sessionManager;
        const sessionId =
          this.capabilities.resume && sm?.isPersisted()
            ? sm.getSessionId()
            : undefined;
        const leafId = sessionId ? sm?.getLeafId() : null;
        const resumeToken =
          sessionId && leafId
            ? formatPiResumeToken(sessionId, leafId)
            : undefined;
        terminal = resumeToken
          ? { type: 'completed', resumeToken }
          : { type: 'completed' };
        this.binding = {
          branch: this.binding.branch,
          tip: req.turnId,
          ...(resumeToken ? { resumeToken } : {}),
        };
      }
      delivered = true;
    } finally {
      unsubscribe();
      loss?.removeEventListener('abort', lost);
      this.active = undefined;
      if (!delivered) {
        t.finish(uncertain());
        this.dispose();
      }
    }
    yield terminal;
  }
}
