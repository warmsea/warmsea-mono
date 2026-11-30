import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import {
  contentText,
  fauxAssistantMessage,
  type FauxResponseFactory,
} from '@earendil-works/pi-ai';
import type { AgentSession } from '@warmsea/octo-agent-sdk';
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
