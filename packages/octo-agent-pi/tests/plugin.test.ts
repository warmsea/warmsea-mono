import { mkdir, mkdtemp, rm, stat } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import {
  InMemoryCredentialStore,
  fauxAssistantMessage,
  fauxProvider,
} from '@earendil-works/pi-ai';
import { ModelRuntime } from '@earendil-works/pi-coding-agent';
import {
  agentAdapterPlugin,
  agentProviderSlot,
  agentRegistryService,
} from '@warmsea/octo-agent-sdk/plugin';
import { createReef, type PluginLogger } from '@warmsea/reef';
import { describe, expect, test, vi } from 'vitest';
import { createLocalPiProvider, type PiModelRuntime } from '../src/index.js';
import {
  createPiPlugin,
  piPlugin,
  piPluginConfigSchema,
} from '../src/plugin/index.js';

async function createOfflineRuntime(
  providerName = 'faux-pi',
  models: Array<{ id: string; name: string }> = [
    { id: 'alpha', name: 'Alpha' },
    { id: 'beta', name: 'Beta' },
  ],
) {
  const backend = fauxProvider({
    provider: providerName,
    tokenSize: { min: 4, max: 4 },
    models,
  });
  const runtime = await ModelRuntime.create({
    credentials: new InMemoryCredentialStore(),
    modelsPath: null,
    refreshOnCreate: false,
  });
  runtime.registerNativeProvider(backend.provider);
  await runtime.checkAuth(providerName);
  return { backend, runtime };
}

async function createEmptyRuntime(): Promise<PiModelRuntime> {
  return ModelRuntime.create({
    credentials: new InMemoryCredentialStore(),
    modelsPath: null,
    refreshOnCreate: false,
  });
}

async function withTempDir<T>(
  prefix: string,
  fn: (dir: string) => Promise<T>,
): Promise<T> {
  const base = resolve('.artifacts', 'plugin-fixtures');
  await mkdir(base, { recursive: true });
  const dir = await mkdtemp(join(base, prefix));
  try {
    return await fn(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

describe('createLocalPiProvider', () => {
  test('selects default or explicit model, creates sessionDir, and settles runtime on dispose', async () => {
    await withTempDir('local-provider-', async (dir) => {
      const sessionDir = join(dir, 'sessions');
      const { backend, runtime } = await createOfflineRuntime();
      const settleSpy = vi.spyOn(runtime, 'settleCredentialWrites');
      backend.setResponses([fauxAssistantMessage('hello from beta')]);

      const built = await createLocalPiProvider({
        cwd: dir,
        sessionDir,
        modelProvider: 'faux-pi',
        modelId: 'beta',
        createModelRuntime: async () => runtime,
      });

      expect(built.unavailableReason).toBeUndefined();
      expect(built.provider).toBeDefined();
      expect((await stat(sessionDir)).isDirectory()).toBe(true);
      expect(await built.provider!.describe()).toMatchObject({ resume: true });

      const session = await built.provider!.open({
        start: 'fresh',
        branch: 'main',
      });
      try {
        const modelOption = session
          .getConfigOptions?.()
          .find((o) => o.id === 'model');
        expect(modelOption?.currentValue).toBe('faux-pi/beta');
        const events = await Array.fromAsync(
          session.prompt({ turnId: '1', parentTurnId: null, input: 'hi' }),
        );
        expect(events.at(-1)).toMatchObject({ type: 'completed' });
      } finally {
        await session.close();
      }

      await built.dispose();
      await built.dispose();
      expect(settleSpy).toHaveBeenCalledTimes(1);
    });
  });

  test('returns friendly unavailableReason when no authenticated Pi model exists', async () => {
    const emptyRuntime = await createEmptyRuntime();
    const settleSpy = vi.spyOn(emptyRuntime, 'settleCredentialWrites');

    const built = await createLocalPiProvider({
      cwd: process.cwd(),
      createModelRuntime: async () => emptyRuntime,
    });

    expect(built.provider).toBeUndefined();
    expect(built.unavailableReason).toMatch(/No authenticated Pi model found/i);
    expect(settleSpy).toHaveBeenCalledTimes(1);
    await built.dispose();
  });

  test('returns unavailableReason when requested model is missing or runtime creation throws', async () => {
    const { runtime } = await createOfflineRuntime();
    const missing = await createLocalPiProvider({
      cwd: process.cwd(),
      modelProvider: 'faux-pi',
      modelId: 'does-not-exist',
      createModelRuntime: async () => runtime,
    });
    expect(missing.provider).toBeUndefined();
    expect(missing.unavailableReason).toMatch(/faux-pi\/does-not-exist/);

    const failed = await createLocalPiProvider({
      cwd: process.cwd(),
      createModelRuntime: async () => {
        throw new Error('runtime bootstrap boom');
      },
    });
    expect(failed.provider).toBeUndefined();
    expect(failed.unavailableReason).toBe('runtime bootstrap boom');
  });

  test('rejects relative cwd or sessionDir without invoking createModelRuntime', async () => {
    const factory = vi.fn();
    const badCwd = await createLocalPiProvider({
      cwd: 'relative/cwd',
      createModelRuntime: factory,
    });
    expect(badCwd.provider).toBeUndefined();
    expect(badCwd.unavailableReason).toMatch(/absolute/i);

    const badSessionDir = await createLocalPiProvider({
      cwd: process.cwd(),
      sessionDir: 'relative/sessions',
      createModelRuntime: factory,
    });
    expect(badSessionDir.provider).toBeUndefined();
    expect(badSessionDir.unavailableReason).toMatch(/sessionDir/i);
    expect(factory).not.toHaveBeenCalled();
  });
});

describe('piPluginConfigSchema', () => {
  test('defaults to a single pi instance and rejects unsafe or duplicate ids', () => {
    expect(piPluginConfigSchema.parse(undefined)).toEqual({
      instances: [{ id: 'pi', label: 'Pi' }],
    });
    expect(piPluginConfigSchema.parse({})).toEqual({
      instances: [{ id: 'pi', label: 'Pi' }],
    });
    expect(() =>
      piPluginConfigSchema.parse({ instances: [{ id: '../escape' }] }),
    ).toThrow();
    expect(() =>
      piPluginConfigSchema.parse({
        instances: [{ id: 'dup' }, { id: 'dup' }],
      }),
    ).toThrow(/unique/i);
  });
});

describe('piPlugin', () => {
  test('exposes agent-pi metadata on default piPlugin export', () => {
    expect(piPlugin.id).toBe('agent-pi');
    expect(piPlugin.configSchema).toBe(piPluginConfigSchema);
    expect(piPlugin.contributesTo).toEqual([agentProviderSlot]);
  });

  test('registers default instance under <ctx.dataDir>/pi and cleans up on unload', async () => {
    await withTempDir('default-instance-', async (dir) => {
      const { backend, runtime } = await createOfflineRuntime();
      const settleSpy = vi.spyOn(runtime, 'settleCredentialWrites');
      backend.setResponses([fauxAssistantMessage('ok')]);

      const reef = createReef();
      await reef.load(agentAdapterPlugin);
      await reef.load(
        createPiPlugin({ createModelRuntime: async () => runtime }),
        { dataDir: dir },
      );

      const registry = reef.service(agentRegistryService)!;
      const descriptors = await registry.list();
      expect(descriptors).toEqual([
        {
          id: 'pi',
          label: 'Pi',
          available: true,
          capabilities: {
            tools: false,
            approvals: false,
            resume: true,
            fork: 'none',
          },
        },
      ]);
      expect((await stat(join(dir, 'pi'))).isDirectory()).toBe(true);

      await reef.unload('agent-pi');
      expect(await registry.list()).toEqual([]);
      expect(reef.slot(agentProviderSlot).entries()).toEqual([]);
      expect(settleSpy).toHaveBeenCalledTimes(1);
      await reef.dispose();
    });
  });

  test('supports multi-instance registration with isolated per-instance sessionDir under ctx.dataDir', async () => {
    await withTempDir('multi-instance-', async (dir) => {
      const workA = join(dir, 'work-a');
      const workB = join(dir, 'work-b');
      const dataDir = join(dir, 'data');
      await mkdir(workA, { recursive: true });
      await mkdir(workB, { recursive: true });

      const first = await createOfflineRuntime('faux-multi', [
        { id: 'fast', name: 'Fast' },
        { id: 'deep', name: 'Deep' },
      ]);
      const second = await createOfflineRuntime('faux-multi', [
        { id: 'fast', name: 'Fast' },
        { id: 'deep', name: 'Deep' },
      ]);
      first.backend.setResponses([fauxAssistantMessage('from a')]);
      second.backend.setResponses([fauxAssistantMessage('from b')]);

      const settleA = vi.spyOn(first.runtime, 'settleCredentialWrites');
      const settleB = vi.spyOn(second.runtime, 'settleCredentialWrites');
      const runtimes = [first.runtime, second.runtime];
      let callIndex = 0;

      const reef = createReef();
      await reef.load(agentAdapterPlugin);
      await reef.load(
        createPiPlugin({
          createModelRuntime: async () => runtimes[callIndex++]!,
        }),
        {
          dataDir,
          config: {
            cwd: workA,
            instances: [
              {
                id: 'pi-fast',
                label: 'Pi Fast',
                modelProvider: 'faux-multi',
                modelId: 'fast',
              },
              {
                id: 'pi-deep',
                cwd: workB,
                modelProvider: 'faux-multi',
                modelId: 'deep',
              },
            ],
          },
        },
      );

      expect((await stat(join(dataDir, 'pi-fast'))).isDirectory()).toBe(true);
      expect((await stat(join(dataDir, 'pi-deep'))).isDirectory()).toBe(true);

      const registry = reef.service(agentRegistryService)!;
      const descriptors = await registry.list();
      expect(descriptors.map((d) => ({ id: d.id, label: d.label }))).toEqual([
        { id: 'pi-fast', label: 'Pi Fast' },
        { id: 'pi-deep', label: 'pi-deep' },
      ]);

      const providerFast = registry.requireProvider('pi-fast');
      const providerDeep = registry.requireProvider('pi-deep');

      // Persist a session in pi-fast and verify pi-deep cannot resume it.
      const sessionA = await providerFast.open({
        start: 'fresh',
        branch: 'main',
      });
      let tokenA: string | undefined;
      try {
        expect(
          sessionA.getConfigOptions?.().find((o) => o.id === 'model')
            ?.currentValue,
        ).toBe('faux-multi/fast');
        const events = await Array.fromAsync(
          sessionA.prompt({ turnId: '1', parentTurnId: null, input: 'hi' }),
        );
        const terminal = events.at(-1);
        if (terminal?.type === 'completed') tokenA = terminal.resumeToken;
      } finally {
        await sessionA.close();
      }
      expect(tokenA).toBeTruthy();

      await expect(
        providerDeep.open({
          start: 'resume',
          branch: 'main',
          tip: '1',
          resumeToken: tokenA!,
        }),
      ).rejects.toMatchObject({ code: 'context_unavailable' });

      await reef.unload('agent-pi');
      expect(settleA).toHaveBeenCalledTimes(1);
      expect(settleB).toHaveBeenCalledTimes(1);
      expect(await registry.list()).toEqual([]);
      await reef.dispose();
    });
  });

  test('injects graceful unavailable entry and logs warning when no authenticated Pi model exists', async () => {
    const warnings: Array<{
      message: string;
      meta?: Record<string, unknown>;
    }> = [];
    const logger: PluginLogger = {
      debug() {},
      info() {},
      warn(message, meta) {
        warnings.push({ message, meta });
      },
      error() {},
    };

    const reef = createReef({ logger });
    await reef.load(agentAdapterPlugin);
    await reef.load(
      createPiPlugin({
        createModelRuntime: () => createEmptyRuntime(),
      }),
    );

    const registry = reef.service(agentRegistryService)!;
    const descriptors = await registry.list();
    expect(descriptors).toHaveLength(1);
    expect(descriptors[0]).toMatchObject({
      id: 'pi',
      label: 'Pi',
      available: false,
      capabilities: {
        tools: false,
        approvals: false,
        resume: false,
        fork: 'none',
      },
    });
    expect(descriptors[0]?.unavailableReason).toMatch(
      /No authenticated Pi model found/i,
    );
    expect(registry.get('pi')).toBeUndefined();
    expect(warnings).toContainEqual(
      expect.objectContaining({
        message: 'Pi provider unavailable',
        meta: expect.objectContaining({ providerId: 'pi' }),
      }),
    );

    await reef.dispose();
  });
});
