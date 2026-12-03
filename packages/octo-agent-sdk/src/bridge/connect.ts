import { z } from 'zod';
import {
  AgentProvider,
  AgentSession,
  isTerminal,
  parse,
  protocol,
  ProviderError,
  schemas,
  type HostServices,
  type SessionCapabilities,
  type SessionConfigOption,
  type SetSessionConfigRequest,
  type TurnEvent,
  type PromptRequest,
  type OpenSessionRequest,
  type ForkRequest,
  type ApprovalDecision,
} from '../index.js';
import {
  Peer,
  configUpdate,
  descriptor,
  hello,
  historyRequest,
  update,
  type MessageChannel,
} from './wire.js';

const MAX_BUFFERED_EVENTS = 256;
const MAX_BUFFERED_TEXT_BYTES = 1024 * 1024;

class Stream {
  readonly buffer: TurnEvent[] = [];
  private bufferedTextBytes = 0;
  wake?: () => void;
  failure?: Error;
  detached = false;
  constructor(private readonly onFailure?: () => void) {}
  push(event: TurnEvent) {
    if (this.detached || this.failure) return;
    if (event.type === 'text.delta') {
      const bytes = Buffer.byteLength(event.text, 'utf8');
      if (this.bufferedTextBytes + bytes > MAX_BUFFERED_TEXT_BYTES) {
        this.fail(new ProviderError('protocol_error', 'Event buffer exceeded'));
        return;
      }
      const last = this.buffer.at(-1);
      if (last?.type === 'text.delta') {
        last.text += event.text;
        this.bufferedTextBytes += bytes;
        this.wake?.();
        return;
      }
      if (this.buffer.length >= MAX_BUFFERED_EVENTS) {
        this.fail(new ProviderError('protocol_error', 'Event buffer exceeded'));
        return;
      }
      this.buffer.push({ type: 'text.delta', text: event.text });
      this.bufferedTextBytes += bytes;
      this.wake?.();
      return;
    }
    if (this.buffer.length >= MAX_BUFFERED_EVENTS) {
      this.fail(new ProviderError('protocol_error', 'Event buffer exceeded'));
      return;
    }
    this.buffer.push(event);
    this.wake?.();
  }
  fail(err: Error) {
    if (this.failure) return;
    this.failure = err;
    this.buffer.length = 0;
    this.bufferedTextBytes = 0;
    this.onFailure?.();
    this.wake?.();
  }
  detach() {
    this.detached = true;
    this.buffer.length = 0;
    this.bufferedTextBytes = 0;
  }
  async *read() {
    while (!this.failure) {
      const e = this.buffer.shift();
      if (e) {
        if (e.type === 'text.delta') {
          this.bufferedTextBytes -= Buffer.byteLength(e.text, 'utf8');
        }
        yield e;
        if (isTerminal(e)) return;
      } else
        await new Promise<void>((resolve) => {
          this.wake = () => {
            this.wake = undefined;
            resolve();
          };
        });
    }
    throw this.failure;
  }
}
type Active = {
  request: PromptRequest;
  stream: Stream;
  branch: string;
  capabilities: SessionCapabilities;
};
type ConfigState = {
  options: SessionConfigOption[];
  listeners: Set<(options: SessionConfigOption[]) => void>;
};
function cloneConfigOptions(
  options: readonly SessionConfigOption[],
): SessionConfigOption[] {
  return options.map((option) => ({
    ...option,
    options: option.options.map((choice) => ({ ...choice })),
  }));
}
function invalid(): never {
  throw new ProviderError('protocol_error', 'Invalid provider response');
}
export interface ConnectedProvider extends AgentProvider {
  disconnect(): void;
}

export async function connectProvider(
  channel: MessageChannel,
  host: HostServices,
): Promise<ConnectedProvider> {
  const active = new Map<string, Active>();
  const branches = new Map<string, string>();
  const configs = new Map<string, ConfigState>();
  const peer = new Peer(
    channel,
    async (method, params, notification) => {
      if (method === 'history.read' && !notification) {
        const { handle, turnId, parentTurnId } = parse(historyRequest, params);
        const turn = active.get(handle);
        if (
          !turn ||
          turn.request.turnId !== turnId ||
          turn.request.parentTurnId !== parentTurnId
        )
          throw new ProviderError(
            'context_unavailable',
            'Outside active branch context',
          );
        return parse(
          z.array(schemas.history),
          await host.forBranch(turn.branch).readThrough(parentTurnId),
        );
      }
      if (method === 'session.configOptions' && notification) {
        const { handle, configOptions } = parse(configUpdate, params);
        const state = configs.get(handle);
        if (!state) invalid();
        state.options = cloneConfigOptions(configOptions);
        for (const listener of [...state.listeners]) {
          listener(cloneConfigOptions(state.options));
        }
        return;
      }
      if (method !== 'turn.event' || !notification) invalid();
      const { handle, turnId, event } = parse(update, params);
      const turn = active.get(handle);
      if (
        !turn ||
        turn.request.turnId !== turnId ||
        isTerminal(event) ||
        (event.type === 'approval.requested' && !turn.capabilities.approvals) ||
        (event.type === 'tool.updated' && !turn.capabilities.tools)
      )
        invalid();
      turn.stream.push(event);
    },
    () => {
      branches.clear();
      configs.clear();
    },
  );
  async function proxy(raw: unknown, branch: string, tip: string | null) {
    const {
      handle,
      binding,
      capabilities,
      configOptions,
      supportsConfigOptions,
    } = parse(descriptor, raw);
    if (
      binding.branch !== branch ||
      binding.tip !== tip ||
      branches.has(branch) ||
      [...branches.values()].includes(handle)
    )
      invalid();
    branches.set(branch, handle);
    const hasConfigOptions =
      supportsConfigOptions ?? configOptions !== undefined;
    const configState: ConfigState | undefined = hasConfigOptions
      ? {
          options: cloneConfigOptions(configOptions ?? []),
          listeners: new Set(),
        }
      : undefined;
    if (configState) configs.set(handle, configState);
    let aligned = true;
    function live() {
      if (branches.get(branch) !== handle)
        throw new ProviderError('context_unavailable', 'Session closed');
    }
    return new (class extends AgentSession {
      binding = binding;
      capabilities = capabilities;
      async *prompt(value: PromptRequest): AsyncIterable<TurnEvent> {
        live();
        const request = parse(schemas.prompt, value);
        if (
          !aligned ||
          active.has(handle) ||
          request.parentTurnId !== this.binding.tip
        )
          throw new ProviderError('conflict', 'Session tip not available');
        const stream = new Stream(() => {
          aligned = false;
        });
        active.set(handle, { request, stream, branch, capabilities });
        void peer
          .request('prompt', { handle, request })
          .then((raw) => {
            const event = parse(schemas.event, raw);
            if (!isTerminal(event)) invalid();
            if (stream.failure) {
              aligned = false;
              return;
            }
            if (event.type === 'completed') {
              this.binding = {
                ...this.binding,
                tip: request.turnId,
                ...(event.resumeToken
                  ? { resumeToken: event.resumeToken }
                  : {}),
              };
            } else aligned = false;
            stream.push(event);
          })
          .catch((e: Error) => {
            aligned = false;
            stream.fail(e);
          })
          .finally(() => {
            if (active.get(handle)?.stream === stream) active.delete(handle);
          });
        try {
          yield* stream.read();
        } finally {
          // Stopping iteration is not a cancellation and must not close sibling sessions.
          stream.detach();
        }
      }
      async cancel(turnId: string) {
        live();
        parse(z.null(), await peer.request('cancel', { handle, turnId }));
      }
      decide = capabilities.approvals
        ? async (d: ApprovalDecision) => {
            live();
            parse(
              z.null(),
              await peer.request('decide', {
                handle,
                decision: parse(schemas.decision, d),
              }),
            );
          }
        : undefined;
      getConfigOptions = configState
        ? () => {
            live();
            return cloneConfigOptions(configState.options);
          }
        : undefined;
      setConfigOption = configState
        ? async (value: SetSessionConfigRequest) => {
            live();
            const request = parse(schemas.setSessionConfig, value);
            const updated = parse(
              schemas.sessionConfigOptions,
              await peer.request('session.setConfigOption', {
                handle,
                ...request,
              }),
            );
            configState.options = cloneConfigOptions(updated);
            return cloneConfigOptions(configState.options);
          }
        : undefined;
      onConfigOptionsChanged = configState
        ? (listener: (options: SessionConfigOption[]) => void) => {
            live();
            configState.listeners.add(listener);
            return () => {
              configState.listeners.delete(listener);
            };
          }
        : undefined;
      async close() {
        live();
        parse(z.null(), await peer.request('close', { handle }));
        branches.delete(branch);
        configs.delete(handle);
      }
    })();
  }
  try {
    parse(hello, await peer.request('initialize', { protocol }));
    return new (class extends AgentProvider implements ConnectedProvider {
      disconnect = peer.close;
      async describe() {
        return parse(schemas.capabilities, await peer.request('describe', {}));
      }
      async open(value: OpenSessionRequest) {
        const request = parse(schemas.open, value);
        return proxy(
          await peer.request('open', request),
          request.branch,
          request.start === 'fresh' ? null : request.tip,
        );
      }
      async fork(value: ForkRequest) {
        const request = parse(schemas.fork, value);
        return proxy(
          await peer.request('fork', request),
          request.destinationBranch,
          request.atTurnId,
        );
      }
    })();
  } catch (error) {
    peer.close();
    throw error;
  }
}
