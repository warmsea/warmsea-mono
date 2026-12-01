import { createHash } from 'node:crypto';
import type {
  AgentSession as NativeSession,
  AgentSessionEvent,
} from '@earendil-works/pi-coding-agent';
import {
  ProviderError,
  type AgentSession,
  type FailureCode,
  type PromptRequest,
  type SessionBinding,
  type SessionCapabilities,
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
export type NativePiSession = Pick<
  NativeSession,
  'subscribe' | 'abort' | 'prompt' | 'dispose'
> & {
  readonly sessionManager?: Pick<
    NativeSession['sessionManager'],
    'isPersisted' | 'getSessionId' | 'getLeafId'
  >;
};
type Terminal = Extract<
  TurnEvent,
  { type: 'completed' | 'cancelled' | 'failed' }
>;
const failed = (code: FailureCode, message: string): Terminal => ({
  type: 'failed',
  error: { code, message },
});
const uncertain = () => failed('outcome_unknown', 'Pi turn outcome is unknown');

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
    if (
      this.queue.length >= 256 ||
      this.buffered + delta.length > 1024 * 1024
    ) {
      this.finish(failed('outcome_unknown', 'Pi text buffer exceeded'));
      return;
    }
    this.queue.push(delta);
    this.buffered += delta.length;
    this.wake?.();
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
  constructor(
    branch: string,
    private readonly native: NativePiSession,
    initial?: {
      tip?: string | null;
      resumeToken?: string;
      resumable?: boolean;
    },
  ) {
    const resumable =
      initial?.resumable ?? Boolean(native.sessionManager?.isPersisted());
    this.capabilities = resumable ? resumableCapabilities : capabilities;
    const tip = initial?.tip ?? null;
    this.binding = initial?.resumeToken
      ? { branch, tip, resumeToken: initial.resumeToken }
      : { branch, tip };
  }
  private dispose() {
    if (!this.closed) {
      this.closed = true;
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
        const text = t.queue.shift();
        if (text !== undefined) {
          t.buffered -= text.length;
          yield { type: 'text.delta', text };
        } else if (t.terminal) break;
        else
          await new Promise<void>((resolve) => {
            t.wake = resolve;
          });
      }
      terminal = t.terminal;
      if (terminal.type === 'completed') {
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
