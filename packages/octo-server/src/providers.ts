import { mkdirSync } from 'node:fs';
import { isAbsolute, join, resolve } from 'node:path';
import type {
  AgentProvider,
  ProviderCapabilities,
} from '@warmsea/octo-agent-sdk';
import { CopilotAgentProvider } from '@warmsea/octo-agent-copilot';
import { PiAgentProvider } from '@warmsea/octo-agent-pi';
import type {
  HostLogger,
  HostProviderRegistry,
  ProviderDescriptor,
} from '@warmsea/octo-chat';
import type { ProviderConfig } from './config.js';

const fallbackCaps: ProviderCapabilities = {
  tools: false,
  approvals: false,
  resume: false,
  fork: 'none',
};

interface ProviderEntry {
  id: string;
  label: string;
  provider?: AgentProvider;
  unavailableReason?: string;
}

export interface CreateProviderRegistryOptions {
  dataDir: string;
  providers: ProviderConfig[];
  defaultCwd?: string;
  logger?: HostLogger;
}

function resolveCwd(configured: string | undefined, fallback: string): string {
  if (!configured) return fallback;
  return isAbsolute(configured) ? configured : resolve(fallback, configured);
}

async function buildPiProvider(
  cfg: Extract<ProviderConfig, { kind: 'pi' }>,
  cwd: string,
  sessionDir: string,
): Promise<{ provider?: AgentProvider; unavailableReason?: string }> {
  try {
    mkdirSync(sessionDir, { recursive: true });
    const { ModelRuntime } = await import('@earendil-works/pi-coding-agent');
    const modelRuntime = await ModelRuntime.create();
    const availableModels = await modelRuntime.getAvailable();
    const model =
      cfg.modelProvider && cfg.modelId
        ? availableModels.find(
            (m) => m.provider === cfg.modelProvider && m.id === cfg.modelId,
          )
        : availableModels[0];
    if (!model) {
      return {
        unavailableReason:
          'No authenticated Pi model found. Sign in to Pi locally on this machine first.',
      };
    }
    return {
      provider: new PiAgentProvider({
        cwd,
        model,
        modelRuntime,
        sessionDir,
      }),
    };
  } catch (error) {
    return {
      unavailableReason:
        error instanceof Error
          ? error.message
          : 'Failed to initialize Pi provider.',
    };
  }
}

export async function createProviderRegistry(
  options: CreateProviderRegistryOptions,
): Promise<HostProviderRegistry> {
  const defaultCwd = options.defaultCwd ?? process.cwd();
  const entries = new Map<string, ProviderEntry>();

  for (const cfg of options.providers) {
    const label = cfg.label ?? cfg.id;
    const cwd = resolveCwd(cfg.cwd, defaultCwd);

    if (cfg.kind === 'copilot') {
      try {
        const provider = new CopilotAgentProvider({
          cwd,
          ...(cfg.executable ? { executable: cfg.executable } : {}),
        });
        entries.set(cfg.id, { id: cfg.id, label, provider });
      } catch (error) {
        const reason =
          error instanceof Error
            ? error.message
            : 'Failed to initialize Copilot provider.';
        options.logger?.warn('Copilot provider unavailable', {
          providerId: cfg.id,
          reason,
        });
        entries.set(cfg.id, {
          id: cfg.id,
          label,
          unavailableReason: reason,
        });
      }
      continue;
    }

    if (cfg.kind === 'pi') {
      const sessionDir = join(options.dataDir, 'pi-sessions', cfg.id);
      const built = await buildPiProvider(cfg, cwd, sessionDir);
      if (built.unavailableReason) {
        options.logger?.warn('Pi provider unavailable', {
          providerId: cfg.id,
          reason: built.unavailableReason,
        });
      }
      entries.set(cfg.id, {
        id: cfg.id,
        label,
        provider: built.provider,
        unavailableReason: built.unavailableReason,
      });
    }
  }

  async function describeEntry(
    entry: ProviderEntry,
  ): Promise<ProviderDescriptor> {
    if (!entry.provider) {
      return {
        id: entry.id,
        label: entry.label,
        capabilities: fallbackCaps,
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
        capabilities: fallbackCaps,
        available: false,
        unavailableReason:
          error instanceof Error
            ? error.message
            : 'Provider description failed.',
      };
    }
  }

  return {
    async list() {
      const result: ProviderDescriptor[] = [];
      for (const entry of entries.values()) {
        result.push(await describeEntry(entry));
      }
      return result;
    },
    get(id) {
      return entries.get(id)?.provider;
    },
    async getDescriptor(id) {
      const entry = entries.get(id);
      if (!entry) return undefined;
      return describeEntry(entry);
    },
  };
}
