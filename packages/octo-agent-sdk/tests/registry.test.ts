import { describe, expect, test } from 'vitest';
import {
  AgentProvider,
  AgentProviderNotFoundError,
  AgentProviderRegistry,
  AgentProviderUnavailableError,
  NoAgentProviderLoadedError,
  type AgentSession,
  type OpenSessionRequest,
  type ProviderCapabilities,
  type SessionConfigOption,
  type TurnEvent,
} from '../src/index.js';

const sampleCapabilities: ProviderCapabilities = {
  tools: true,
  approvals: true,
  resume: true,
  fork: 'checkpoint',
};

const fallbackCapabilities: ProviderCapabilities = {
  tools: false,
  approvals: false,
  resume: false,
  fork: 'none',
};

class StubProvider extends AgentProvider {
  constructor(
    private readonly capabilities: ProviderCapabilities = sampleCapabilities,
    private readonly describeError?: unknown,
  ) {
    super();
  }

  async describe(): Promise<ProviderCapabilities> {
    if (this.describeError !== undefined) {
      throw this.describeError;
    }
    return this.capabilities;
  }

  async open(): Promise<AgentSession> {
    throw new Error('Not implemented in stub');
  }
}

describe('registry errors', () => {
  test('NoAgentProviderLoadedError has stable code and default message', () => {
    const error = new NoAgentProviderLoadedError();
    expect(error).toBeInstanceOf(Error);
    expect(error.name).toBe('NoAgentProviderLoadedError');
    expect(error.code).toBe('no_provider_loaded');
    expect(error.message).toBe(
      'No agent provider is loaded. Enable or install a provider plugin (such as Copilot or Pi) to start a conversation.',
    );

    const custom = new NoAgentProviderLoadedError('Custom message');
    expect(custom.message).toBe('Custom message');
    expect(custom.code).toBe('no_provider_loaded');
  });

  test('AgentProviderNotFoundError has stable code and providerId', () => {
    const error = new AgentProviderNotFoundError('missing');
    expect(error).toBeInstanceOf(Error);
    expect(error.name).toBe('AgentProviderNotFoundError');
    expect(error.code).toBe('provider_not_found');
    expect(error.providerId).toBe('missing');
    expect(error.message).toContain('missing');
  });

  test('AgentProviderUnavailableError has stable code, providerId, and reason', () => {
    const withReason = new AgentProviderUnavailableError(
      'pi',
      'No API key configured',
    );
    expect(withReason).toBeInstanceOf(Error);
    expect(withReason.name).toBe('AgentProviderUnavailableError');
    expect(withReason.code).toBe('provider_unavailable');
    expect(withReason.providerId).toBe('pi');
    expect(withReason.reason).toBe('No API key configured');
    expect(withReason.message).toContain('pi');
    expect(withReason.message).toContain('No API key configured');

    const withoutReason = new AgentProviderUnavailableError('copilot');
    expect(withoutReason.code).toBe('provider_unavailable');
    expect(withoutReason.reason).toBeUndefined();
    expect(withoutReason.message).toContain('copilot');
  });
});

describe('AgentProviderRegistry', () => {
  test('throws NoAgentProviderLoadedError when zero entries are registered', async () => {
    const registry = new AgentProviderRegistry();

    expect(await registry.list()).toEqual([]);
    expect(registry.get('copilot')).toBeUndefined();
    expect(await registry.getDescriptor('copilot')).toBeUndefined();
    expect(() => registry.requireProvider('copilot')).toThrow(
      NoAgentProviderLoadedError,
    );
  });

  test('returns available provider and descriptor when registered', async () => {
    const provider = new StubProvider();
    const registry = new AgentProviderRegistry([
      { id: 'copilot', label: 'GitHub Copilot', provider },
    ]);

    expect(registry.get('copilot')).toBe(provider);
    expect(registry.requireProvider('copilot')).toBe(provider);

    const descriptor = await registry.getDescriptor('copilot');
    expect(descriptor).toEqual({
      id: 'copilot',
      label: 'GitHub Copilot',
      capabilities: sampleCapabilities,
      available: true,
    });
    expect(await registry.list()).toEqual([descriptor]);
  });

  test('throws AgentProviderNotFoundError for unknown ID when other providers exist', async () => {
    const registry = new AgentProviderRegistry([
      { id: 'copilot', label: 'Copilot', provider: new StubProvider() },
    ]);

    expect(registry.get('unknown')).toBeUndefined();
    expect(await registry.getDescriptor('unknown')).toBeUndefined();
    expect(() => registry.requireProvider('unknown')).toThrow(
      AgentProviderNotFoundError,
    );
  });

  test('handles unavailable entries with fallback capabilities and AgentProviderUnavailableError', async () => {
    const registry = new AgentProviderRegistry([
      {
        id: 'pi',
        label: 'Pi',
        unavailableReason: 'Sign in to Pi locally first.',
      },
      {
        id: 'default-reason',
        label: 'Default Reason',
      },
    ]);

    expect(registry.get('pi')).toBeUndefined();
    expect(() => registry.requireProvider('pi')).toThrow(
      AgentProviderUnavailableError,
    );
    try {
      registry.requireProvider('pi');
    } catch (error) {
      expect(error).toBeInstanceOf(AgentProviderUnavailableError);
      expect((error as AgentProviderUnavailableError).code).toBe(
        'provider_unavailable',
      );
      expect((error as AgentProviderUnavailableError).reason).toBe(
        'Sign in to Pi locally first.',
      );
    }

    expect(await registry.getDescriptor('pi')).toEqual({
      id: 'pi',
      label: 'Pi',
      capabilities: fallbackCapabilities,
      available: false,
      unavailableReason: 'Sign in to Pi locally first.',
    });

    expect(await registry.getDescriptor('default-reason')).toEqual({
      id: 'default-reason',
      label: 'Default Reason',
      capabilities: fallbackCapabilities,
      available: false,
      unavailableReason: 'Provider unavailable.',
    });
  });

  test('falls back to unavailable descriptor when provider.describe() rejects', async () => {
    const failing = new StubProvider(
      sampleCapabilities,
      new Error('CLI binary not found'),
    );
    const nonErrorFailing = new StubProvider(sampleCapabilities, 'boom');
    const registry = new AgentProviderRegistry([
      { id: 'broken', label: 'Broken', provider: failing },
      { id: 'non-error', label: 'Non-Error', provider: nonErrorFailing },
    ]);

    expect(await registry.getDescriptor('broken')).toEqual({
      id: 'broken',
      label: 'Broken',
      capabilities: fallbackCapabilities,
      available: false,
      unavailableReason: 'CLI binary not found',
    });

    expect(await registry.getDescriptor('non-error')).toEqual({
      id: 'non-error',
      label: 'Non-Error',
      capabilities: fallbackCapabilities,
      available: false,
      unavailableReason: 'Provider description failed.',
    });
  });

  test('supports dynamic register, unregister, and replaceAll', async () => {
    const first = new StubProvider();
    const second = new StubProvider({
      tools: false,
      approvals: false,
      resume: false,
      fork: 'history',
    });
    const registry = new AgentProviderRegistry();

    registry.register({ id: 'a', label: 'A', provider: first });
    expect(registry.size).toBe(1);
    expect(registry.requireProvider('a')).toBe(first);

    registry.replaceAll([{ id: 'b', label: 'B', provider: second }]);
    expect(registry.size).toBe(1);
    expect(registry.get('a')).toBeUndefined();
    expect(registry.requireProvider('b')).toBe(second);

    expect(registry.unregister('b')).toBe(true);
    expect(registry.unregister('b')).toBe(false);
    expect(registry.size).toBe(0);
    expect(() => registry.requireProvider('b')).toThrow(
      NoAgentProviderLoadedError,
    );
  });

  test('proactively warms and caches default and model-dependent config options on register', async () => {
    let openCount = 0;
    let closeCount = 0;
    const setConfigCalls: Array<{ optionId: string; value: string }> = [];

    class ConfigurableProvider extends AgentProvider {
      async describe(): Promise<ProviderCapabilities> {
        return sampleCapabilities;
      }

      async open(req: OpenSessionRequest): Promise<AgentSession> {
        openCount++;
        let options: SessionConfigOption[] = [
          {
            id: 'model',
            category: 'model',
            label: 'Model',
            currentValue: 'gpt-5',
            options: [
              { value: 'gpt-5', label: 'GPT-5' },
              { value: 'claude-sonnet-4', label: 'Claude Sonnet 4' },
            ],
          },
          {
            id: 'effort',
            category: 'effort',
            label: 'Effort',
            currentValue: 'low',
            options: [{ value: 'low', label: 'Low' }],
          },
        ];

        return {
          binding: { branch: req.branch, tip: null },
          capabilities: sampleCapabilities,
          getConfigOptions() {
            return options.map((o) => ({
              ...o,
              options: o.options.map((c) => ({ ...c })),
            }));
          },
          async setConfigOption(change) {
            setConfigCalls.push(change);
            if (
              change.optionId === 'model' &&
              change.value === 'claude-sonnet-4'
            ) {
              options = [
                { ...options[0]!, currentValue: 'claude-sonnet-4' },
                {
                  id: 'effort',
                  category: 'effort',
                  label: 'Effort',
                  currentValue: 'medium',
                  options: [
                    { value: 'medium', label: 'Medium' },
                    { value: 'high', label: 'High' },
                  ],
                },
                {
                  id: 'context_window',
                  category: 'context_window',
                  label: 'Context window',
                  currentValue: '100k',
                  options: [
                    { value: '100k', label: '100k' },
                    { value: '200k', label: '200k' },
                  ],
                },
              ];
            }
            return options.map((o) => ({
              ...o,
              options: o.options.map((c) => ({ ...c })),
            }));
          },
          async *prompt(): AsyncIterable<TurnEvent> {
            yield { type: 'completed' };
          },
          async cancel() {},
          async close() {
            closeCount++;
          },
        };
      }
    }

    const registry = new AgentProviderRegistry(undefined, { autoWarmUp: true });
    try {
      registry.register({
        id: 'copilot',
        label: 'Copilot',
        provider: new ConfigurableProvider(),
      });

      // Wait for background warmup to complete
      await registry.warmUpProvider('copilot');

      expect(openCount).toBe(1);
      expect(closeCount).toBe(1);
      expect(setConfigCalls).toEqual([
        { optionId: 'model', value: 'claude-sonnet-4' },
      ]);

      // Default options, default model, and other model are all cached synchronously
      const cachedDefault = registry.getCachedProviderConfigOptions('copilot');
      expect(cachedDefault?.map((o) => [o.category, o.currentValue])).toEqual([
        ['model', 'gpt-5'],
        ['effort', 'low'],
      ]);
      const cachedSonnet = registry.getCachedProviderConfigOptions('copilot', {
        model: 'claude-sonnet-4',
      });
      expect(cachedSonnet?.map((o) => [o.category, o.currentValue])).toEqual([
        ['model', 'claude-sonnet-4'],
        ['effort', 'medium'],
        ['context_window', '100k'],
      ]);

      // getProviderConfigOptions hits cache without opening any new probe
      const fetchedDefault = await registry.getProviderConfigOptions('copilot');
      const fetchedSonnet = await registry.getProviderConfigOptions('copilot', {
        model: 'claude-sonnet-4',
      });
      expect(openCount).toBe(1);
      expect(fetchedDefault).toEqual(cachedDefault);
      expect(fetchedSonnet).toEqual(cachedSonnet);
    } finally {
      await registry.dispose();
    }
  });

  test('deduplicates concurrent in-flight discovery and warmup requests', async () => {
    let openCount = 0;
    let releaseOpen!: () => void;
    const openGate = new Promise<void>((resolve) => {
      releaseOpen = resolve;
    });

    class SlowProvider extends AgentProvider {
      async describe(): Promise<ProviderCapabilities> {
        return sampleCapabilities;
      }

      async open(req: OpenSessionRequest): Promise<AgentSession> {
        openCount++;
        await openGate;
        return {
          binding: { branch: req.branch, tip: null },
          capabilities: sampleCapabilities,
          getConfigOptions: () => [
            {
              id: 'model',
              category: 'model',
              label: 'Model',
              currentValue: 'm1',
              options: [{ value: 'm1', label: 'M1' }],
            },
          ],
          async *prompt(): AsyncIterable<TurnEvent> {
            yield { type: 'completed' };
          },
          async cancel() {},
          async close() {},
        };
      }
    }

    const registry = new AgentProviderRegistry(undefined, { autoWarmUp: true });
    try {
      registry.register({
        id: 'slow',
        label: 'Slow',
        provider: new SlowProvider(),
      });

      // Concurrent callers join the already-in-flight background warmup
      const p1 = registry.getProviderConfigOptions('slow');
      const p2 = registry.getProviderConfigOptions('slow');
      releaseOpen();

      const [r1, r2] = await Promise.all([p1, p2]);
      expect(openCount).toBe(1);
      expect(r1).toEqual(r2);
      expect(r1[0]?.currentValue).toBe('m1');
    } finally {
      await registry.dispose();
    }
  });

  test('invalidates cache on unregister/replace while preserving unchanged providers in replaceAll', async () => {
    const makeProvider = (modelValue: string) => {
      let opens = 0;
      const provider = new (class extends AgentProvider {
        async describe(): Promise<ProviderCapabilities> {
          return sampleCapabilities;
        }
        async open(req: OpenSessionRequest): Promise<AgentSession> {
          opens++;
          return {
            binding: { branch: req.branch, tip: null },
            capabilities: sampleCapabilities,
            getConfigOptions: () => [
              {
                id: 'model',
                category: 'model',
                label: 'Model',
                currentValue: modelValue,
                options: [{ value: modelValue, label: modelValue }],
              },
            ],
            async *prompt(): AsyncIterable<TurnEvent> {
              yield { type: 'completed' };
            },
            async cancel() {},
            async close() {},
          };
        }
      })();
      return { provider, getOpens: () => opens };
    };

    const a1 = makeProvider('a-v1');
    const a2 = makeProvider('a-v2');
    const b1 = makeProvider('b-v1');

    const registry = new AgentProviderRegistry([
      { id: 'a', label: 'A', provider: a1.provider },
      { id: 'b', label: 'B', provider: b1.provider },
    ]);

    try {
      expect(
        (await registry.getProviderConfigOptions('a'))[0]?.currentValue,
      ).toBe('a-v1');
      expect(
        (await registry.getProviderConfigOptions('b'))[0]?.currentValue,
      ).toBe('b-v1');
      expect(a1.getOpens()).toBe(1);
      expect(b1.getOpens()).toBe(1);

      // Replace 'a' with a new provider instance, keep 'b' unchanged
      registry.replaceAll([
        { id: 'a', label: 'A', provider: a2.provider },
        { id: 'b', label: 'B', provider: b1.provider },
      ]);

      expect(registry.getCachedProviderConfigOptions('a')).toBeUndefined();
      expect(
        registry.getCachedProviderConfigOptions('b')?.[0]?.currentValue,
      ).toBe('b-v1');

      expect(
        (await registry.getProviderConfigOptions('a'))[0]?.currentValue,
      ).toBe('a-v2');
      expect(
        (await registry.getProviderConfigOptions('b'))[0]?.currentValue,
      ).toBe('b-v1');
      expect(a2.getOpens()).toBe(1);
      expect(b1.getOpens()).toBe(1);

      // Unregistering 'b' invalidates its cache
      registry.unregister('b');
      expect(registry.getCachedProviderConfigOptions('b')).toBeUndefined();
    } finally {
      await registry.dispose();
    }
  });

  test('closes in-flight probe sessions cleanly on dispose without leaking or caching stale results', async () => {
    let closedCount = 0;
    let releaseSetConfig!: () => void;
    let setConfigStarted!: () => void;
    const setConfigStartedPromise = new Promise<void>((resolve) => {
      setConfigStarted = resolve;
    });

    class HangingModelProvider extends AgentProvider {
      async describe(): Promise<ProviderCapabilities> {
        return sampleCapabilities;
      }

      async open(req: OpenSessionRequest): Promise<AgentSession> {
        return {
          binding: { branch: req.branch, tip: null },
          capabilities: sampleCapabilities,
          getConfigOptions: () => [
            {
              id: 'model',
              category: 'model',
              label: 'Model',
              currentValue: 'm1',
              options: [
                { value: 'm1', label: 'M1' },
                { value: 'm2', label: 'M2' },
              ],
            },
          ],
          async setConfigOption() {
            setConfigStarted();
            await new Promise<void>((resolve) => {
              releaseSetConfig = resolve;
            });
            return [];
          },
          async *prompt(): AsyncIterable<TurnEvent> {
            yield { type: 'completed' };
          },
          async cancel() {},
          async close() {
            closedCount++;
            releaseSetConfig?.();
          },
        };
      }
    }

    const registry = new AgentProviderRegistry(undefined, { autoWarmUp: true });
    registry.register({
      id: 'hanging',
      label: 'Hanging',
      provider: new HangingModelProvider(),
    });

    await setConfigStartedPromise;
    await registry.dispose();

    expect(closedCount).toBeGreaterThanOrEqual(1);
    expect(registry.size).toBe(0);
    expect(registry.getCachedProviderConfigOptions('hanging')).toBeUndefined();
  });

  test('serves stale cached config options immediately while refreshing all models in background', async () => {
    let openCount = 0;
    let effortLabel = 'v1';
    let releaseRefresh!: () => void;
    let refreshStarted!: () => void;
    const refreshStartedPromise = new Promise<void>((resolve) => {
      refreshStarted = resolve;
    });

    class RefreshableProvider extends AgentProvider {
      async describe(): Promise<ProviderCapabilities> {
        return sampleCapabilities;
      }

      async open(req: OpenSessionRequest): Promise<AgentSession> {
        openCount++;
        const currentOpen = openCount;
        if (currentOpen === 2) {
          refreshStarted();
          await new Promise<void>((resolve) => {
            releaseRefresh = resolve;
          });
        }
        const label = effortLabel;
        let currentModel = 'gpt-5';

        const buildOptions = (): SessionConfigOption[] => [
          {
            id: 'model',
            category: 'model',
            label: 'Model',
            currentValue: currentModel,
            options: [
              { value: 'gpt-5', label: 'GPT-5' },
              { value: 'gemini-4', label: 'Gemini 4' },
            ],
          },
          {
            id: 'effort',
            category: 'effort',
            label: `Effort-${label}`,
            currentValue: currentModel === 'gemini-4' ? 'medium' : 'low',
            options: [
              { value: 'low', label: 'Low' },
              { value: 'medium', label: 'Medium' },
            ],
          },
        ];

        return {
          binding: { branch: req.branch, tip: null },
          capabilities: sampleCapabilities,
          getConfigOptions: () => buildOptions(),
          async setConfigOption(change) {
            if (change.optionId === 'model') {
              currentModel = change.value;
            }
            return buildOptions();
          },
          async *prompt(): AsyncIterable<TurnEvent> {
            yield { type: 'completed' };
          },
          async cancel() {},
          async close() {},
        };
      }
    }

    const registry = new AgentProviderRegistry(undefined, {
      autoWarmUp: true,
      configCacheTtlMs: 25,
    });
    try {
      registry.register({
        id: 'copilot',
        label: 'Copilot',
        provider: new RefreshableProvider(),
      });
      await registry.warmUpProvider('copilot');
      expect(openCount).toBe(1);

      // Let TTL elapse so cached entries become stale
      await new Promise((r) => setTimeout(r, 40));
      effortLabel = 'v2';

      // Stale read must return immediately WITHOUT waiting for releaseRefresh
      const staleGemini = await registry.getProviderConfigOptions('copilot', {
        model: 'gemini-4',
      });
      expect(staleGemini.find((o) => o.category === 'effort')?.label).toBe(
        'Effort-v1',
      );

      // Background refresh should have started
      await refreshStartedPromise;
      expect(openCount).toBe(2);

      // Complete background refresh and verify both models updated
      releaseRefresh();
      await registry.warmUpProvider('copilot');

      const freshDefault = await registry.getProviderConfigOptions('copilot');
      const freshGemini = await registry.getProviderConfigOptions('copilot', {
        model: 'gemini-4',
      });
      expect(openCount).toBe(2);
      expect(freshDefault.find((o) => o.category === 'effort')?.label).toBe(
        'Effort-v2',
      );
      expect(freshGemini.find((o) => o.category === 'effort')?.label).toBe(
        'Effort-v2',
      );
    } finally {
      releaseRefresh?.();
      await registry.dispose();
    }
  });

  test('shares in-flight warmup with model-specific getProviderConfigOptions calls', async () => {
    let openCount = 0;
    let releaseSetConfig!: () => void;
    let setConfigStarted!: () => void;
    const setConfigStartedPromise = new Promise<void>((resolve) => {
      setConfigStarted = resolve;
    });

    class SlowWarmupProvider extends AgentProvider {
      async describe(): Promise<ProviderCapabilities> {
        return sampleCapabilities;
      }

      async open(req: OpenSessionRequest): Promise<AgentSession> {
        openCount++;
        let currentModel = 'gpt-5';
        const makeOpts = (): SessionConfigOption[] => [
          {
            id: 'model',
            category: 'model',
            label: 'Model',
            currentValue: currentModel,
            options: [
              { value: 'gpt-5', label: 'GPT-5' },
              { value: 'gemini-4', label: 'Gemini 4' },
            ],
          },
          {
            id: 'effort',
            category: 'effort',
            label: 'Effort',
            currentValue: currentModel === 'gemini-4' ? 'medium' : 'low',
            options: [
              { value: 'low', label: 'Low' },
              { value: 'medium', label: 'Medium' },
            ],
          },
        ];

        return {
          binding: { branch: req.branch, tip: null },
          capabilities: sampleCapabilities,
          getConfigOptions: () => makeOpts(),
          async setConfigOption(change) {
            setConfigStarted();
            await new Promise<void>((resolve) => {
              releaseSetConfig = resolve;
            });
            currentModel = change.value;
            return makeOpts();
          },
          async *prompt(): AsyncIterable<TurnEvent> {
            yield { type: 'completed' };
          },
          async cancel() {},
          async close() {},
        };
      }
    }

    const registry = new AgentProviderRegistry(undefined, { autoWarmUp: true });
    try {
      registry.register({
        id: 'copilot',
        label: 'Copilot',
        provider: new SlowWarmupProvider(),
      });

      await setConfigStartedPromise;
      const modelPromise = registry.getProviderConfigOptions('copilot', {
        model: 'gemini-4',
      });
      releaseSetConfig();

      const resolved = await modelPromise;
      expect(openCount).toBe(1);
      expect(resolved.find((o) => o.category === 'effort')?.currentValue).toBe(
        'medium',
      );
    } finally {
      releaseSetConfig?.();
      await registry.dispose();
    }
  });

  test('triggers background warmup for remaining models after cold probe recovers from failed startup warmup', async () => {
    let openCount = 0;

    class FlakyStartupProvider extends AgentProvider {
      async describe(): Promise<ProviderCapabilities> {
        return sampleCapabilities;
      }

      async open(req: OpenSessionRequest): Promise<AgentSession> {
        openCount++;
        if (openCount === 1) {
          throw new Error('transient startup failure');
        }
        let currentModel = 'gpt-5';
        const makeOpts = (): SessionConfigOption[] => [
          {
            id: 'model',
            category: 'model',
            label: 'Model',
            currentValue: currentModel,
            options: [
              { value: 'gpt-5', label: 'GPT-5' },
              { value: 'gemini-4', label: 'Gemini 4' },
            ],
          },
          {
            id: 'effort',
            category: 'effort',
            label: 'Effort',
            currentValue: currentModel === 'gemini-4' ? 'high' : 'low',
            options: [
              { value: 'low', label: 'Low' },
              { value: 'high', label: 'High' },
            ],
          },
        ];

        return {
          binding: { branch: req.branch, tip: null },
          capabilities: sampleCapabilities,
          getConfigOptions: () => makeOpts(),
          async setConfigOption(change) {
            currentModel = change.value;
            return makeOpts();
          },
          async *prompt(): AsyncIterable<TurnEvent> {
            yield { type: 'completed' };
          },
          async cancel() {},
          async close() {},
        };
      }
    }

    const registry = new AgentProviderRegistry(undefined, { autoWarmUp: true });
    try {
      registry.register({
        id: 'copilot',
        label: 'Copilot',
        provider: new FlakyStartupProvider(),
      });
      await registry.warmUpProvider('copilot');
      expect(openCount).toBe(1);
      expect(
        registry.getCachedProviderConfigOptions('copilot'),
      ).toBeUndefined();

      // Cold probe succeeds for default and triggers background warmup for remaining models
      const defaultOpts = await registry.getProviderConfigOptions('copilot');
      expect(defaultOpts[0]?.currentValue).toBe('gpt-5');

      // Wait for triggered background warmup to finish
      await registry.warmUpProvider('copilot');

      const cachedGemini = registry.getCachedProviderConfigOptions('copilot', {
        model: 'gemini-4',
      });
      expect(
        cachedGemini?.find((o) => o.category === 'effort')?.currentValue,
      ).toBe('high');
    } finally {
      await registry.dispose();
    }
  });
});
