import { describe, expect, test } from 'vitest';
import { createReef, definePlugin, type PluginLogger } from '@warmsea/reef';
import {
  AgentProvider,
  AgentProviderNotFoundError,
  AgentProviderRegistry,
  AgentProviderUnavailableError,
  NoAgentProviderLoadedError,
  type AgentSession,
  type ProviderCapabilities,
} from '../src/index.js';
import {
  agentAdapterPlugin,
  agentProviderSlot,
  agentRegistryService,
} from '../src/plugin/index.js';

const defaultCapabilities: ProviderCapabilities = {
  tools: true,
  approvals: false,
  resume: true,
  fork: 'tip',
};

class StubProvider extends AgentProvider {
  constructor(
    readonly tag: string,
    private readonly capabilities: ProviderCapabilities = defaultCapabilities,
  ) {
    super();
  }

  async describe(): Promise<ProviderCapabilities> {
    return this.capabilities;
  }

  async open(): Promise<AgentSession> {
    throw new Error('Not implemented in stub');
  }
}

function createRecordingLogger(): {
  logger: PluginLogger;
  warnings: Array<{ message: string; meta?: Record<string, unknown> }>;
} {
  const warnings: Array<{ message: string; meta?: Record<string, unknown> }> =
    [];
  return {
    warnings,
    logger: {
      debug() {},
      info() {},
      warn(message, meta) {
        warnings.push({ message, meta });
      },
      error() {},
    },
  };
}

describe('@warmsea/octo-agent-sdk/plugin', () => {
  test('exports expected token and plugin identifiers', () => {
    expect(agentProviderSlot.id).toBe('octo:agent-provider');
    expect(agentRegistryService.id).toBe('octo:agent-registry');
    expect(agentAdapterPlugin.id).toBe('agent-sdk');
  });

  test('provides empty registry throwing NoAgentProviderLoadedError when 0 provider plugins loaded', async () => {
    const reef = createReef();
    try {
      await reef.load(agentAdapterPlugin);
      const registry = reef.service(agentRegistryService);
      expect(registry).toBeInstanceOf(AgentProviderRegistry);
      expect(await registry!.list()).toEqual([]);
      expect(() => registry!.requireProvider('copilot')).toThrow(
        NoAgentProviderLoadedError,
      );
    } finally {
      await reef.dispose();
    }
  });

  test('collects providers before consumer activation in loadAll', async () => {
    const copilot = new StubProvider('copilot');
    let consumerSawCopilot = false;

    const copilotPlugin = definePlugin({
      id: 'provider-copilot',
      contributesTo: [agentProviderSlot],
      activate(ctx) {
        ctx.inject(agentProviderSlot, {
          id: 'copilot',
          label: 'Copilot',
          provider: copilot,
        });
      },
    });

    const consumerPlugin = definePlugin({
      id: 'chat-consumer',
      requires: [agentRegistryService],
      activate(ctx) {
        const registry = ctx.require(agentRegistryService);
        consumerSawCopilot = registry.requireProvider('copilot') === copilot;
      },
    });

    const reef = createReef();
    try {
      await reef.loadAll([consumerPlugin, agentAdapterPlugin, copilotPlugin]);
      expect(consumerSawCopilot).toBe(true);
    } finally {
      await reef.dispose();
    }
  });

  test('supports live provider slot injection and unload without restarting consumers', async () => {
    const copilot = new StubProvider('copilot');
    let capturedRegistry: AgentProviderRegistry | undefined;

    const consumerPlugin = definePlugin({
      id: 'consumer',
      requires: [agentRegistryService],
      activate(ctx) {
        capturedRegistry = ctx.require(agentRegistryService);
      },
    });

    const copilotPlugin = definePlugin({
      id: 'provider-copilot',
      contributesTo: [agentProviderSlot],
      activate(ctx) {
        ctx.inject(agentProviderSlot, {
          id: 'copilot',
          label: 'Copilot',
          provider: copilot,
        });
      },
    });

    const unavailablePiPlugin = definePlugin({
      id: 'provider-pi',
      contributesTo: [agentProviderSlot],
      activate(ctx) {
        ctx.inject(agentProviderSlot, {
          id: 'pi',
          label: 'Pi',
          unavailableReason: 'Not signed in',
        });
      },
    });

    const reef = createReef();
    try {
      await reef.loadAll([agentAdapterPlugin, consumerPlugin]);
      expect(capturedRegistry).toBeDefined();
      expect(() => capturedRegistry!.requireProvider('copilot')).toThrow(
        NoAgentProviderLoadedError,
      );

      // Dynamically add Copilot provider plugin
      await reef.load(copilotPlugin);
      expect(capturedRegistry!.requireProvider('copilot')).toBe(copilot);
      expect(await capturedRegistry!.list()).toEqual([
        {
          id: 'copilot',
          label: 'Copilot',
          capabilities: defaultCapabilities,
          available: true,
        },
      ]);

      // Dynamically add unavailable Pi provider plugin
      await reef.load(unavailablePiPlugin);
      expect(() => capturedRegistry!.requireProvider('pi')).toThrow(
        AgentProviderUnavailableError,
      );
      expect(() => capturedRegistry!.requireProvider('missing')).toThrow(
        AgentProviderNotFoundError,
      );
      expect(await capturedRegistry!.list()).toHaveLength(2);

      // Unload Copilot without restarting consumer
      await reef.unload('provider-copilot');
      expect(capturedRegistry!.get('copilot')).toBeUndefined();
      expect(() => capturedRegistry!.requireProvider('copilot')).toThrow(
        AgentProviderNotFoundError,
      );
      expect(reef.has('consumer')).toBe(true);

      // Unload remaining Pi provider -> back to 0 providers
      await reef.unload('provider-pi');
      expect(await capturedRegistry!.list()).toEqual([]);
      expect(() => capturedRegistry!.requireProvider('pi')).toThrow(
        NoAgentProviderLoadedError,
      );
    } finally {
      await reef.dispose();
    }
  });

  test('handles duplicate provider IDs deterministically (first-registered wins and falls back on unload)', async () => {
    const first = new StubProvider('first');
    const second = new StubProvider('second');
    const { logger, warnings } = createRecordingLogger();

    const pluginA = definePlugin({
      id: 'provider-a',
      contributesTo: [agentProviderSlot],
      activate(ctx) {
        ctx.inject(agentProviderSlot, {
          id: 'copilot',
          label: 'Copilot A',
          provider: first,
        });
      },
    });

    const pluginB = definePlugin({
      id: 'provider-b',
      contributesTo: [agentProviderSlot],
      activate(ctx) {
        ctx.inject(agentProviderSlot, {
          id: 'copilot',
          label: 'Copilot B',
          provider: second,
        });
      },
    });

    const reef = createReef({ logger });
    try {
      await reef.load(agentAdapterPlugin);
      await reef.load(pluginA);
      await reef.load(pluginB);

      const registry = reef.service(agentRegistryService)!;
      expect(registry.requireProvider('copilot')).toBe(first);
      expect(await registry.list()).toHaveLength(1);
      expect((await registry.getDescriptor('copilot'))?.label).toBe(
        'Copilot A',
      );
      expect(warnings).toHaveLength(1);
      expect(warnings[0]?.meta).toMatchObject({
        providerId: 'copilot',
        existingPluginId: 'provider-a',
        duplicatePluginId: 'provider-b',
      });

      // Unloading the first winner promotes the second deterministically
      await reef.unload('provider-a');
      expect(registry.requireProvider('copilot')).toBe(second);
      expect((await registry.getDescriptor('copilot'))?.label).toBe(
        'Copilot B',
      );
    } finally {
      await reef.dispose();
    }
  });

  test('clears registry when agentAdapterPlugin is unloaded', async () => {
    const provider = new StubProvider('copilot');
    const copilotPlugin = definePlugin({
      id: 'provider-copilot',
      contributesTo: [agentProviderSlot],
      activate(ctx) {
        ctx.inject(agentProviderSlot, {
          id: 'copilot',
          label: 'Copilot',
          provider,
        });
      },
    });

    const reef = createReef();
    try {
      await reef.loadAll([agentAdapterPlugin, copilotPlugin]);
      const registry = reef.service(agentRegistryService)!;
      expect(registry.requireProvider('copilot')).toBe(provider);

      await reef.unload('agent-sdk');
      expect(reef.service(agentRegistryService)).toBeUndefined();
      expect(registry.size).toBe(0);
    } finally {
      await reef.dispose();
    }
  });

  test('proactively warms provider config options on load and invalidates on provider unload', async () => {
    let openCount = 0;
    let closeCount = 0;

    class WarmableProvider extends AgentProvider {
      async describe(): Promise<ProviderCapabilities> {
        return defaultCapabilities;
      }

      async open(req: {
        start: 'fresh' | 'resume';
        branch: string;
      }): Promise<AgentSession> {
        openCount++;
        return {
          binding: { branch: req.branch, tip: null },
          capabilities: defaultCapabilities,
          getConfigOptions: () => [
            {
              id: 'model',
              category: 'model',
              label: 'Model',
              currentValue: 'gpt-5',
              options: [{ value: 'gpt-5', label: 'GPT-5' }],
            },
          ],
          async *prompt() {
            yield { type: 'completed' as const };
          },
          async cancel() {},
          async close() {
            closeCount++;
          },
        };
      }
    }

    const warmPlugin = definePlugin({
      id: 'provider-warm',
      contributesTo: [agentProviderSlot],
      activate(ctx) {
        ctx.inject(agentProviderSlot, {
          id: 'warm',
          label: 'Warm Provider',
          provider: new WarmableProvider(),
        });
      },
    });

    const reef = createReef();
    try {
      await reef.loadAll([agentAdapterPlugin, warmPlugin]);
      const registry = reef.service(agentRegistryService)!;

      await registry.warmUpProvider('warm');
      expect(openCount).toBe(1);
      expect(closeCount).toBe(1);
      expect(
        registry.getCachedProviderConfigOptions('warm')?.[0]?.currentValue,
      ).toBe('gpt-5');

      await reef.unload('provider-warm');
      expect(registry.getCachedProviderConfigOptions('warm')).toBeUndefined();
    } finally {
      await reef.dispose();
    }
  });
});
