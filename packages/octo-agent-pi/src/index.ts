import { isAbsolute } from 'node:path';
import {
  parse,
  ProviderError,
  schemas,
  type AgentProvider,
  type OpenSessionRequest,
  type AgentSession,
} from '@warmsea/octo-agent-sdk';
import {
  capabilities,
  PiSession,
  resumableCapabilities,
} from './pi-agent-session.js';
import {
  createPiSession,
  resumePiSession,
  type PiOptions,
} from './pi-runtime.js';
export type { PiOptions } from './pi-runtime.js';

export class PiAgentProvider implements AgentProvider {
  private readonly options: PiOptions;
  constructor(options: PiOptions) {
    if (
      typeof options?.cwd !== 'string' ||
      !isAbsolute(options.cwd) ||
      !options.model ||
      !options.modelRuntime
    )
      throw new ProviderError(
        'invalid_request',
        'An absolute working directory, model and model runtime are required',
      );
    if (
      options.sessionDir !== undefined &&
      (typeof options.sessionDir !== 'string' ||
        !isAbsolute(options.sessionDir))
    )
      throw new ProviderError(
        'invalid_request',
        'sessionDir must be an absolute directory path',
      );
    this.options = { ...options };
  }
  async describe() {
    return this.options.sessionDir ? resumableCapabilities : capabilities;
  }
  async open(request: OpenSessionRequest): Promise<AgentSession> {
    const parsed = parse(schemas.open, request);
    if (parsed.start === 'resume') {
      try {
        const native = await resumePiSession(this.options, parsed.resumeToken);
        return new PiSession(parsed.branch, native, {
          tip: parsed.tip,
          resumeToken: parsed.resumeToken,
          resumable: true,
        });
      } catch (error) {
        if (error instanceof ProviderError) throw error;
        throw new ProviderError(
          'upstream_failure',
          'Unable to resume the Pi session',
        );
      }
    }
    try {
      return new PiSession(parsed.branch, await createPiSession(this.options), {
        resumable: Boolean(this.options.sessionDir),
      });
    } catch {
      throw new ProviderError(
        'upstream_failure',
        'Unable to open the Pi session',
      );
    }
  }
}
