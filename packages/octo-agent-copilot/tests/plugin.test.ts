import { spawn, type ChildProcess } from 'node:child_process';
import { fileURLToPath } from 'node:url';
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
import { createCopilotPlugin } from '../src/plugin/create-plugin.js';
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

const agentSdkNoWarmUp = {
  plugin: agentAdapterPlugin,
  config: { autoWarmUp: false },
};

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
      await reef.loadAll([agentSdkNoWarmUp, copilotPlugin]);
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
        agentSdkNoWarmUp,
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
        agentSdkNoWarmUp,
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
      await reef.loadAll([agentSdkNoWarmUp, copilotPlugin]);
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

  test('rejects unsafe and duplicate instance IDs', async () => {
    expect(() =>
      copilotPluginConfigSchema.parse({ instances: [{ id: '../escape' }] }),
    ).toThrow();
    expect(() =>
      copilotPluginConfigSchema.parse({ instances: [{ id: '-leading' }] }),
    ).toThrow();
    expect(() =>
      copilotPluginConfigSchema.parse({ instances: [{ id: 'trailing-' }] }),
    ).toThrow();
    expect(() =>
      copilotPluginConfigSchema.parse({ instances: [{ id: 'has space' }] }),
    ).toThrow();
    expect(() =>
      copilotPluginConfigSchema.parse({
        instances: [{ id: 'dup' }, { id: 'dup' }],
      }),
    ).toThrow(/unique/i);

    // Single-char and safe multi-char IDs remain valid
    expect(
      copilotPluginConfigSchema.parse({
        instances: [{ id: 'a' }, { id: 'copilot.v2_main-1' }],
      }).instances,
    ).toEqual([{ id: 'a' }, { id: 'copilot.v2_main-1' }]);

    const reef = createReef();
    try {
      await reef.load(agentAdapterPlugin);
      await expect(
        reef.load(copilotPlugin, {
          config: { instances: [{ id: '../escape' }] },
        }),
      ).rejects.toThrow(PluginConfigError);
      await expect(
        reef.load(copilotPlugin, {
          config: { instances: [{ id: 'dup' }, { id: 'dup' }] },
        }),
      ).rejects.toThrow(PluginConfigError);
    } finally {
      await reef.dispose();
    }
  });

  test('rejects empty string values for cwd, executable, and label', () => {
    expect(() => copilotPluginConfigSchema.parse({ cwd: '' })).toThrow();
    expect(() =>
      copilotPluginConfigSchema.parse({
        instances: [{ id: 'copilot', cwd: '' }],
      }),
    ).toThrow();
    expect(() =>
      copilotPluginConfigSchema.parse({
        instances: [{ id: 'copilot', executable: '' }],
      }),
    ).toThrow();
    expect(() =>
      copilotPluginConfigSchema.parse({
        instances: [{ id: 'copilot', label: '' }],
      }),
    ).toThrow();
  });

  test('disposes registered providers on plugin unload', async () => {
    const missingExecutable =
      process.platform === 'win32'
        ? 'C:\\nonexistent\\copilot.exe'
        : '/nonexistent/copilot';
    const reef = createReef();
    try {
      await reef.loadAll([
        agentSdkNoWarmUp,
        {
          plugin: copilotPlugin,
          config: {
            instances: [
              {
                id: 'copilot-a',
                cwd: process.cwd(),
                executable: missingExecutable,
              },
              {
                id: 'copilot-b',
                cwd: process.cwd(),
                executable: missingExecutable,
              },
            ],
          },
        },
      ]);

      const registry = reef.service(agentRegistryService)!;
      const providerA = registry.requireProvider('copilot-a');
      const providerB = registry.requireProvider('copilot-b');

      await reef.unload('agent-copilot');

      await expect(
        providerA.open({ start: 'fresh', branch: 'main' }),
      ).rejects.toMatchObject({ code: 'context_unavailable' });
      await expect(
        providerB.open({ start: 'fresh', branch: 'main' }),
      ).rejects.toMatchObject({ code: 'context_unavailable' });
    } finally {
      await reef.dispose();
    }
  });

  test('tears down active sessions and subprocesses on plugin unload', async () => {
    const script = fileURLToPath(
      new URL('./fixtures/peer.mjs', import.meta.url),
    );
    const children: ChildProcess[] = [];
    const plugin = createCopilotPlugin((file, args, options) => {
      const child = spawn(file, [script, 'ok', ...args], options);
      children.push(child);
      return child;
    });

    const reef = createReef();
    try {
      await reef.loadAll([
        agentSdkNoWarmUp,
        {
          plugin,
          config: {
            instances: [
              {
                id: 'copilot-peer',
                cwd: process.cwd(),
                executable: process.execPath,
              },
            ],
          },
        },
      ]);

      const registry = reef.service(agentRegistryService)!;
      const provider = registry.requireProvider(
        'copilot-peer',
      ) as CopilotAgentProvider;

      const closedEarly = await provider.open({
        start: 'fresh',
        branch: 'early',
      });
      const activeSession = await provider.open({
        start: 'fresh',
        branch: 'active',
      });

      expect(children).toHaveLength(2);
      expect(children[1]?.exitCode).toBeNull();
      expect(children[1]?.signalCode).toBeNull();

      await closedEarly.close();
      expect(
        children[0]?.exitCode !== null || children[0]?.signalCode !== null,
      ).toBe(true);

      await reef.unload('agent-copilot');

      expect(
        children[1]?.exitCode !== null || children[1]?.signalCode !== null,
      ).toBe(true);
      await expect(
        activeSession
          .prompt({ turnId: '1', parentTurnId: null, input: 'hi' })
          [Symbol.asyncIterator]()
          .next(),
      ).rejects.toMatchObject({ code: 'context_unavailable' });
      await expect(
        provider.open({ start: 'fresh', branch: 'after-unload' }),
      ).rejects.toMatchObject({ code: 'context_unavailable' });

      // Calling dispose again is idempotent.
      await expect(provider.dispose()).resolves.toBeUndefined();
    } finally {
      await reef.dispose();
    }
  });
});
