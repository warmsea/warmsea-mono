import * as acp from '@agentclientprotocol/sdk';
import {
  ProviderError,
  parse,
  schemas,
  type AgentSession,
  type OpenSessionRequest,
  type SessionBinding,
  type SessionCapabilities,
  type SessionConfigCategory,
  type SessionConfigOption,
  type SessionOptionChoice,
  type SetSessionConfigRequest,
  type ApprovalDecision,
  type PromptRequest,
  type TurnEvent,
} from '@warmsea/octo-agent-sdk';
import {
  bounded,
  connect,
  safeError,
  type CopilotOptions,
  type Launch,
} from './cli-connection.js';
import { Permissions } from './permissions.js';
export const capabilities = Object.freeze({
  tools: true,
  approvals: true,
  resume: true,
  fork: 'none',
} as const);
const nonResumableCapabilities = Object.freeze({
  ...capabilities,
  resume: false,
} as const);
type Connection = Awaited<ReturnType<typeof connect>>;
type Terminal = Extract<
  TurnEvent,
  { type: 'failed' | 'cancelled' | 'completed' }
>;

function mapConfigCategory(
  id: string,
  name: string,
  category?: string | null,
): SessionConfigCategory | undefined {
  const normalizedCategory =
    typeof category === 'string' && category.length > 0 ? category : undefined;
  if (
    normalizedCategory === 'model' ||
    (!normalizedCategory && id === 'model')
  ) {
    return 'model';
  }
  if (
    normalizedCategory === 'thought_level' ||
    (!normalizedCategory &&
      /^(effort|reasoning_effort|thought_level)$/i.test(id))
  ) {
    return 'effort';
  }
  if (
    (normalizedCategory === 'model_config' &&
      (/context/i.test(id) || /context/i.test(name))) ||
    (!normalizedCategory && /context[_-]?(window|size|tier)/i.test(id))
  ) {
    return 'context_window';
  }
  return undefined;
}

function mapSelectOption(raw: unknown): SessionOptionChoice | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const candidate = raw as Partial<acp.SessionConfigSelectOption>;
  if (
    typeof candidate.value !== 'string' ||
    candidate.value.length === 0 ||
    typeof candidate.name !== 'string' ||
    candidate.name.length === 0
  ) {
    return undefined;
  }
  return {
    value: candidate.value,
    label: candidate.name,
    ...(typeof candidate.description === 'string' &&
    candidate.description.length > 0
      ? { description: candidate.description }
      : {}),
  };
}

function mapSelectOptions(raw: unknown): SessionOptionChoice[] {
  if (!Array.isArray(raw)) return [];
  const choices: SessionOptionChoice[] = [];
  for (const entry of raw) {
    if (
      entry &&
      typeof entry === 'object' &&
      'options' in entry &&
      Array.isArray((entry as Partial<acp.SessionConfigSelectGroup>).options)
    ) {
      for (const grouped of (entry as acp.SessionConfigSelectGroup).options) {
        const mapped = mapSelectOption(grouped);
        if (mapped) choices.push(mapped);
      }
    } else {
      const mapped = mapSelectOption(entry);
      if (mapped) choices.push(mapped);
    }
  }
  return choices;
}

function mapConfigOptions(
  raw: readonly acp.SessionConfigOption[] | null | undefined,
): SessionConfigOption[] {
  if (!Array.isArray(raw)) return [];
  const mapped: SessionConfigOption[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object' || item.type !== 'select') continue;
    if (
      typeof item.id !== 'string' ||
      item.id.length === 0 ||
      typeof item.name !== 'string' ||
      item.name.length === 0 ||
      typeof item.currentValue !== 'string' ||
      item.currentValue.length === 0
    ) {
      continue;
    }
    const category = mapConfigCategory(item.id, item.name, item.category);
    if (!category) continue;
    const options = mapSelectOptions(item.options);
    if (options.length === 0) continue;
    mapped.push({
      id: item.id,
      category,
      label: item.name,
      currentValue: item.currentValue,
      options,
    });
  }
  return mapped;
}

function cloneConfigOptions(
  options: readonly SessionConfigOption[],
): SessionConfigOption[] {
  return options.map((option) => ({
    ...option,
    options: option.options.map((choice) => ({ ...choice })),
  }));
}

const MAX_BUFFERED_EVENTS = 256;
const MAX_BUFFERED_TEXT_BYTES = 1024 * 1024;

class Turn {
  readonly permissions = new Permissions();
  readonly events: TurnEvent[] = [];
  private bufferedTextBytes = 0;
  terminal?: Terminal;
  cancelling = false;
  cancelDeadline?: ReturnType<typeof setTimeout>;
  wake?: () => void;
  constructor(readonly id: string) {}
  emit = (e: TurnEvent) => {
    if (this.terminal) return;
    if (e.type === 'text.delta') {
      const bytes = Buffer.byteLength(e.text, 'utf8');
      if (this.bufferedTextBytes + bytes > MAX_BUFFERED_TEXT_BYTES) {
        this.finish({
          type: 'failed',
          error: {
            code: 'outcome_unknown',
            message: 'Copilot event buffer exceeded',
          },
        });
        return;
      }
      const last = this.events.at(-1);
      if (last?.type === 'text.delta') {
        last.text += e.text;
        this.bufferedTextBytes += bytes;
        this.wake?.();
        return;
      }
      if (this.events.length >= MAX_BUFFERED_EVENTS) {
        this.finish({
          type: 'failed',
          error: {
            code: 'outcome_unknown',
            message: 'Copilot event buffer exceeded',
          },
        });
        return;
      }
      this.events.push({ type: 'text.delta', text: e.text });
      this.bufferedTextBytes += bytes;
      this.wake?.();
      return;
    }
    if (this.events.length >= MAX_BUFFERED_EVENTS) {
      this.finish({
        type: 'failed',
        error: {
          code: 'outcome_unknown',
          message: 'Copilot event buffer exceeded',
        },
      });
      return;
    }
    this.events.push(e);
    this.wake?.();
  };
  shift(): TurnEvent | undefined {
    const e = this.events.shift();
    if (e?.type === 'text.delta') {
      this.bufferedTextBytes -= Buffer.byteLength(e.text, 'utf8');
    }
    return e;
  }
  finish(e: Terminal) {
    if (this.terminal) return;
    clearTimeout(this.cancelDeadline);
    this.terminal = e;
    this.permissions.clear();
    this.wake?.();
  }
}

export async function openCopilotSession(
  request: OpenSessionRequest,
  options: CopilotOptions,
  launch?: Launch,
  onClose?: () => void,
): Promise<AgentSession> {
  const active: { session?: CopilotSession } = {};
  const app = acp
    .client()
    .onNotification('session/update', ({ params }) =>
      active.session?.update(params),
    )
    .onRequest(
      'session/request_permission',
      ({ params }) =>
        active.session?.permission(params) ?? {
          outcome: { outcome: 'cancelled' },
        },
    );
  const sessionOptions: CopilotOptions =
    request.cwd !== undefined ? { ...options, cwd: request.cwd } : options;
  const connection = await connect(
    sessionOptions,
    app,
    launch,
    request.start === 'resume' ? request.resumeToken : undefined,
  );
  active.session = new CopilotSession(
    request.branch,
    request.start === 'resume' ? request.tip : null,
    request.start === 'resume',
    connection,
    onClose,
  );
  if (request.start !== 'resume') {
    const initialOptions = active.session.getConfigOptions();
    const hasContextWindow = initialOptions.some(
      (o) => o.category === 'context_window',
    );
    const modelOption = initialOptions.find((o) => o.category === 'model');
    if (
      !hasContextWindow &&
      modelOption &&
      modelOption.options.some(
        (choice) => choice.value === modelOption.currentValue,
      )
    ) {
      await active.session
        .setConfigOption({
          optionId: modelOption.id,
          value: modelOption.currentValue,
        })
        .catch(() => undefined);
    }
  }
  return active.session;
}
class CopilotSession implements AgentSession {
  binding: SessionBinding;
  readonly capabilities: SessionCapabilities;
  private configOptions: SessionConfigOption[];
  private readonly configListeners = new Set<
    (options: SessionConfigOption[]) => void
  >();
  private turn?: Turn;
  private closed = false;
  constructor(
    branch: string,
    tip: string | null,
    resumed: boolean,
    private connection: Connection,
    private readonly onClose?: () => void,
  ) {
    this.capabilities = connection.resumable
      ? capabilities
      : nonResumableCapabilities;
    this.binding =
      connection.resumable && resumed
        ? { branch, tip, resumeToken: connection.id }
        : { branch, tip };
    this.configOptions = mapConfigOptions(connection.configOptions);
  }
  private applyConfigOptions(
    raw: readonly acp.SessionConfigOption[] | null | undefined,
  ) {
    this.configOptions = mapConfigOptions(raw);
    for (const listener of [...this.configListeners]) {
      listener(cloneConfigOptions(this.configOptions));
    }
  }
  getConfigOptions(): SessionConfigOption[] {
    return cloneConfigOptions(this.configOptions);
  }
  onConfigOptionsChanged(
    listener: (options: SessionConfigOption[]) => void,
  ): () => void {
    if (!this.closed) this.configListeners.add(listener);
    return () => {
      this.configListeners.delete(listener);
    };
  }
  async setConfigOption(
    request: SetSessionConfigRequest,
  ): Promise<SessionConfigOption[]> {
    if (this.closed || this.connection.rpc.signal.aborted)
      throw new ProviderError('invalid_request', 'Copilot session closed');
    const parsed = parse(schemas.setSessionConfig, request);
    const option = this.configOptions.find((o) => o.id === parsed.optionId);
    if (!option)
      throw new ProviderError(
        'invalid_request',
        `Unknown config option: ${parsed.optionId}`,
      );
    if (!option.options.some((choice) => choice.value === parsed.value))
      throw new ProviderError(
        'invalid_request',
        `Invalid value for config option ${parsed.optionId}`,
      );
    try {
      const response = await bounded(
        this.connection.rpc.agent.request('session/set_config_option', {
          sessionId: this.connection.id,
          configId: parsed.optionId,
          value: parsed.value,
        }),
        15000,
        'Timed out updating Copilot session config option',
      );
      if (!Array.isArray(response?.configOptions))
        throw new ProviderError(
          'protocol_error',
          'Invalid ACP config options response',
        );
      if (!this.closed) this.applyConfigOptions(response.configOptions);
      return cloneConfigOptions(this.configOptions);
    } catch (e) {
      throw safeError(e, false, this.connection.stderr());
    }
  }
  update(p: acp.SessionNotification) {
    if (p.sessionId !== this.connection.id) return;
    const u = p.update;
    if (u.sessionUpdate === 'config_option_update') {
      if (!this.closed) this.applyConfigOptions(u.configOptions);
      return;
    }
    const turn = this.turn;
    if (!turn || turn.terminal) return;
    if (u.sessionUpdate === 'agent_message_chunk') {
      if (u.content.type !== 'text') {
        turn.finish({
          type: 'failed',
          error: {
            code: 'unsupported',
            message: 'Unsupported assistant content',
          },
        });
        return;
      }
      turn.emit({ type: 'text.delta', text: u.content.text });
    } else if (
      u.sessionUpdate === 'tool_call' ||
      u.sessionUpdate === 'tool_call_update'
    ) {
      turn.permissions.observe(u);
      turn.emit({
        type: 'tool.updated',
        toolId: u.toolCallId,
        description: [u.title || u.toolCallId, u.status]
          .filter(Boolean)
          .join(': '),
      });
    }
  }
  permission(
    p: acp.RequestPermissionRequest,
  ): Promise<acp.RequestPermissionResponse> | acp.RequestPermissionResponse {
    const t = this.turn;
    if (!t || t.terminal || t.cancelling || p.sessionId !== this.connection.id)
      return { outcome: { outcome: 'cancelled' } };
    return t.permissions.request(p, t.emit);
  }
  async decide(d: ApprovalDecision) {
    if (
      !this.turn ||
      this.turn.terminal ||
      this.turn.cancelling ||
      this.turn.id !== d.turnId
    )
      throw new ProviderError('conflict', 'No matching approval');
    this.turn.permissions.decide(d);
  }
  async cancel(turnId: string) {
    const t = this.turn;
    if (!t || t.id !== turnId || t.terminal)
      throw new ProviderError('conflict', 'No matching active turn');
    if (t.cancelling) return;
    t.cancelling = true;
    t.permissions.clear();
    t.cancelDeadline = setTimeout(
      () =>
        t.finish({
          type: 'failed',
          error: {
            code: 'outcome_unknown',
            message: 'Copilot did not confirm the cancellation outcome',
          },
        }),
      2000,
    );
    try {
      await this.connection.rpc.agent.notify('session/cancel', {
        sessionId: this.connection.id,
      });
    } catch (e) {
      const error = safeError(e, true, this.connection.stderr());
      t.finish({
        type: 'failed',
        error: { code: error.code, message: error.message },
      });
      throw error;
    }
  }
  async *prompt(
    req: PromptRequest,
    loss?: AbortSignal,
  ): AsyncIterable<TurnEvent> {
    if (this.closed || this.connection.rpc.signal.aborted)
      throw new ProviderError('context_unavailable', 'Copilot session closed');
    if (this.turn || req.parentTurnId !== this.binding.tip)
      throw new ProviderError('conflict', 'Active turn or stale branch tip');
    if (loss?.aborted)
      throw new ProviderError('context_unavailable', 'Octo connection closed');
    const t = new Turn(req.turnId);
    this.turn = t;
    const lost = () =>
      t.finish({
        type: 'failed',
        error: {
          code: 'outcome_unknown',
          message: 'Octo connection lost; upstream outcome unknown',
        },
      });
    loss?.addEventListener('abort', lost, { once: true });
    void this.connection.rpc.agent
      .request('session/prompt', {
        sessionId: this.connection.id,
        prompt: [{ type: 'text', text: req.input }],
      })
      .then(
        (response) => {
          const stopReason = response?.stopReason;
          if (stopReason === 'end_turn')
            t.finish(
              this.connection.resumable
                ? { type: 'completed', resumeToken: this.connection.id }
                : { type: 'completed' },
            );
          else if (stopReason === 'cancelled') t.finish({ type: 'cancelled' });
          else if (
            stopReason === 'max_tokens' ||
            stopReason === 'max_turn_requests' ||
            stopReason === 'refusal'
          )
            t.finish({
              type: 'failed',
              error: {
                code: 'upstream_failure',
                message: `Copilot stopped: ${stopReason}`,
              },
            });
          else
            t.finish({
              type: 'failed',
              error: {
                code: 'outcome_unknown',
                message: 'Invalid Copilot prompt response',
              },
            });
        },
        (e) => {
          const error = safeError(e, true, this.connection.stderr());
          t.finish({
            type: 'failed',
            error: { code: error.code, message: error.message },
          });
        },
      );
    let settled = false;
    try {
      for (;;) {
        const e = t.shift();
        if (e) {
          yield e;
          continue;
        }
        if (t.terminal) break;
        await new Promise<void>((resolve) => {
          t.wake = () => {
            t.wake = undefined;
            resolve();
          };
        });
      }
      if (t.terminal.type === 'completed')
        this.binding = {
          branch: this.binding.branch,
          tip: req.turnId,
          ...(t.terminal.resumeToken
            ? { resumeToken: t.terminal.resumeToken }
            : {}),
        };
      else await this.close();
      this.turn = undefined;
      settled = true;
      yield t.terminal;
    } finally {
      loss?.removeEventListener('abort', lost);
      t.permissions.clear();
      if (!settled) {
        this.turn = undefined;
        await this.close();
      }
    }
  }
  async close() {
    this.closed = true;
    this.configListeners.clear();
    this.turn?.finish({
      type: 'failed',
      error: { code: 'outcome_unknown', message: 'Session closed during turn' },
    });
    try {
      await this.connection.close();
    } finally {
      this.onClose?.();
    }
  }
}
