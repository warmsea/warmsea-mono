import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import {
  InMemoryCredentialStore,
  contentText,
  fauxAssistantMessage,
  fauxProvider,
  type FauxResponseFactory,
} from '@earendil-works/pi-ai';
import { ModelRuntime } from '@earendil-works/pi-coding-agent';
import { ProviderError, type AgentSession } from '@warmsea/octo-agent-sdk';
import { expect, test, vi } from 'vitest';
import { PiAgentProvider } from '../src/index.js';
import { createPiSession } from '../src/pi-runtime.js';
import { offline } from './fixtures/offline.js';

async function reply(
  session: AgentSession,
  turnId: string,
  parentTurnId: string | null,
  input: string,
) {
  const events = await Array.fromAsync(
    session.prompt({ turnId, parentTurnId, input }),
  );
  expect(events.pop()).toEqual({ type: 'completed' });
  return events
    .map((event) => {
      if (event.type !== 'text.delta') throw Error(`Unexpected ${event.type}`);
      return event.text;
    })
    .join('');
}

test('advertises fresh-only text sessions and rejects resume rather than starting over', async () => {
  const { options } = await offline();
  const provider = new PiAgentProvider(options);
  const capabilities = await provider.describe();
  expect(capabilities).toEqual({
    tools: false,
    approvals: false,
    resume: false,
    fork: 'none',
  });
  const session = await provider.open({ start: 'fresh', branch: 'topic' });
  try {
    expect(session.capabilities).toEqual(capabilities);
    expect(session.binding).toEqual({ branch: 'topic', tip: null });
    await expect(
      provider.open({
        start: 'resume',
        branch: 'topic',
        tip: 'prior-turn',
        resumeToken: 'prior-session',
      }),
    ).rejects.toMatchObject({ code: 'unsupported' });
  } finally {
    await session.close();
  }
});

test('each fresh branch owns its Pi transcript; slash-prefixed input stays literal', async () => {
  const { backend, options } = await offline();
  const transcript: FauxResponseFactory = ({ messages }) =>
    fauxAssistantMessage(
      JSON.stringify(
        messages.flatMap((message) =>
          message.role === 'user' || message.role === 'assistant'
            ? [[message.role, contentText(message.content)]]
            : [],
        ),
      ),
    );
  backend.setResponses([fauxAssistantMessage('noted'), transcript, transcript]);
  const provider = new PiAgentProvider(options);
  const first = await provider.open({ branch: 'a', start: 'fresh' });
  const second = await provider.open({ branch: 'b', start: 'fresh' });
  try {
    expect(await reply(first, '1', null, '/skill:local  $1')).toBe('noted');
    expect(JSON.parse(await reply(first, '2', '1', '/recall $1'))).toEqual([
      ['user', '/skill:local  $1'],
      ['assistant', 'noted'],
      ['user', '/recall $1'],
    ]);
    expect(JSON.parse(await reply(second, '3', null, 'new'))).toEqual([
      ['user', 'new'],
    ]);
  } finally {
    await Promise.all([first.close(), second.close()]);
  }
});

test('persists and resumes a Pi session across provider instances when sessionDir is configured', async () => {
  const base = resolve('.artifacts', 'provider-fixtures');
  await mkdir(base, { recursive: true });
  const dir = await mkdtemp(join(base, 'resume-'));
  const sessionDir = join(dir, 'sessions');
  try {
    const { backend, options } = await offline(dir);
    const transcript: FauxResponseFactory = ({ messages }) =>
      fauxAssistantMessage(
        JSON.stringify(
          messages.flatMap((message) =>
            message.role === 'user' || message.role === 'assistant'
              ? [[message.role, contentText(message.content)]]
              : [],
          ),
        ),
      );
    const errorReply = {
      ...fauxAssistantMessage('partial failure'),
      stopReason: 'error' as const,
      errorMessage: 'upstream error',
    };
    backend.setResponses([
      fauxAssistantMessage('noted'),
      transcript,
      errorReply,
      transcript,
    ]);

    const firstProvider = new PiAgentProvider({ ...options, sessionDir });
    expect(await firstProvider.describe()).toEqual({
      tools: false,
      approvals: false,
      resume: true,
      fork: 'none',
    });

    const first = await firstProvider.open({ start: 'fresh', branch: 'topic' });
    let token1: string | undefined;
    try {
      expect(first.capabilities.resume).toBe(true);
      expect(first.binding).toEqual({ branch: 'topic', tip: null });
      const events = await Array.fromAsync(
        first.prompt({
          turnId: '1',
          parentTurnId: null,
          input: 'remember 42',
        }),
      );
      const terminal = events.at(-1);
      expect(terminal?.type).toBe('completed');
      if (terminal?.type === 'completed') token1 = terminal.resumeToken;
      expect(token1).toBeTruthy();
      expect(first.binding).toEqual({
        branch: 'topic',
        tip: '1',
        resumeToken: token1,
      });
    } finally {
      await first.close();
    }

    const secondProvider = new PiAgentProvider({ ...options, sessionDir });
    const resumed = await secondProvider.open({
      start: 'resume',
      branch: 'topic',
      tip: '1',
      resumeToken: token1!,
    });
    let token2: string | undefined;
    try {
      expect(resumed.capabilities.resume).toBe(true);
      expect(resumed.binding).toEqual({
        branch: 'topic',
        tip: '1',
        resumeToken: token1,
      });
      const events = await Array.fromAsync(
        resumed.prompt({ turnId: '2', parentTurnId: '1', input: 'recall' }),
      );
      const terminal = events.pop();
      expect(terminal?.type).toBe('completed');
      if (terminal?.type === 'completed') token2 = terminal.resumeToken;
      expect(token2).toBeTruthy();
      expect(token2).not.toBe(token1);
      const text = events
        .flatMap((e) => (e.type === 'text.delta' ? [e.text] : []))
        .join('');
      expect(JSON.parse(text)).toEqual([
        ['user', 'remember 42'],
        ['assistant', 'noted'],
        ['user', 'recall'],
      ]);
      // A subsequent failed turn must not contaminate resuming from token2.
      const failedEvents = await Array.fromAsync(
        resumed.prompt({ turnId: '3', parentTurnId: '2', input: 'fail me' }),
      );
      expect(failedEvents.at(-1)).toMatchObject({
        type: 'failed',
        error: { code: 'upstream_failure' },
      });
    } finally {
      await resumed.close();
    }

    const recovered = await secondProvider.open({
      start: 'resume',
      branch: 'topic',
      tip: '2',
      resumeToken: token2!,
    });
    try {
      const events = await Array.fromAsync(
        recovered.prompt({
          turnId: '4',
          parentTurnId: '2',
          input: 'after recovery',
        }),
      );
      expect(events.pop()).toMatchObject({ type: 'completed' });
      const text = events
        .flatMap((e) => (e.type === 'text.delta' ? [e.text] : []))
        .join('');
      const pairs = JSON.parse(text) as [string, string][];
      expect(pairs.map(([role, body]) => [role, body])).not.toContainEqual([
        'user',
        'fail me',
      ]);
      expect(pairs.at(-1)).toEqual(['user', 'after recovery']);
      expect(pairs[0]).toEqual(['user', 'remember 42']);
    } finally {
      await recovered.close();
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('failed Pi resume never starts fresh and rejects invalid, missing, traversal, or cross-cwd tokens', async () => {
  const base = resolve('.artifacts', 'provider-fixtures');
  await mkdir(base, { recursive: true });
  const dir = await mkdtemp(join(base, 'resume-errors-'));
  const otherCwd = join(dir, 'other-cwd');
  const sessionDir = join(dir, 'sessions');
  await mkdir(otherCwd, { recursive: true });
  try {
    const { backend, options } = await offline(dir);
    expect(
      () => new PiAgentProvider({ ...options, sessionDir: 'relative/path' }),
    ).toThrow(/sessionDir/i);

    backend.setResponses([fauxAssistantMessage('stored')]);
    const provider = new PiAgentProvider({ ...options, sessionDir });
    const session = await provider.open({ start: 'fresh', branch: 'main' });
    let token: string | undefined;
    try {
      const events = await Array.fromAsync(
        session.prompt({ turnId: '1', parentTurnId: null, input: 'hi' }),
      );
      const terminal = events.at(-1);
      if (terminal?.type === 'completed') token = terminal.resumeToken;
    } finally {
      await session.close();
    }
    const [sessionId] = token!.split(':');

    for (const badToken of [
      'not-a-token',
      '../escape:leaf',
      'missing-session:deadbeef',
      `${sessionId}:missing-leaf`,
    ]) {
      await expect(
        provider.open({
          start: 'resume',
          branch: 'main',
          tip: '1',
          resumeToken: badToken,
        }),
      ).rejects.toMatchObject({ code: 'context_unavailable' });
    }

    const otherProvider = new PiAgentProvider({
      ...options,
      cwd: otherCwd,
      sessionDir,
    });
    await expect(
      otherProvider.open({
        start: 'resume',
        branch: 'main',
        tip: '1',
        resumeToken: token!,
      }),
    ).rejects.toMatchObject({ code: 'context_unavailable' });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('real Pi session ignores workspace resources and activates no tools', async () => {
  const base = resolve('.artifacts', 'provider-fixtures');
  await mkdir(base, { recursive: true });
  const cwd = await mkdtemp(join(base, 'workspace-'));
  try {
    const config = join(cwd, '.pi');
    const prompts = join(config, 'prompts');
    const skill = join(config, 'skills', 'local');
    const profile = join(cwd, 'profile');
    vi.stubEnv('PI_CODING_AGENT_DIR', profile);
    for (const dir of [prompts, skill, join(profile, 'extensions')])
      await mkdir(dir, { recursive: true });
    await writeFile(join(cwd, 'AGENTS.md'), 'TEST_CONTEXT_SENTINEL');
    await writeFile(join(prompts, 'recall.md'), 'TEST_PROMPT_SENTINEL');
    await writeFile(join(config, 'SYSTEM.md'), 'TEST_SYSTEM_SENTINEL');
    await writeFile(
      join(skill, 'SKILL.md'),
      '---\nname: local\ndescription: Fixture skill\n---\nTEST_SKILL_SENTINEL',
    );
    await writeFile(
      join(profile, 'extensions', 'local.ts'),
      'export default function local() {}',
    );
    await writeFile(
      join(config, 'settings.json'),
      JSON.stringify({
        defaultTools: ['read'],
        retry: { enabled: true },
        compaction: { enabled: true },
      }),
    );
    const { options } = await offline(cwd);
    const native = await createPiSession(options);
    try {
      expect(native.sessionManager.isPersisted()).toBe(false);
      expect(native.getActiveToolNames()).toEqual([]);
      expect(native.settingsManager.getRetryEnabled()).toBe(false);
      expect(native.settingsManager.getCompactionEnabled()).toBe(false);
      expect(native.resourceLoader.getAgentsFiles().agentsFiles).toEqual([]);
      expect(native.resourceLoader.getPrompts().prompts).toEqual([]);
      expect(native.resourceLoader.getSkills().skills).toEqual([]);
      expect(native.resourceLoader.getExtensions().extensions).toEqual([]);
      expect(native.systemPrompt).not.toContain('TEST_');
    } finally {
      native.dispose();
    }
  } finally {
    vi.unstubAllEnvs();
    await rm(cwd, { recursive: true, force: true });
  }
});

test('real Pi session supports switching offline models and thinking effort via config options', async () => {
  const backend = fauxProvider({
    provider: 'faux-config',
    tokenSize: { min: 4, max: 4 },
    models: [
      { id: 'fast', name: 'Fast Model', reasoning: false },
      { id: 'deep', name: 'Deep Model', reasoning: true },
    ],
  });
  const modelRuntime = await ModelRuntime.create({
    credentials: new InMemoryCredentialStore(),
    modelsPath: null,
    refreshOnCreate: false,
  });
  modelRuntime.registerNativeProvider(backend.provider);

  const observed: Array<{ model: string; reasoning: string | undefined }> = [];
  const capture: FauxResponseFactory = (_ctx, streamOptions, _state, model) => {
    observed.push({ model: model.id, reasoning: streamOptions?.reasoning });
    return fauxAssistantMessage(
      `${model.id}:${streamOptions?.reasoning ?? 'off'}`,
    );
  };
  backend.setResponses([capture, capture, capture]);

  const provider = new PiAgentProvider({
    cwd: process.cwd(),
    model: backend.getModel('fast')!,
    modelRuntime,
  });
  const session = await provider.open({ start: 'fresh', branch: 'config' });
  try {
    // Non-reasoning model omits effort and exposes its fixed context_window.
    const initial = session.getConfigOptions?.() ?? [];
    expect(initial.map((o) => o.id)).toEqual(['model', 'context_window']);
    expect(initial[0]).toEqual({
      id: 'model',
      category: 'model',
      label: 'Model',
      currentValue: 'faux-config/fast',
      options: [
        { value: 'faux-config/fast', label: 'Fast Model' },
        { value: 'faux-config/deep', label: 'Deep Model' },
      ],
    });
    expect(initial[1]).toMatchObject({
      id: 'context_window',
      category: 'context_window',
      label: 'Context window',
    });
    expect(initial[1]?.options).toHaveLength(1);
    expect(await reply(session, '1', null, 'first')).toBe('fast:off');

    // Switch to reasoning model: effort appears.
    const updates: ReturnType<NonNullable<AgentSession['getConfigOptions']>>[] =
      [];
    const unsub = session.onConfigOptionsChanged?.((opts) =>
      updates.push(opts),
    );
    const afterModel = await session.setConfigOption?.({
      optionId: 'model',
      value: 'faux-config/deep',
    });
    expect(afterModel?.map((o) => o.id)).toEqual([
      'model',
      'effort',
      'context_window',
    ]);
    expect(afterModel?.[0]?.currentValue).toBe('faux-config/deep');
    expect(afterModel?.[1]?.currentValue).toBe('off');
    expect(await reply(session, '2', '1', 'second')).toBe('deep:off');

    // Change effort to high and verify Pi forwards reasoning: 'high'.
    const afterEffort = await session.setConfigOption?.({
      optionId: 'effort',
      value: 'high',
    });
    expect(afterEffort?.find((o) => o.id === 'effort')?.currentValue).toBe(
      'high',
    );
    expect(await reply(session, '3', '2', 'third')).toBe('deep:high');

    expect(observed).toEqual([
      { model: 'fast', reasoning: undefined },
      { model: 'deep', reasoning: undefined },
      { model: 'deep', reasoning: 'high' },
    ]);
    expect(updates).toHaveLength(2);
    unsub?.();
  } finally {
    await session.close();
  }
});

test('fresh open preserves ProviderError instead of swallowing it as upstream_failure', async () => {
  const { options } = await offline();
  vi.spyOn(options.modelRuntime, 'getAvailable').mockRejectedValueOnce(
    new Error('refresh failed'),
  );
  vi.spyOn(options.modelRuntime, 'getAvailableSnapshot').mockImplementationOnce(
    () => {
      throw new ProviderError('auth_required', 'Missing provider credentials');
    },
  );
  const provider = new PiAgentProvider(options);
  await expect(
    provider.open({ start: 'fresh', branch: 'auth-fail' }),
  ).rejects.toMatchObject({
    code: 'auth_required',
    message: 'Missing provider credentials',
  });
});

test('uses per-session cwd override, falls back to provider cwd, and rejects relative request cwd', async () => {
  const base = resolve('.artifacts', 'provider-fixtures');
  await mkdir(base, { recursive: true });
  const dir = await mkdtemp(join(base, 'per-session-cwd-'));
  const defaultCwd = join(dir, 'default-cwd');
  const customCwd = join(dir, 'custom-cwd');
  const sessionDir = join(dir, 'sessions');
  await mkdir(defaultCwd, { recursive: true });
  await mkdir(customCwd, { recursive: true });
  try {
    const { backend, options } = await offline(defaultCwd);
    backend.setResponses([
      fauxAssistantMessage('from-custom'),
      fauxAssistantMessage('resumed-custom'),
      fauxAssistantMessage('from-default'),
      fauxAssistantMessage('resumed-default'),
    ]);
    const provider = new PiAgentProvider({ ...options, sessionDir });

    // Invalid relative cwd is rejected on both fresh and resume.
    await expect(
      provider.open({
        start: 'fresh',
        branch: 'bad-fresh',
        cwd: 'relative/path',
      }),
    ).rejects.toMatchObject({ code: 'invalid_request' });
    await expect(
      provider.open({
        start: 'resume',
        branch: 'bad-resume',
        tip: '1',
        resumeToken: 'sess:leaf',
        cwd: './relative/path',
      }),
    ).rejects.toMatchObject({ code: 'invalid_request' });

    // Custom cwd scopes the created Pi session to customCwd, not defaultCwd.
    const customSession = await provider.open({
      start: 'fresh',
      branch: 'custom',
      cwd: customCwd,
    });
    let customToken: string | undefined;
    try {
      const events = await Array.fromAsync(
        customSession.prompt({ turnId: '1', parentTurnId: null, input: 'hi' }),
      );
      const terminal = events.at(-1);
      if (terminal?.type === 'completed') customToken = terminal.resumeToken;
      expect(customToken).toBeTruthy();
    } finally {
      await customSession.close();
    }

    // Resuming without cwd (falls back to defaultCwd) fails because session belongs to customCwd.
    await expect(
      provider.open({
        start: 'resume',
        branch: 'custom',
        tip: '1',
        resumeToken: customToken!,
      }),
    ).rejects.toMatchObject({ code: 'context_unavailable' });

    // Resuming with matching customCwd succeeds.
    const resumedCustom = await provider.open({
      start: 'resume',
      branch: 'custom',
      tip: '1',
      resumeToken: customToken!,
      cwd: customCwd,
    });
    try {
      const events = await Array.fromAsync(
        resumedCustom.prompt({
          turnId: '2',
          parentTurnId: '1',
          input: 'again',
        }),
      );
      expect(events.at(-1)).toMatchObject({ type: 'completed' });
    } finally {
      await resumedCustom.close();
    }

    // Omitting cwd falls back to defaultCwd.
    const defaultSession = await provider.open({
      start: 'fresh',
      branch: 'default',
    });
    let defaultToken: string | undefined;
    try {
      const events = await Array.fromAsync(
        defaultSession.prompt({
          turnId: '1',
          parentTurnId: null,
          input: 'hello',
        }),
      );
      const terminal = events.at(-1);
      if (terminal?.type === 'completed') defaultToken = terminal.resumeToken;
      expect(defaultToken).toBeTruthy();
    } finally {
      await defaultSession.close();
    }

    const resumedDefault = await provider.open({
      start: 'resume',
      branch: 'default',
      tip: '1',
      resumeToken: defaultToken!,
    });
    try {
      const events = await Array.fromAsync(
        resumedDefault.prompt({
          turnId: '2',
          parentTurnId: '1',
          input: 'follow-up',
        }),
      );
      expect(events.at(-1)).toMatchObject({ type: 'completed' });
    } finally {
      await resumedDefault.close();
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
