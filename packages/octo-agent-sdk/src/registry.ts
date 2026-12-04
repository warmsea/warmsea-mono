import type { AgentProvider } from './agent-provider.js';
import type { ProviderCapabilities } from './contract.js';

const DEFAULT_NO_PROVIDER_MESSAGE =
  'No agent provider is loaded. Enable or install a provider plugin (such as Copilot or Pi) to start a conversation.';

const FALLBACK_CAPABILITIES: ProviderCapabilities = {
  tools: false,
  approvals: false,
  resume: false,
  fork: 'none',
};

export class NoAgentProviderLoadedError extends Error {
  readonly code = 'no_provider_loaded' as const;

  constructor(message = DEFAULT_NO_PROVIDER_MESSAGE) {
    super(message);
    this.name = 'NoAgentProviderLoadedError';
  }
}

export class AgentProviderNotFoundError extends Error {
  readonly code = 'provider_not_found' as const;
  readonly providerId: string;

  constructor(
    providerId: string,
    message = `Agent provider "${providerId}" was not found.`,
  ) {
    super(message);
    this.name = 'AgentProviderNotFoundError';
    this.providerId = providerId;
  }
}

export class AgentProviderUnavailableError extends Error {
  readonly code = 'provider_unavailable' as const;
  readonly providerId: string;
  readonly reason?: string;

  constructor(providerId: string, reason?: string, message?: string) {
    super(
      message ??
        (reason
          ? `Agent provider "${providerId}" is unavailable: ${reason}`
          : `Agent provider "${providerId}" is unavailable.`),
    );
    this.name = 'AgentProviderUnavailableError';
    this.providerId = providerId;
    this.reason = reason;
  }
}

export interface AgentProviderDescriptor {
  id: string;
  label: string;
  capabilities: ProviderCapabilities;
  available: boolean;
  unavailableReason?: string;
}

export interface AgentProviderEntry {
  id: string;
  label: string;
  provider?: AgentProvider;
  unavailableReason?: string;
}

async function describeEntry(
  entry: AgentProviderEntry,
): Promise<AgentProviderDescriptor> {
  if (!entry.provider) {
    return {
      id: entry.id,
      label: entry.label,
      capabilities: { ...FALLBACK_CAPABILITIES },
      available: false,
      unavailableReason: entry.unavailableReason ?? 'Provider unavailable.',
    };
  }
  try {
    const capabilities = await entry.provider.describe();
    return {
      id: entry.id,
      label: entry.label,
      capabilities,
      available: true,
    };
  } catch (error) {
    return {
      id: entry.id,
      label: entry.label,
      capabilities: { ...FALLBACK_CAPABILITIES },
      available: false,
      unavailableReason:
        error instanceof Error ? error.message : 'Provider description failed.',
    };
  }
}

export class AgentProviderRegistry {
  private readonly entries = new Map<string, AgentProviderEntry>();

  constructor(initialEntries?: Iterable<AgentProviderEntry>) {
    if (initialEntries) {
      this.replaceAll(initialEntries);
    }
  }

  get size(): number {
    return this.entries.size;
  }

  register(entry: AgentProviderEntry): void {
    this.entries.set(entry.id, entry);
  }

  unregister(id: string): boolean {
    return this.entries.delete(id);
  }

  replaceAll(entries: Iterable<AgentProviderEntry>): void {
    this.entries.clear();
    for (const entry of entries) {
      this.entries.set(entry.id, entry);
    }
  }

  async list(): Promise<AgentProviderDescriptor[]> {
    const descriptors: AgentProviderDescriptor[] = [];
    for (const entry of this.entries.values()) {
      descriptors.push(await describeEntry(entry));
    }
    return descriptors;
  }

  get(id: string): AgentProvider | undefined {
    return this.entries.get(id)?.provider;
  }

  async getDescriptor(
    id: string,
  ): Promise<AgentProviderDescriptor | undefined> {
    const entry = this.entries.get(id);
    if (!entry) return undefined;
    return describeEntry(entry);
  }

  requireProvider(id: string): AgentProvider {
    if (this.entries.size === 0) {
      throw new NoAgentProviderLoadedError();
    }
    const entry = this.entries.get(id);
    if (!entry) {
      throw new AgentProviderNotFoundError(id);
    }
    if (!entry.provider) {
      throw new AgentProviderUnavailableError(id, entry.unavailableReason);
    }
    return entry.provider;
  }
}
