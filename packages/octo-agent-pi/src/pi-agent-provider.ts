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

async function loadAvailableModels(modelRuntime: PiOptions['modelRuntime']) {
  try {
    return await modelRuntime.getAvailable();
  } catch {
    return modelRuntime.getAvailableSnapshot();
  }
}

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
    const cwd = parsed.cwd ?? this.options.cwd;
    if (!isAbsolute(cwd)) {
      throw new ProviderError(
        'invalid_request',
        'Expected an absolute working directory',
      );
    }
    const sessionOptions: PiOptions =
      parsed.cwd !== undefined ? { ...this.options, cwd } : this.options;
    if (parsed.start === 'resume') {
      try {
        const native = await resumePiSession(
          sessionOptions,
          parsed.resumeToken,
        );
        const availableModels = await loadAvailableModels(
          this.options.modelRuntime,
        );
        return new PiSession(parsed.branch, native, {
          tip: parsed.tip,
          resumeToken: parsed.resumeToken,
          resumable: true,
          availableModels,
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
      const native = await createPiSession(sessionOptions);
      const availableModels = await loadAvailableModels(
        this.options.modelRuntime,
      );
      return new PiSession(parsed.branch, native, {
        resumable: Boolean(this.options.sessionDir),
        availableModels,
      });
    } catch (error) {
      if (error instanceof ProviderError) throw error;
      throw new ProviderError(
        'upstream_failure',
        'Unable to open the Pi session',
      );
    }
  }
}
