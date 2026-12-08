// Offline ACP peer. The parent chooses a fixed scenario, never a shell command.
import { createInterface } from 'node:readline';
import assert from 'node:assert/strict';
const [scenario, ...args] = process.argv.slice(2);
assert.deepEqual(args, ['--acp', '--stdio']);
const write = (msg) =>
  process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...msg }) + '\n');
const reply = (id, result) => write({ id, result });
const sessionId = 'local-agent';
const update = (data, targetSessionId = sessionId) =>
  write({
    method: 'session/update',
    params: { sessionId: targetSessionId, update: data },
  });
const baseConfigOptions = () => [
  {
    id: 'model',
    name: 'Model',
    category: 'model',
    type: 'select',
    currentValue: 'gpt-5',
    options: [
      {
        group: 'reasoning',
        name: 'Reasoning',
        options: [
          { value: 'gpt-5', name: 'GPT-5', description: 'Deep reasoning' },
          { value: 'o4-mini', name: 'o4-mini' },
        ],
      },
      {
        group: 'fast',
        name: 'Fast',
        options: [{ value: 'gpt-4.1', name: 'GPT-4.1' }],
      },
    ],
  },
  {
    id: 'reasoning_effort',
    name: 'Reasoning effort',
    category: 'thought_level',
    type: 'select',
    currentValue: 'medium',
    options: [
      { value: 'low', name: 'Low' },
      { value: 'medium', name: 'Medium' },
      { value: 'high', name: 'High' },
    ],
  },
  {
    id: 'context_window',
    name: 'Context window',
    category: 'model_config',
    type: 'select',
    currentValue: '200k',
    options: [
      { value: '200k', name: '200K', description: 'Standard context' },
      { value: '1m', name: '1M', description: 'Extended context' },
    ],
  },
  {
    id: 'mode',
    name: 'Mode',
    category: 'mode',
    type: 'select',
    currentValue: 'ask',
    options: [
      { value: 'ask', name: 'Ask' },
      { value: 'edit', name: 'Edit' },
    ],
  },
  {
    id: 'speed',
    name: 'Speed',
    category: 'model_config',
    type: 'select',
    currentValue: 'normal',
    options: [
      { value: 'normal', name: 'Normal' },
      { value: 'fast', name: 'Fast' },
    ],
  },
  {
    id: 'copilot_fusion',
    name: 'Copilot Fusion',
    category: '_copilot_fusion',
    type: 'boolean',
    currentValue: true,
  },
  {
    id: 'empty_model',
    name: 'Empty',
    category: 'model',
    type: 'select',
    currentValue: 'x',
    options: [],
  },
];
const fallbackConfigOptions = () => [
  {
    id: 'model',
    name: 'Model',
    type: 'select',
    currentValue: 'gpt-5',
    options: [{ value: 'gpt-5', name: 'GPT-5' }],
  },
  {
    id: 'effort',
    name: 'Effort',
    type: 'select',
    currentValue: 'low',
    options: [
      { value: 'low', name: 'Low' },
      { value: 'high', name: 'High' },
    ],
  },
  {
    id: 'context_tier',
    name: 'Tier',
    type: 'select',
    currentValue: 'default',
    options: [
      { value: 'default', name: 'Default' },
      { value: 'long', name: 'Long' },
    ],
  },
];
const deferredContextInitialOptions = () => [
  {
    id: 'model',
    name: 'Model',
    category: 'model',
    type: 'select',
    currentValue: 'gpt-5',
    options: [
      { value: 'gpt-5', name: 'GPT-5' },
      { value: 'gpt-4.1', name: 'GPT-4.1' },
    ],
  },
  {
    id: 'reasoning_effort',
    name: 'Reasoning Effort',
    category: 'thought_level',
    type: 'select',
    currentValue: 'medium',
    options: [
      { value: 'low', name: 'low' },
      { value: 'medium', name: 'medium' },
    ],
  },
];
const deferredContextHydratedOptions = () => [
  ...deferredContextInitialOptions(),
  {
    id: 'contextTier',
    name: 'Context Size',
    type: 'select',
    currentValue: 'default',
    options: [
      { value: 'default', name: '272K' },
      { value: 'long_context', name: '1.1M' },
    ],
  },
];
let currentConfigOptions =
  scenario === 'config-fallback'
    ? fallbackConfigOptions()
    : scenario === 'config-deferred-context'
      ? deferredContextInitialOptions()
      : scenario.startsWith('config')
        ? baseConfigOptions()
        : undefined;
let promptId;
for await (const line of createInterface({ input: process.stdin })) {
  const m = JSON.parse(line);
  if (m.method === 'initialize') {
    assert.deepEqual(m.params.clientCapabilities, {});
    if (scenario === 'stderr-crash') {
      process.stderr.write('EVICTED_HEAD_SENTINEL ' + 'x'.repeat(5000) + '\n');
      process.stderr.write(
        '\u001b[31mError: token=supersecret Bearer jwt-abc123 ghp_0123456789abcdef fatal-startup-reason\u001b[0m\n',
      );
      process.exit(1);
    }
    const agentCapabilities =
      scenario === 'no-resume'
        ? {}
        : scenario === 'load-only'
          ? { loadSession: true }
          : { loadSession: true, sessionCapabilities: { resume: {} } };
    reply(m.id, {
      protocolVersion:
        scenario === 'incompatible' ? 999 : m.params.protocolVersion,
      agentCapabilities,
      authMethods: [],
    });
  } else if (m.method === 'session/new') {
    assert.deepEqual(m.params.mcpServers, []);
    assert.equal(m.params.cwd, process.cwd());
    if (scenario === 'auth')
      write({
        id: m.id,
        error: { code: -32000, message: 'sensitive-credential-placeholder' },
      });
    else
      reply(m.id, {
        sessionId,
        ...(currentConfigOptions
          ? { configOptions: currentConfigOptions }
          : {}),
      });
  } else if (m.method === 'session/resume' || m.method === 'session/load') {
    assert.deepEqual(m.params.mcpServers, []);
    assert.equal(m.params.cwd, process.cwd());
    if (scenario === 'resume-auth')
      write({
        id: m.id,
        error: { code: -32000, message: 'sensitive-credential-placeholder' },
      });
    else if (m.params.sessionId !== sessionId)
      write({
        id: m.id,
        error: { code: -32002, message: 'Session not found' },
      });
    else {
      if (m.method === 'session/load') {
        update({
          sessionUpdate: 'agent_message_chunk',
          content: { type: 'text', text: 'replayed-history' },
        });
      }
      reply(
        m.id,
        currentConfigOptions ? { configOptions: currentConfigOptions } : {},
      );
    }
  } else if (m.method === 'session/set_config_option') {
    assert.equal(m.params.sessionId, sessionId);
    if (scenario === 'config-error') {
      if (m.params.value === 'gpt-4.1') {
        write({
          id: m.id,
          error: { code: -32601, message: 'Method not found' },
        });
      } else {
        write({
          id: m.id,
          error: { code: -32000, message: 'sensitive-credential-placeholder' },
        });
      }
      continue;
    }
    if (
      scenario === 'config-deferred-context' &&
      m.params.configId === 'model' &&
      m.params.value === 'gpt-5'
    ) {
      currentConfigOptions = deferredContextHydratedOptions();
    } else if (m.params.configId === 'model' && m.params.value === 'gpt-4.1') {
      currentConfigOptions = baseConfigOptions()
        .filter((o) => o.id !== 'reasoning_effort' && o.id !== 'context_window')
        .map((o) => (o.id === 'model' ? { ...o, currentValue: 'gpt-4.1' } : o));
    } else if (m.params.configId === 'model' && m.params.value === 'gpt-5') {
      currentConfigOptions = baseConfigOptions();
    } else {
      currentConfigOptions = (currentConfigOptions ?? []).map((o) =>
        o.id === m.params.configId ? { ...o, currentValue: m.params.value } : o,
      );
    }
    reply(m.id, { configOptions: currentConfigOptions });
  } else if (m.method === 'session/prompt') {
    assert.equal(m.params.sessionId, sessionId);
    assert.equal(m.params.prompt.length, 1);
    promptId = m.id;
    const text = m.params.prompt[0].text;
    if (text === 'burst') {
      for (let i = 0; i < 400; i++) {
        update({
          sessionUpdate: 'agent_message_chunk',
          content: { type: 'text', text: 'a' },
        });
      }
      reply(m.id, { stopReason: 'end_turn' });
      continue;
    }
    if (text === 'overflow-bytes') {
      const chunk = 'z'.repeat(64 * 1024);
      for (let i = 0; i < 20; i++) {
        update({
          sessionUpdate: 'agent_message_chunk',
          content: { type: 'text', text: chunk },
        });
      }
      reply(m.id, { stopReason: 'end_turn' });
      continue;
    }
    update({
      sessionUpdate: 'agent_message_chunk',
      content: { type: 'text', text },
    });
    if (text === 'loss') process.exit(7);
    if (text === 'wait') continue;
    if (text === 'config-push') {
      currentConfigOptions = (currentConfigOptions ?? []).map((o) =>
        o.id === 'reasoning_effort' ? { ...o, currentValue: 'high' } : o,
      );
      update({
        sessionUpdate: 'config_option_update',
        configOptions: currentConfigOptions,
      });
      update(
        {
          sessionUpdate: 'config_option_update',
          configOptions: [],
        },
        'other-session',
      );
      reply(m.id, { stopReason: 'end_turn' });
      setTimeout(() => {
        currentConfigOptions = (currentConfigOptions ?? []).map((o) =>
          o.id === 'context_window' ? { ...o, currentValue: '1m' } : o,
        );
        update({
          sessionUpdate: 'config_option_update',
          configOptions: currentConfigOptions,
        });
      }, 20);
      continue;
    }
    if (text === 'malformed') {
      reply(m.id, null);
      continue;
    }
    if (text === 'approval') {
      update({
        sessionUpdate: 'tool_call',
        toolCallId: 'read',
        title: 'Read config',
        rawInput: { path: 'example.txt' },
        status: 'pending',
      });
      write({
        id: 99,
        method: 'session/request_permission',
        params: {
          sessionId,
          toolCall: { toolCallId: 'read', title: 'Read config' },
          options: [
            { optionId: 'x', name: 'Allow', kind: 'allow_once' },
            { optionId: 'y', name: 'Allow', kind: 'allow_always' },
          ],
        },
      });
    } else
      reply(m.id, { stopReason: text === 'limit' ? 'max_tokens' : 'end_turn' });
  } else if (m.id === 99) {
    if (m.result.outcome.outcome === 'selected') {
      assert.equal(m.result.outcome.optionId, 'x');
      reply(promptId, { stopReason: 'end_turn' });
    }
  } else if (m.method === 'session/cancel' && scenario !== 'stalled')
    reply(promptId, { stopReason: 'cancelled' });
}
