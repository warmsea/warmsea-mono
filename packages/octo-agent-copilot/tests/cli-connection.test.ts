import { expect, test, vi } from 'vitest';
import { join, resolve } from 'node:path';
import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { openCopilotSession } from '../src/copilot-agent-session.js';
import { sanitizeStderr, StderrRingBuffer } from '../src/cli-connection.js';
import {
  CopilotAgentProvider,
  createCopilotProviderWithLaunch,
} from '../src/provider.js';

test('discovers a native executable on an absolute PATH with spaces and inherits the host environment', async () => {
  const cwd = await mkdtemp(join(tmpdir(), 'octo path '));
  try {
    const executable = join(
      cwd,
      process.platform === 'win32' ? 'copilot.exe' : 'copilot',
    );
    await writeFile(executable, '', { mode: 0o700 });
    vi.stubEnv('PATH', cwd);
    const session = await openCopilotSession(
      { start: 'fresh', branch: 'b' },
      { cwd },
      (file, args, options) => {
        expect(file).toBe(executable);
        expect(options.env).toBeUndefined();
        expect(options.shell).toBe(false);
        return spawn(
          process.execPath,
          [
            fileURLToPath(new URL('./fixtures/peer.mjs', import.meta.url)),
            'ok',
            ...args,
          ],
          options,
        );
      },
    );
    await session.close();
  } finally {
    vi.unstubAllEnvs();
    await rm(cwd, { recursive: true, force: true });
  }
});

test('discovery and invalid resume requests never launch a CLI or request credentials', async () => {
  const p = new CopilotAgentProvider({
    cwd: process.cwd(),
    executable: resolve('missing-copilot.exe'),
  });
  expect(await p.describe()).toMatchObject({
    resume: true,
    fork: 'none',
    approvals: true,
  });
  await expect(
    p.open({ branch: 'b', start: 'resume', tip: null, resumeToken: '' }),
  ).rejects.toMatchObject({ code: 'invalid_request' });
  await expect(p.open({ branch: 'b', start: 'fresh' })).rejects.toThrow(
    /executable/i,
  );
  await expect(
    p.open({ branch: 'b', start: 'resume', tip: '1', resumeToken: 'x' }),
  ).rejects.toThrow(/executable/i);
});

test('captures bounded 4 KiB stderr ring buffer and includes sanitized diagnostics on startup crash', async () => {
  const ring = new StderrRingBuffer();
  ring.append('A'.repeat(3000));
  ring.append('B'.repeat(3000));
  const captured = ring.read();
  expect(Buffer.byteLength(captured, 'utf8')).toBe(4096);
  expect(captured.endsWith('B'.repeat(3000))).toBe(true);
  expect(captured.startsWith('A'.repeat(1096))).toBe(true);

  const cleaned = sanitizeStderr(
    '\u001b[31mfailed Authorization: Bearer tok123 ghp_abc12345 api_key=mykey\nreason\u001b[0m',
  );
  expect(cleaned).toContain('failed');
  expect(cleaned).toContain('reason');
  expect(cleaned).not.toContain('tok123');
  expect(cleaned).not.toContain('ghp_abc12345');
  expect(cleaned).not.toContain('mykey');

  const script = fileURLToPath(new URL('./fixtures/peer.mjs', import.meta.url));
  const err = await openCopilotSession(
    { start: 'fresh', branch: 'b' },
    { cwd: process.cwd(), executable: process.execPath },
    (file, args, options) =>
      spawn(file, [script, 'stderr-crash', ...args], options),
  ).catch((e: unknown) => e);
  expect(err).toMatchObject({ code: 'upstream_failure' });
  const message = String(err);
  expect(message).toContain('fatal-startup-reason');
  expect(message).not.toContain('EVICTED_HEAD_SENTINEL');
  expect(message).not.toContain('supersecret');
  expect(message).not.toContain('jwt-abc123');
  expect(message).not.toContain('ghp_0123456789abcdef');
});

test('uses per-session cwd override, falls back to provider cwd, and rejects relative request cwd', async () => {
  const root = await mkdtemp(join(tmpdir(), 'octo-copilot-cwd-'));
  const defaultCwd = join(root, 'default');
  const customCwd = join(root, 'custom');
  await mkdir(defaultCwd, { recursive: true });
  await mkdir(customCwd, { recursive: true });
  const script = fileURLToPath(new URL('./fixtures/peer.mjs', import.meta.url));
  const launchedCwds: Array<string | URL | undefined> = [];
  const provider = createCopilotProviderWithLaunch(
    { cwd: defaultCwd, executable: process.execPath },
    (file, args, options) => {
      launchedCwds.push(options.cwd);
      return spawn(file, [script, 'ok', ...args], options);
    },
  );

  try {
    const customFresh = await provider.open({
      start: 'fresh',
      branch: 'custom-fresh',
      cwd: customCwd,
    });
    await customFresh.close();

    const customResumed = await provider.open({
      start: 'resume',
      branch: 'custom-resume',
      tip: '1',
      resumeToken: 'local-agent',
      cwd: customCwd,
    });
    await customResumed.close();

    const fallbackFresh = await provider.open({
      start: 'fresh',
      branch: 'fallback-fresh',
    });
    await fallbackFresh.close();

    expect(launchedCwds).toEqual([customCwd, customCwd, defaultCwd]);

    await expect(
      provider.open({
        start: 'fresh',
        branch: 'relative-fresh',
        cwd: 'relative/dir',
      }),
    ).rejects.toMatchObject({ code: 'invalid_request' });

    await expect(
      provider.open({
        start: 'resume',
        branch: 'relative-resume',
        tip: '1',
        resumeToken: 'local-agent',
        cwd: './relative/dir',
      }),
    ).rejects.toMatchObject({ code: 'invalid_request' });

    expect(launchedCwds).toEqual([customCwd, customCwd, defaultCwd]);
  } finally {
    await provider.dispose();
    await rm(root, { recursive: true, force: true });
  }
});
