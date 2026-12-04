import { describe, expect, test } from 'vitest';
import {
  AgentProvider,
  AgentProviderNotFoundError,
  AgentProviderRegistry,
  AgentProviderUnavailableError,
  NoAgentProviderLoadedError,
  type AgentSession,
  type ProviderCapabilities,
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
});
