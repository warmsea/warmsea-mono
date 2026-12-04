import { describe, expect, test } from 'vitest';
import {
  createReef,
  PluginConfigError,
  type PluginLogger,
} from '@warmsea/reef';
import {
  AgentProviderUnavailableError,
  NoAgentProviderLoadedError,
} from '@warmsea/octo-agent-sdk';
import {
  agentAdapterPlugin,
  agentRegistryService,
} from '@warmsea/octo-agent-sdk/plugin';
import { CopilotAgentProvider } from '../src/index.js';
import {
  copilotPlugin,
  copilotPluginConfigSchema,
} from '../src/plugin/index.js';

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

describe('@warmsea/octo-agent-copilot/plugin', () => {
  test('exports expected plugin id and default config schema', () => {
    expect(copilotPlugin.id).toBe('agent-copilot');
    expect(copilotPluginConfigSchema.parse(undefined)).toEqual({
      instances: [{ id: 'copilot', label: 'GitHub Copilot' }],
    });
  });

  test('registers default Copilot instance when loaded without config', async () => {
    const reef = createReef();
    try {
      await reef.loadAll([agentAdapterPlugin, copilotPlugin]);
      const registry = reef.service(agentRegistryService)!;

      const provider = registry.requireProvider('copilot');
      expect(provider).toBeInstanceOf(CopilotAgentProvider);

      const descriptors = await registry.list();
      expect(descriptors).toEqual([
        {
          id: 'copilot',
          label: 'GitHub Copilot',
          capabilities: {
            tools: true,
            approvals: true,
            resume: true,
            fork: 'none',
          },
          available: true,
        },
      ]);
    } finally {
      await reef.dispose();
    }
  });

  test('registers multiple configured instances with inherited and per-instance options', async () => {
    const validExecutable =
      process.platform === 'win32'
        ? 'C:\\tools\\copilot.exe'
        : '/usr/local/bin/copilot';
    const reef = createReef();
    try {
      await reef.loadAll([
        agentAdapterPlugin,
        {
          plugin: copilotPlugin,
          config: {
            cwd: process.cwd(),
            instances: [
              { id: 'copilot-primary', label: 'Primary Copilot' },
              {
                id: 'copilot-secondary',
                cwd: process.cwd(),
                executable: validExecutable,
              },
            ],
          },
        },
      ]);

      const registry = reef.service(agentRegistryService)!;
      expect(registry.requireProvider('copilot-primary')).toBeInstanceOf(
        CopilotAgentProvider,
      );
      expect(registry.requireProvider('copilot-secondary')).toBeInstanceOf(
        CopilotAgentProvider,
      );

      const descriptors = await registry.list();
      expect(
        descriptors.map((d) => ({
          id: d.id,
          label: d.label,
          available: d.available,
        })),
      ).toEqual([
        { id: 'copilot-primary', label: 'Primary Copilot', available: true },
        {
          id: 'copilot-secondary',
          label: 'copilot-secondary',
          available: true,
        },
      ]);
    } finally {
      await reef.dispose();
    }
  });

  test('falls back gracefully to unavailable entry on per-instance construction failure', async () => {
    const { logger, warnings } = createRecordingLogger();
    const reef = createReef({ logger });
    try {
      await reef.loadAll([
        agentAdapterPlugin,
        {
          plugin: copilotPlugin,
          config: {
            instances: [
              {
                id: 'copilot-good',
                label: 'Good Copilot',
                cwd: process.cwd(),
              },
              {
                id: 'copilot-bad-cwd',
                label: 'Bad CWD Copilot',
                cwd: 'relative/path',
              },
              {
                id: 'copilot-bad-exe',
                label: 'Bad Executable Copilot',
                cwd: process.cwd(),
                executable: 'relative-copilot',
              },
            ],
          },
        },
      ]);

      const registry = reef.service(agentRegistryService)!;
      expect(registry.requireProvider('copilot-good')).toBeInstanceOf(
        CopilotAgentProvider,
      );

      expect(() => registry.requireProvider('copilot-bad-cwd')).toThrow(
        AgentProviderUnavailableError,
      );
      expect(() => registry.requireProvider('copilot-bad-exe')).toThrow(
        AgentProviderUnavailableError,
      );

      const badCwdDescriptor = await registry.getDescriptor('copilot-bad-cwd');
      expect(badCwdDescriptor).toMatchObject({
        id: 'copilot-bad-cwd',
        label: 'Bad CWD Copilot',
        available: false,
        unavailableReason: 'Expected an absolute working directory',
      });

      const badExeDescriptor = await registry.getDescriptor('copilot-bad-exe');
      expect(badExeDescriptor).toMatchObject({
        id: 'copilot-bad-exe',
        label: 'Bad Executable Copilot',
        available: false,
        unavailableReason: 'Specify an absolute native executable path',
      });

      expect(warnings).toHaveLength(2);
      expect(warnings[0]?.meta).toMatchObject({
        providerId: 'copilot-bad-cwd',
      });
      expect(warnings[1]?.meta).toMatchObject({
        providerId: 'copilot-bad-exe',
      });
    } finally {
      await reef.dispose();
    }
  });

  test('cleanly removes providers from AgentProviderRegistry on unload', async () => {
    const reef = createReef();
    try {
      await reef.loadAll([agentAdapterPlugin, copilotPlugin]);
      const registry = reef.service(agentRegistryService)!;
      expect(registry.size).toBe(1);

      await reef.unload('agent-copilot');
      expect(registry.size).toBe(0);
      expect(await registry.list()).toEqual([]);
      expect(() => registry.requireProvider('copilot')).toThrow(
        NoAgentProviderLoadedError,
      );
    } finally {
      await reef.dispose();
    }
  });

  test('rejects invalid schema config with PluginConfigError', async () => {
    const reef = createReef();
    try {
      await reef.load(agentAdapterPlugin);
      await expect(
        reef.load(copilotPlugin, {
          config: { instances: [{ id: '' }] },
        }),
      ).rejects.toThrow(PluginConfigError);
    } finally {
      await reef.dispose();
    }
  });
});
