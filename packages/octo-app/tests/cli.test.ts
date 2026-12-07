import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  CliError,
  formatHelp,
  formatStartupError,
  parseCliArgs,
  readPackageVersion,
} from '../src/cli-args.js';
import { runCli } from '../src/cli.js';
import {
  findExecutableOnPath,
  formatDoctorReport,
  runDoctor,
} from '../src/doctor.js';

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('parseCliArgs', () => {
  it('parses --host, --port, and --data-dir and overrides env vars', () => {
    const cwd = makeTempDir('octo-cli-cwd-');
    const parsed = parseCliArgs(
      ['--host', 'localhost', '--port', '4123', '--data-dir', './custom-data'],
      {
        OCTO_HOST: '::1',
        OCTO_PORT: '9999',
        OCTO_DATA_DIR: '/should/not/be/used',
      },
      cwd,
    );

    expect(parsed).toEqual({
      command: 'serve',
      host: 'localhost',
      port: 4123,
      dataDir: resolve(cwd, './custom-data'),
    });
  });

  it('falls back to OCTO_HOST, OCTO_PORT, and OCTO_DATA_DIR when flags are omitted', () => {
    const cwd = makeTempDir('octo-cli-env-');
    const parsed = parseCliArgs(
      [],
      {
        OCTO_HOST: '::1',
        OCTO_PORT: '3800',
        OCTO_DATA_DIR: 'env-data',
      },
      cwd,
    );

    expect(parsed).toEqual({
      command: 'serve',
      host: '::1',
      port: 3800,
      dataDir: resolve(cwd, 'env-data'),
    });
  });

  it('handles --help/-h, --version/-v, and doctor subcommand', () => {
    expect(parseCliArgs(['--help'], {})).toEqual({
      command: 'help',
      topic: 'main',
    });
    expect(parseCliArgs(['-h'], {})).toEqual({
      command: 'help',
      topic: 'main',
    });
    expect(parseCliArgs(['doctor', '--help'], {})).toEqual({
      command: 'help',
      topic: 'doctor',
    });
    expect(parseCliArgs(['--version'], {})).toEqual({ command: 'version' });
    expect(parseCliArgs(['-v'], {})).toEqual({ command: 'version' });

    const dir = makeTempDir('octo-cli-doc-');
    expect(parseCliArgs(['doctor', '--data-dir', dir], {})).toEqual({
      command: 'doctor',
      dataDir: dir,
    });
  });

  it('rejects invalid host, port, empty data-dir, unknown flags, and unknown commands', () => {
    expect(() => parseCliArgs(['--host', '0.0.0.0'], {})).toThrow(CliError);
    expect(() => parseCliArgs([], { OCTO_HOST: '0.0.0.0' })).toThrow(CliError);
    expect(() => parseCliArgs(['--port', '70000'], {})).toThrow(CliError);
    expect(() => parseCliArgs(['--port', '3000abc'], {})).toThrow(CliError);
    expect(() => parseCliArgs([], { OCTO_PORT: '-1' })).toThrow(CliError);
    expect(() => parseCliArgs(['--data-dir', '   '], {})).toThrow(CliError);
    expect(() => parseCliArgs(['--unknown-flag'], {})).toThrow(CliError);
    expect(() => parseCliArgs(['start'], {})).toThrow(CliError);
    expect(() => parseCliArgs(['doctor', '--port', '3789'], {})).toThrow(
      CliError,
    );
  });
});

describe('formatStartupError', () => {
  it('formats CliError with hint', () => {
    const text = formatStartupError(
      new CliError('Bad flag', 'Run "octo --help" for usage.'),
    );
    expect(text).toContain('Error: Bad flag');
    expect(text).toContain('Run "octo --help" for usage.');
  });

  it('formats EADDRINUSE with host/port guidance', () => {
    const err = Object.assign(new Error('listen EADDRINUSE'), {
      code: 'EADDRINUSE',
    });
    const text = formatStartupError(err, { host: '127.0.0.1', port: 3789 });
    expect(text).toContain('Address already in use (127.0.0.1:3789)');
    expect(text).toContain('--port');
  });

  it('formats malformed JSON and ZodError with config.json path', () => {
    const dataDir = '/tmp/octo-test';
    let syntaxError: unknown;
    try {
      JSON.parse('{ invalid');
    } catch (e) {
      syntaxError = e;
    }
    const syntaxText = formatStartupError(syntaxError, { dataDir });
    expect(syntaxText).toContain('config.json');
    expect(syntaxText).toContain('valid JSON');

    const schema = z.object({ port: z.number().int() });
    const parsed = schema.safeParse({ port: 'abc' });
    expect(parsed.success).toBe(false);
    if (!parsed.success) {
      const zodText = formatStartupError(parsed.error, { dataDir });
      expect(zodText).toContain('Invalid configuration');
      expect(zodText).toContain('port');
    }
  });
});

describe('runDoctor', () => {
  it('runs read-only when dataDir and config.json do not exist', () => {
    const base = makeTempDir('octo-doctor-missing-');
    const missingDataDir = join(base, 'does-not-exist');
    const piHome = makeTempDir('octo-doctor-home-');

    const report = runDoctor({
      dataDir: missingDataDir,
      env: {},
      homeDir: piHome,
      nodeVersion: 'v24.20.0',
      bunVersion: '1.4.3',
      findExecutable: () => undefined,
    });

    expect(existsSync(missingDataDir)).toBe(false);
    expect(report.ok).toBe(true);
    expect(report.checks.find((c) => c.id === 'runtime')?.status).toBe('ok');
    expect(report.checks.find((c) => c.id === 'config')?.status).toBe('ok');
    expect(report.checks.find((c) => c.id === 'plugins')?.summary).toContain(
      '5 enabled',
    );
    expect(report.checks.find((c) => c.id === 'provider-copilot')?.status).toBe(
      'warn',
    );
    expect(report.checks.find((c) => c.id === 'provider-pi')?.status).toBe(
      'warn',
    );

    const formatted = formatDoctorReport(report);
    expect(formatted).toContain('[OK] Runtime versions');
    expect(formatted).toContain('[WARN] Copilot provider');
    expect(formatted).toContain('[WARN] Pi provider');
  });

  it('reports ok for discoverable providers and skips disabled plugins', () => {
    const dataDir = makeTempDir('octo-doctor-valid-');
    const piDir = makeTempDir('octo-doctor-pi-');
    writeFileSync(join(piDir, 'auth.json'), '{}', 'utf8');
    writeFileSync(
      join(dataDir, 'config.json'),
      JSON.stringify({
        plugins: {
          'agent-copilot': { enabled: false },
          'agent-pi': { enabled: true },
        },
      }),
      'utf8',
    );

    const report = runDoctor({
      dataDir,
      env: { PI_CODING_AGENT_DIR: piDir },
      nodeVersion: 'v24.20.0',
      bunVersion: '1.4.3',
      findExecutable: () => undefined,
    });

    expect(report.ok).toBe(true);
    expect(report.checks.find((c) => c.id === 'plugins')?.summary).toContain(
      '1 disabled',
    );
    expect(report.checks.find((c) => c.id === 'provider-copilot')?.status).toBe(
      'skip',
    );
    expect(report.checks.find((c) => c.id === 'provider-pi')?.status).toBe(
      'ok',
    );
  });

  it('fails when config.json is malformed or fails schema validation', () => {
    const malformedDir = makeTempDir('octo-doctor-bad-json-');
    writeFileSync(join(malformedDir, 'config.json'), '{ bad json', 'utf8');
    const badJsonReport = runDoctor({
      dataDir: malformedDir,
      env: {},
      nodeVersion: 'v24.20.0',
      bunVersion: '1.4.3',
      findExecutable: () => undefined,
    });
    expect(badJsonReport.ok).toBe(false);
    expect(badJsonReport.checks.find((c) => c.id === 'config')?.status).toBe(
      'fail',
    );

    const invalidSchemaDir = makeTempDir('octo-doctor-bad-schema-');
    writeFileSync(
      join(invalidSchemaDir, 'config.json'),
      JSON.stringify({ host: '0.0.0.0', port: 99999 }),
      'utf8',
    );
    const badSchemaReport = runDoctor({
      dataDir: invalidSchemaDir,
      env: {},
      nodeVersion: 'v24.20.0',
      bunVersion: '1.4.3',
      findExecutable: () => undefined,
    });
    expect(badSchemaReport.ok).toBe(false);
    const badSchemaCheck = badSchemaReport.checks.find(
      (c) => c.id === 'config',
    );
    expect(badSchemaCheck?.status).toBe('fail');
    expect(badSchemaCheck?.details).toEqual(
      expect.arrayContaining([
        expect.stringMatching(/^host:/),
        expect.stringMatching(/^port:/),
      ]),
    );
  });

  it('fails configuration check with prefixed paths when default plugin configs are invalid', () => {
    const dataDir = makeTempDir('octo-doctor-bad-plugin-config-');
    writeFileSync(
      join(dataDir, 'config.json'),
      JSON.stringify({
        host: '127.0.0.1',
        port: 3789,
        plugins: {
          'agent-copilot': {
            enabled: false,
            instances: [{ id: '-invalid-' }],
          },
          'agent-pi': {
            instances: [{ id: '' }],
          },
          chat: {
            cancelGraceMs: -5,
          },
        },
      }),
      'utf8',
    );

    const report = runDoctor({
      dataDir,
      env: {},
      nodeVersion: 'v24.20.0',
      bunVersion: '1.4.3',
      findExecutable: () => undefined,
    });

    expect(report.ok).toBe(false);
    const configCheck = report.checks.find((c) => c.id === 'config');
    expect(configCheck?.status).toBe('fail');
    expect(configCheck?.details).toEqual(
      expect.arrayContaining([
        expect.stringMatching(/^plugins\.agent-copilot\.instances\.0\.id:/),
        expect.stringMatching(/^plugins\.agent-pi\.instances\.0\.id:/),
        expect.stringMatching(/^plugins\.chat\.cancelGraceMs:/),
      ]),
    );
    expect(report.checks.find((c) => c.id === 'plugins')?.status).toBe('skip');
  });

  it('passes configuration check for valid top-level server config and plugin configs with enabled: false', () => {
    const dataDir = makeTempDir('octo-doctor-valid-plugin-config-');
    writeFileSync(
      join(dataDir, 'config.json'),
      JSON.stringify({
        host: 'localhost',
        port: 4123,
        maxBodyBytes: 2_097_152,
        plugins: {
          'agent-copilot': {
            enabled: false,
            instances: [{ id: 'copilot-custom', label: 'Custom Copilot' }],
          },
          'agent-pi': {
            enabled: false,
            instances: [{ id: 'pi-custom', label: 'Custom Pi' }],
          },
          chat: {
            enabled: false,
            cancelGraceMs: 5000,
          },
        },
      }),
      'utf8',
    );

    const report = runDoctor({
      dataDir,
      env: {},
      nodeVersion: 'v24.20.0',
      bunVersion: '1.4.3',
      findExecutable: () => undefined,
    });

    expect(report.ok).toBe(true);
    expect(report.checks.find((c) => c.id === 'config')?.status).toBe('ok');
  });

  it('discovers executables on PATH with findExecutableOnPath', () => {
    const binDir = makeTempDir('octo-doctor-bin-');
    const isWin = process.platform === 'win32';
    const fileName = isWin ? 'copilot.cmd' : 'copilot';
    const filePath = join(binDir, fileName);
    writeFileSync(filePath, isWin ? '@echo off\r\n' : '#!/bin/sh\n', 'utf8');
    if (!isWin) {
      chmodSync(filePath, 0o755);
    }

    const found = findExecutableOnPath(
      'copilot',
      {
        PATH: `${binDir}${delimiter}${process.env.PATH ?? ''}`,
        ...(isWin ? { PATHEXT: '.EXE;.CMD;.BAT' } : {}),
      },
      process.platform,
    );
    expect(found).toBeDefined();
    expect(isWin ? found?.toLowerCase() : found).toBe(
      isWin ? filePath.toLowerCase() : filePath,
    );
  });
});

describe('runCli', () => {
  it('prints help and version with exit code 0', async () => {
    const stdout: string[] = [];
    const stderr: string[] = [];

    const helpRes = await runCli(['--help'], {
      stdout: (m) => stdout.push(m),
      stderr: (m) => stderr.push(m),
    });
    expect(helpRes.exitCode).toBe(0);
    expect(stdout[0]).toBe(formatHelp('main'));
    expect(stderr).toEqual([]);

    const versionRes = await runCli(['-v'], {
      stdout: (m) => stdout.push(m),
      stderr: (m) => stderr.push(m),
    });
    expect(versionRes.exitCode).toBe(0);
    expect(stdout[1]).toBe(readPackageVersion());
  });

  it('returns exit code 1 with friendly stderr on invalid args or startup failure', async () => {
    const stdout: string[] = [];
    const stderr: string[] = [];

    const badFlagRes = await runCli(['--nope'], {
      stdout: (m) => stdout.push(m),
      stderr: (m) => stderr.push(m),
    });
    expect(badFlagRes.exitCode).toBe(1);
    expect(stderr[0]).toContain('Error:');

    const addrInUseRes = await runCli(
      ['--host', '127.0.0.1', '--port', '3789'],
      {
        stdout: (m) => stdout.push(m),
        stderr: (m) => stderr.push(m),
        startApp: async () => {
          throw Object.assign(new Error('EADDRINUSE'), { code: 'EADDRINUSE' });
        },
      },
    );
    expect(addrInUseRes.exitCode).toBe(1);
    expect(stderr[1]).toContain('Address already in use (127.0.0.1:3789)');
  });

  it('runs octo doctor and returns exit code 1 on invalid config.json', async () => {
    const dataDir = makeTempDir('octo-cli-doctor-fail-');
    mkdirSync(dataDir, { recursive: true });
    writeFileSync(join(dataDir, 'config.json'), '{ broken', 'utf8');

    const stdout: string[] = [];
    const stderr: string[] = [];
    const res = await runCli(['doctor', '--data-dir', dataDir], {
      stdout: (m) => stdout.push(m),
      stderr: (m) => stderr.push(m),
    });
    expect(res.exitCode).toBe(1);
    expect(stdout[0]).toContain('[FAIL] Configuration');
    expect(stderr).toEqual([]);
  });
});
