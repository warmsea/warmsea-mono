import { readFileSync } from 'node:fs';
import { isAbsolute, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { defaultDataDir } from '@warmsea/octo-core';
import { z } from 'zod';
import { ALLOWED_HOSTS, type AllowedHost } from './config.js';

export class CliError extends Error {
  readonly hint?: string;

  constructor(message: string, hint?: string) {
    super(message);
    this.name = 'CliError';
    if (hint !== undefined) {
      this.hint = hint;
    }
  }
}

export type ParsedCliCommand =
  | { readonly command: 'help'; readonly topic: 'main' | 'doctor' }
  | { readonly command: 'version' }
  | { readonly command: 'doctor'; readonly dataDir: string }
  | {
      readonly command: 'serve';
      readonly host?: AllowedHost;
      readonly port?: number;
      readonly dataDir: string;
    };

export interface StartupErrorContext {
  readonly host?: string;
  readonly port?: number;
  readonly dataDir?: string;
}

function isAllowedHost(value: string): value is AllowedHost {
  return (ALLOWED_HOSTS as readonly string[]).includes(value);
}

function parseHost(raw: string, source: string): AllowedHost {
  const trimmed = raw.trim();
  if (!isAllowedHost(trimmed)) {
    throw new CliError(
      `Invalid ${source} value "${raw}". Allowed loopback hosts: ${ALLOWED_HOSTS.join(', ')}.`,
      'Run "octo --help" for usage.',
    );
  }
  return trimmed;
}

function parsePort(raw: string, source: string): number {
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) {
    throw new CliError(
      `Invalid ${source} value "${raw}". Port must be an integer between 0 and 65535.`,
      'Run "octo --help" for usage.',
    );
  }
  const parsed = Number.parseInt(trimmed, 10);
  if (!Number.isSafeInteger(parsed) || parsed < 0 || parsed > 65535) {
    throw new CliError(
      `Invalid ${source} value "${raw}". Port must be an integer between 0 and 65535.`,
      'Run "octo --help" for usage.',
    );
  }
  return parsed;
}

function resolveDataDir(
  flagValue: string | undefined,
  env: NodeJS.ProcessEnv,
  cwd: string,
): string {
  if (flagValue !== undefined) {
    const trimmed = flagValue.trim();
    if (!trimmed) {
      throw new CliError(
        'Invalid --data-dir value: path must not be empty.',
        'Run "octo --help" for usage.',
      );
    }
    return isAbsolute(trimmed) ? trimmed : resolve(cwd, trimmed);
  }

  const fromEnv = env.OCTO_DATA_DIR?.trim();
  if (fromEnv) {
    return isAbsolute(fromEnv) ? fromEnv : resolve(cwd, fromEnv);
  }

  return defaultDataDir();
}

export function parseCliArgs(
  argv: readonly string[],
  env: NodeJS.ProcessEnv = process.env,
  cwd: string = process.cwd(),
): ParsedCliCommand {
  let values: {
    host?: string;
    port?: string;
    'data-dir'?: string;
    help?: boolean;
    version?: boolean;
  };
  let positionals: string[];

  try {
    const parsed = parseArgs({
      args: [...argv],
      options: {
        host: { type: 'string' },
        port: { type: 'string' },
        'data-dir': { type: 'string' },
        help: { type: 'boolean', short: 'h' },
        version: { type: 'boolean', short: 'v' },
      },
      allowPositionals: true,
      strict: true,
    });
    values = parsed.values;
    positionals = parsed.positionals;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new CliError(message, 'Run "octo --help" for usage.');
  }

  const subcommand = positionals[0];
  if (positionals.length > 1 || (subcommand && subcommand !== 'doctor')) {
    throw new CliError(
      `Unknown command "${positionals.join(' ')}".`,
      'Run "octo --help" for usage.',
    );
  }

  if (values.help) {
    return {
      command: 'help',
      topic: subcommand === 'doctor' ? 'doctor' : 'main',
    };
  }

  if (values.version) {
    return { command: 'version' };
  }

  const dataDir = resolveDataDir(values['data-dir'], env, cwd);

  if (subcommand === 'doctor') {
    if (values.host !== undefined || values.port !== undefined) {
      throw new CliError(
        'Flags --host and --port are not supported with "octo doctor".',
        'Run "octo doctor --help" for usage.',
      );
    }
    return { command: 'doctor', dataDir };
  }

  const hostRaw =
    values.host !== undefined
      ? values.host
      : env.OCTO_HOST?.trim() || undefined;
  const host =
    hostRaw !== undefined
      ? parseHost(hostRaw, values.host !== undefined ? '--host' : 'OCTO_HOST')
      : undefined;

  const portRaw =
    values.port !== undefined
      ? values.port
      : env.OCTO_PORT?.trim() || undefined;
  const port =
    portRaw !== undefined
      ? parsePort(portRaw, values.port !== undefined ? '--port' : 'OCTO_PORT')
      : undefined;

  return {
    command: 'serve',
    ...(host !== undefined ? { host } : {}),
    ...(port !== undefined ? { port } : {}),
    dataDir,
  };
}

export function formatHelp(topic: 'main' | 'doctor' = 'main'): string {
  if (topic === 'doctor') {
    return [
      'Usage: octo doctor [options]',
      '',
      'Run read-only environment, configuration, and local provider diagnostics.',
      '',
      'Options:',
      '  --data-dir <path>  Data directory containing config.json (overrides OCTO_DATA_DIR)',
      '  -h, --help         Show this help message',
    ].join('\n');
  }

  return [
    'Usage: octo [options]',
    '       octo doctor [options]',
    '',
    'Commands:',
    '  doctor             Check runtime versions, config.json, plugins, and local providers',
    '',
    'Options:',
    `  --host <host>      Loopback host to bind (${ALLOWED_HOSTS.join(', ')}; overrides OCTO_HOST)`,
    '  --port <port>      Port to listen on (0-65535; overrides OCTO_PORT)',
    '  --data-dir <path>  Data directory containing config.json (overrides OCTO_DATA_DIR)',
    '  -h, --help         Show this help message',
    '  -v, --version      Show CLI version',
    '',
    'Environment variables:',
    '  OCTO_HOST          Default host if --host is not provided',
    '  OCTO_PORT          Default port if --port is not provided',
    '  OCTO_DATA_DIR      Default data directory if --data-dir is not provided',
  ].join('\n');
}

export function readPackageVersion(): string {
  const pkgPath = new URL('../package.json', import.meta.url);
  const raw = JSON.parse(readFileSync(pkgPath, 'utf8')) as {
    version?: unknown;
  };
  return typeof raw.version === 'string' ? raw.version : '0.0.0';
}

function getErrnoCode(error: unknown): string | undefined {
  if (typeof error !== 'object' || error === null || !('code' in error)) {
    return undefined;
  }
  const code = (error as { code?: unknown }).code;
  return typeof code === 'string' ? code : undefined;
}

export function formatStartupError(
  error: unknown,
  context: StartupErrorContext = {},
): string {
  if (error instanceof CliError) {
    return error.hint
      ? `Error: ${error.message}\n${error.hint}`
      : `Error: ${error.message}`;
  }

  const configPath = context.dataDir
    ? join(context.dataDir, 'config.json')
    : 'config.json';

  if (error instanceof SyntaxError) {
    return [
      `Error: Failed to parse ${configPath}: ${error.message}`,
      'Check that config.json contains valid JSON.',
    ].join('\n');
  }

  if (error instanceof z.ZodError) {
    const issues = error.issues
      .map((issue) => {
        const path = issue.path.length > 0 ? issue.path.join('.') : '(root)';
        return `  - ${path}: ${issue.message}`;
      })
      .join('\n');
    return `Error: Invalid configuration in ${configPath}:\n${issues}`;
  }

  const code = getErrnoCode(error);
  const address =
    context.host !== undefined && context.port !== undefined
      ? `${context.host}:${context.port}`
      : context.port !== undefined
        ? `port ${context.port}`
        : 'the requested address';

  if (code === 'EADDRINUSE') {
    return [
      `Error: Address already in use (${address}).`,
      'Stop the other process using that port or start Octo with --port <port> (or OCTO_PORT).',
    ].join('\n');
  }

  if (code === 'EACCES') {
    return [
      `Error: Permission denied binding to ${address}.`,
      'Try a non-privileged port with --port <port> (or OCTO_PORT).',
    ].join('\n');
  }

  if (code === 'EADDRNOTAVAIL') {
    return [
      `Error: Address not available (${address}).`,
      `Check --host or OCTO_HOST (allowed loopback hosts: ${ALLOWED_HOSTS.join(', ')}).`,
    ].join('\n');
  }

  if (error instanceof Error) {
    return `Error: ${error.message}`;
  }

  return `Error: ${String(error)}`;
}
