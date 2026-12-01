import { isAbsolute } from 'node:path';
import {
  ProviderError,
  type AgentProvider,
  type OpenSessionRequest,
  type AgentSession,
} from '@warmsea/octo-agent-sdk';
import { capabilities, PiSession } from './pi-agent-session.js';
import { createPiSession, type PiOptions } from './pi-runtime.js';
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
    this.options = { ...options };
  }
  async describe() {
    return capabilities;
  }
  async open(request: OpenSessionRequest): Promise<AgentSession> {
    if (request.start !== 'fresh')
      throw new ProviderError('unsupported', 'Pi cannot restore sessions');
    try {
      return new PiSession(request.branch, await createPiSession(this.options));
    } catch {
      throw new ProviderError(
        'upstream_failure',
        'Unable to open the Pi session',
      );
    }
  }
}
