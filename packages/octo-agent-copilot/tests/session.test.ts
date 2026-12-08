import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { test, expect } from 'vitest';
import {
  ProviderError,
  type OpenSessionRequest,
  type TurnEvent,
} from '@warmsea/octo-agent-sdk';
import { openCopilotSession } from '../src/copilot-agent-session.js';
import { Permissions } from '../src/permissions.js';
function open(
  scenario = 'ok',
  request: OpenSessionRequest = { start: 'fresh', branch: 'branch' },
) {
  const script = fileURLToPath(new URL('./fixtures/peer.mjs', import.meta.url));
  return openCopilotSession(
    request,
    { cwd: process.cwd(), executable: process.execPath },
    (file, args, options) => spawn(file, [script, scenario, ...args], options),
  );
}
test('concurrent and stale prompts never start another turn', async () => {
  const s = await open();
  try {
    const request = { turnId: '1', parentTurnId: null, input: 'wait' };
    for await (const e of s.prompt(request)) {
      if (e.type === 'text.delta') {
        await expect(
          s
            .prompt({ ...request, turnId: '2' })
            [Symbol.asyncIterator]()
            .next(),
        ).rejects.toMatchObject({ code: 'conflict' });
        await s.cancel('1');
      }
    }
  } finally {
    await s.close();
  }
  const fresh = await open();
  try {
    await expect(
      fresh
        .prompt({ turnId: '2', parentTurnId: '1', input: 'stale' })
        [Symbol.asyncIterator]()
        .next(),
    ).rejects.toMatchObject({ code: 'conflict' });
  } finally {
    await fresh.close();
  }
});
test('ambiguous permission choices never reach a decision maker', async () => {
  const option = {
    optionId: 'first',
    name: 'Allow',
    kind: 'allow_once',
  } as const;
  const result = await new Permissions().request(
    {
      sessionId: 's',
      toolCall: { toolCallId: 'read', rawInput: { path: 'example.txt' } },
      options: [option, { ...option, optionId: 'second' }],
    },
    () => {
      throw Error('Unexpected approval');
    },
  );
  expect(result).toEqual({ outcome: { outcome: 'cancelled' } });
});
test('two prompts share an ACP session and forward the exact single-use approval option', async () => {
  const s = await open();
  try {
    const events: TurnEvent[] = [];
    for await (const e of s.prompt({
      input: 'approval',
      turnId: '1',
      parentTurnId: null,
    })) {
      events.push(e);
      if (e.type === 'approval.requested') {
        expect(e.action).toContain('example.txt');
        const choice = e.choices.find((v) => v.includes('allow_once'))!;
        await s.decide!({ turnId: '1', requestId: e.requestId, choice });
        await s.decide!({ turnId: '1', requestId: e.requestId, choice });
        await expect(
          s.decide!({
            turnId: '1',
            requestId: e.requestId,
            choice: e.choices[1],
          }),
        ).rejects.toMatchObject({ code: 'conflict' });
      }
    }
    expect(events.map((e) => e.type)).toEqual([
      'text.delta',
      'tool.updated',
      'approval.requested',
      'completed',
    ]);
    expect(s.binding).toEqual({
      branch: 'branch',
      tip: '1',
      resumeToken: 'local-agent',
    });
    const result = [];
    for await (const e of s.prompt({
      input: 'again',
      turnId: '2',
      parentTurnId: '1',
    }))
      result.push(e);
    expect(result).toEqual([
      { type: 'text.delta', text: 'again' },
      { type: 'completed', resumeToken: 'local-agent' },
    ]);
  } finally {
    await s.close();
  }
});

test.each(['ok', 'load-only'])(
  'resumes an ACP session via %s without leaking replayed history',
  async (scenario) => {
    const first = await open(scenario);
    let token: string | undefined;
    try {
      expect(first.capabilities.resume).toBe(true);
      expect(first.binding).toEqual({ branch: 'branch', tip: null });
      for await (const e of first.prompt({
        input: 'hello',
        turnId: '1',
        parentTurnId: null,
      })) {
        if (e.type === 'completed') token = e.resumeToken;
      }
      expect(token).toBe('local-agent');
      expect(first.binding).toEqual({
        branch: 'branch',
        tip: '1',
        resumeToken: 'local-agent',
      });
    } finally {
      await first.close();
    }
    const resumed = await open(scenario, {
      start: 'resume',
      branch: 'branch',
      tip: '1',
      resumeToken: token!,
    });
    try {
      expect(resumed.capabilities.resume).toBe(true);
      expect(resumed.binding).toEqual({
        branch: 'branch',
        tip: '1',
        resumeToken: 'local-agent',
      });
      const events = [];
      for await (const e of resumed.prompt({
        input: 'continued',
        turnId: '2',
        parentTurnId: '1',
      }))
        events.push(e);
      expect(events).toEqual([
        { type: 'text.delta', text: 'continued' },
        { type: 'completed', resumeToken: 'local-agent' },
      ]);
      expect(resumed.binding.tip).toBe('2');
    } finally {
      await resumed.close();
    }
  },
);

test('failed resume never starts fresh and non-resumable CLI reports resume: false', async () => {
  await expect(
    open('ok', {
      start: 'resume',
      branch: 'branch',
      tip: '1',
      resumeToken: 'missing-session',
    }),
  ).rejects.toMatchObject({ code: 'context_unavailable' });

  await expect(
    open('no-resume', {
      start: 'resume',
      branch: 'branch',
      tip: '1',
      resumeToken: 'local-agent',
    }),
  ).rejects.toMatchObject({ code: 'unsupported' });

  const authError = await open('resume-auth', {
    start: 'resume',
    branch: 'branch',
    tip: '1',
    resumeToken: 'local-agent',
  }).catch((error: unknown) => error);
  expect(authError).toBeInstanceOf(ProviderError);
  expect(authError).toMatchObject({ code: 'auth_required' });
  expect(String(authError)).not.toContain('placeholder');

  const nonResumable = await open('no-resume');
  try {
    expect(nonResumable.capabilities.resume).toBe(false);
    expect(nonResumable.binding).toEqual({ branch: 'branch', tip: null });
    const events = [];
    for await (const e of nonResumable.prompt({
      input: 'hi',
      turnId: '1',
      parentTurnId: null,
    }))
      events.push(e);
    expect(events).toEqual([
      { type: 'text.delta', text: 'hi' },
      { type: 'completed' },
    ]);
  } finally {
    await nonResumable.close();
  }
});
test.each([
  ['auth', 'auth_required'],
  ['incompatible', 'unsupported'],
])('sanitizes %s startup failure', async (scenario, code) => {
  const e = await open(scenario).catch((error: unknown) => error);
  expect(e).toBeInstanceOf(ProviderError);
  expect(e).toMatchObject({ code });
  expect(String(e)).not.toContain('placeholder');
  if (code === 'auth_required') expect(String(e)).toMatch(/copilot login/);
});
test.each([
  ['wait', 'cancelled'],
  ['limit', 'failed'],
  ['loss', 'failed'],
  ['malformed', 'failed'],
  ['stalled', 'failed'],
])('does not report normal completion for %s', async (input, type) => {
  const s = await open(input === 'stalled' ? 'stalled' : 'ok');
  const events = [];
  try {
    for await (const e of s.prompt({
      input: input === 'stalled' ? 'wait' : input,
      turnId: 'x',
      parentTurnId: null,
    })) {
      events.push(e);
      if ((input === 'wait' || input === 'stalled') && e.type === 'text.delta')
        await s.cancel('x');
    }
    expect(events.at(-1)?.type).toBe(type);
    if (['loss', 'stalled', 'malformed'].includes(input))
      expect(events.at(-1)).toMatchObject({
        error: { code: 'outcome_unknown' },
      });
    expect(s.binding.tip).toBeNull();
  } finally {
    await s.close();
  }
});
test('connection loss clears a pending permission without authorizing or resubmitting', async () => {
  const s = await open();
  const loss = new AbortController();
  try {
    const events = [];
    for await (const e of s.prompt(
      { input: 'approval', turnId: 't', parentTurnId: null },
      loss.signal,
    )) {
      events.push(e);
      if (e.type === 'approval.requested') {
        await expect(
          s.decide!({
            turnId: 'other',
            requestId: e.requestId,
            choice: e.choices[0],
          }),
        ).rejects.toMatchObject({ code: 'conflict' });
        loss.abort();
      }
    }
    expect(events.at(-1)).toMatchObject({
      type: 'failed',
      error: { code: 'outcome_unknown' },
    });
  } finally {
    await s.close();
  }
});

test('maps initial configOptions from session/new and session/resume, flattening groups and filtering unrelated options', async () => {
  const expectedInitial = [
    {
      id: 'model',
      category: 'model',
      label: 'Model',
      currentValue: 'gpt-5',
      options: [
        { value: 'gpt-5', label: 'GPT-5', description: 'Deep reasoning' },
        { value: 'o4-mini', label: 'o4-mini' },
        { value: 'gpt-4.1', label: 'GPT-4.1' },
      ],
    },
    {
      id: 'reasoning_effort',
      category: 'effort',
      label: 'Reasoning effort',
      currentValue: 'medium',
      options: [
        { value: 'low', label: 'Low' },
        { value: 'medium', label: 'Medium' },
        { value: 'high', label: 'High' },
      ],
    },
    {
      id: 'context_window',
      category: 'context_window',
      label: 'Context window',
      currentValue: '200k',
      options: [
        { value: '200k', label: '200K', description: 'Standard context' },
        { value: '1m', label: '1M', description: 'Extended context' },
      ],
    },
  ];
  const fresh = await open('config');
  try {
    const options = fresh.getConfigOptions!();
    expect(options).toEqual(expectedInitial);
    // Verify defensive copy
    options[0].currentValue = 'mutated';
    options[0].options[0].label = 'mutated';
    expect(fresh.getConfigOptions!()).toEqual(expectedInitial);
  } finally {
    await fresh.close();
  }

  const resumed = await open('config', {
    start: 'resume',
    branch: 'branch',
    tip: '1',
    resumeToken: 'local-agent',
  });
  try {
    expect(resumed.getConfigOptions!()).toEqual(expectedInitial);
  } finally {
    await resumed.close();
  }

  const fallback = await open('config-fallback');
  try {
    expect(fallback.getConfigOptions!().map((o) => [o.id, o.category])).toEqual(
      [
        ['model', 'model'],
        ['effort', 'effort'],
        ['context_tier', 'context_window'],
      ],
    );
  } finally {
    await fallback.close();
  }

  const deferred = await open('config-deferred-context');
  try {
    expect(deferred.getConfigOptions!()).toContainEqual({
      id: 'contextTier',
      category: 'context_window',
      label: 'Context Size',
      currentValue: 'default',
      options: [
        { value: 'default', label: '272K' },
        { value: 'long_context', label: '1.1M' },
      ],
    });
  } finally {
    await deferred.close();
  }
});

test('setConfigOption updates dependent options, notifies listeners, and works mid-turn', async () => {
  const s = await open('config');
  try {
    const snapshots: Array<ReturnType<NonNullable<typeof s.getConfigOptions>>> =
      [];
    const unsub = s.onConfigOptionsChanged!((opts) => snapshots.push(opts));

    const afterFast = await s.setConfigOption!({
      optionId: 'model',
      value: 'gpt-4.1',
    });
    expect(afterFast.map((o) => [o.id, o.currentValue])).toEqual([
      ['model', 'gpt-4.1'],
    ]);
    expect(s.getConfigOptions!()).toEqual(afterFast);
    expect(snapshots).toHaveLength(1);
    expect(snapshots[0]).toEqual(afterFast);

    const afterRestored = await s.setConfigOption!({
      optionId: 'model',
      value: 'gpt-5',
    });
    expect(afterRestored.map((o) => o.id)).toEqual([
      'model',
      'reasoning_effort',
      'context_window',
    ]);

    // Allowed mid-turn while prompt is streaming
    let updatedMidTurn = false;
    for await (const e of s.prompt({
      turnId: '1',
      parentTurnId: null,
      input: 'wait',
    })) {
      if (e.type === 'text.delta') {
        const mid = await s.setConfigOption!({
          optionId: 'reasoning_effort',
          value: 'high',
        });
        expect(mid.find((o) => o.id === 'reasoning_effort')?.currentValue).toBe(
          'high',
        );
        updatedMidTurn = true;
        await s.cancel('1');
      }
    }
    expect(updatedMidTurn).toBe(true);

    unsub();
    unsub(); // idempotent
  } finally {
    await s.close();
  }
});

test('handles in-turn and out-of-turn config_option_update notifications', async () => {
  const s = await open('config');
  try {
    const received: Array<ReturnType<NonNullable<typeof s.getConfigOptions>>> =
      [];
    let resolveOutOfTurn: (() => void) | undefined;
    const outOfTurnReceived = new Promise<void>((resolve) => {
      resolveOutOfTurn = resolve;
    });
    const unsub = s.onConfigOptionsChanged!((opts) => {
      received.push(opts);
      if (opts.find((o) => o.id === 'context_window')?.currentValue === '1m') {
        resolveOutOfTurn?.();
      }
    });

    const events: TurnEvent[] = [];
    for await (const e of s.prompt({
      turnId: '1',
      parentTurnId: null,
      input: 'config-push',
    })) {
      events.push(e);
    }
    expect(events.at(-1)?.type).toBe('completed');
    // In-turn update arrived; other-session update was ignored
    expect(received.length).toBeGreaterThanOrEqual(1);
    expect(
      received[0].find((o) => o.id === 'reasoning_effort')?.currentValue,
    ).toBe('high');

    await outOfTurnReceived;
    expect(
      s.getConfigOptions!().find((o) => o.id === 'context_window')
        ?.currentValue,
    ).toBe('1m');
    unsub();
  } finally {
    await s.close();
  }
});

test('setConfigOption validates requests and maps ACP errors safely', async () => {
  const s = await open('config-error');
  try {
    await expect(
      s.setConfigOption!({ optionId: 'unknown', value: 'x' }),
    ).rejects.toMatchObject({ code: 'invalid_request' });

    await expect(
      s.setConfigOption!({ optionId: 'model', value: 'not-a-choice' }),
    ).rejects.toMatchObject({ code: 'invalid_request' });

    await expect(
      s.setConfigOption!({ optionId: 'model', value: 'gpt-4.1' }),
    ).rejects.toMatchObject({ code: 'unsupported' });

    const authErr = await s.setConfigOption!({
      optionId: 'model',
      value: 'o4-mini',
    }).catch((error: unknown) => error);
    expect(authErr).toBeInstanceOf(ProviderError);
    expect(authErr).toMatchObject({ code: 'auth_required' });
    expect(String(authErr)).not.toContain('placeholder');
  } finally {
    await s.close();
  }

  await expect(
    s.setConfigOption!({ optionId: 'model', value: 'gpt-5' }),
  ).rejects.toMatchObject({ code: 'invalid_request' });
});

test('coalesces >256 consecutive text.delta chunks while enforcing the 1 MiB byte cap', async () => {
  const s = await open();
  try {
    const it = s
      .prompt({ turnId: '1', parentTurnId: null, input: 'burst' })
      [Symbol.asyncIterator]();
    const first = await it.next();
    expect(first.done).toBe(false);
    // Pause briefly so the remaining burst chunks queue before draining.
    await new Promise((resolve) => setTimeout(resolve, 30));
    const events: TurnEvent[] = [first.value];
    for (;;) {
      const next = await it.next();
      if (next.done) break;
      events.push(next.value);
    }
    expect(events.at(-1)).toEqual({
      type: 'completed',
      resumeToken: 'local-agent',
    });
    const combined = events
      .flatMap((e) => (e.type === 'text.delta' ? [e.text] : []))
      .join('');
    expect(combined).toBe('a'.repeat(400));
    expect(events.length).toBeLessThan(100);
  } finally {
    await s.close();
  }

  const overflowing = await open();
  try {
    const it = overflowing
      .prompt({ turnId: '1', parentTurnId: null, input: 'overflow-bytes' })
      [Symbol.asyncIterator]();
    const first = await it.next();
    expect(first.done).toBe(false);
    await new Promise((resolve) => setTimeout(resolve, 50));
    const events: TurnEvent[] = [first.value];
    for (;;) {
      const next = await it.next();
      if (next.done) break;
      events.push(next.value);
    }
    expect(events.at(-1)).toMatchObject({
      type: 'failed',
      error: {
        code: 'outcome_unknown',
        message: 'Copilot event buffer exceeded',
      },
    });
  } finally {
    await overflowing.close();
  }
});
