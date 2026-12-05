import {
  ProviderError,
  parse,
  schemas,
  type AgentProvider,
  type AgentSession,
  type OpenSessionRequest,
} from '@warmsea/octo-agent-sdk';
import {
  validate,
  type CopilotOptions,
  type Launch,
} from './cli-connection.js';
import { capabilities, openCopilotSession } from './copilot-agent-session.js';

const providerLaunchers = new WeakMap<CopilotAgentProvider, Launch>();

export class CopilotAgentProvider implements AgentProvider {
  private readonly options: CopilotOptions;
  private readonly activeSessions = new Set<AgentSession>();
  private disposed = false;
  private disposing?: Promise<void>;

  constructor(options: CopilotOptions) {
    validate(options);
    this.options = { ...options };
  }

  async describe() {
    return capabilities;
  }

  async open(request: OpenSessionRequest): Promise<AgentSession> {
    if (this.disposed) {
      throw new ProviderError(
        'context_unavailable',
        'Copilot provider has been disposed',
      );
    }
    const parsed = parse(schemas.open, request);
    const handle: { session?: AgentSession } = {};
    const session = await openCopilotSession(
      parsed,
      this.options,
      providerLaunchers.get(this),
      () => {
        if (handle.session) this.activeSessions.delete(handle.session);
      },
    );
    if (this.disposed) {
      await session.close();
      throw new ProviderError(
        'context_unavailable',
        'Copilot provider has been disposed',
      );
    }
    handle.session = session;
    this.activeSessions.add(session);
    return session;
  }

  async dispose(): Promise<void> {
    this.disposed = true;
    return (this.disposing ??= (async () => {
      const sessions = [...this.activeSessions];
      this.activeSessions.clear();
      await Promise.allSettled(sessions.map((session) => session.close()));
    })());
  }
}

export function createCopilotProviderWithLaunch(
  options: CopilotOptions,
  launch: Launch,
): CopilotAgentProvider {
  const provider = new CopilotAgentProvider(options);
  providerLaunchers.set(provider, launch);
  return provider;
}
