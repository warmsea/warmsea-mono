#!/usr/bin/env node
import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  formatHelp,
  formatStartupError,
  parseCliArgs,
  readPackageVersion,
  type StartupErrorContext,
} from './cli-args.js';
import { formatDoctorReport, runDoctor } from './doctor.js';
import { createOctoApp, type OctoApp } from './index.js';

export interface CliIo {
  readonly stdout: (message: string) => void;
  readonly stderr: (message: string) => void;
  readonly env?: NodeJS.ProcessEnv;
  readonly cwd?: string;
  readonly startApp?: typeof createOctoApp;
  readonly onSignal?: (signal: NodeJS.Signals, handler: () => void) => void;
  readonly exit?: (code: number) => void;
}

export async function runCli(
  argv: readonly string[],
  io: CliIo = {
    stdout: (message) => console.log(message),
    stderr: (message) => console.error(message),
  },
): Promise<{ readonly exitCode: number; readonly app?: OctoApp }> {
  let errorContext: StartupErrorContext = {};
  try {
    const parsed = parseCliArgs(
      argv,
      io.env ?? process.env,
      io.cwd ?? process.cwd(),
    );

    if (parsed.command === 'help') {
      io.stdout(formatHelp(parsed.topic));
      return { exitCode: 0 };
    }

    if (parsed.command === 'version') {
      io.stdout(readPackageVersion());
      return { exitCode: 0 };
    }

    if (parsed.command === 'doctor') {
      const report = runDoctor({
        dataDir: parsed.dataDir,
        ...(io.env ? { env: io.env } : {}),
      });
      io.stdout(formatDoctorReport(report));
      return { exitCode: report.ok ? 0 : 1 };
    }

    errorContext = {
      ...(parsed.host !== undefined ? { host: parsed.host } : {}),
      ...(parsed.port !== undefined ? { port: parsed.port } : {}),
      dataDir: parsed.dataDir,
    };

    const startApp = io.startApp ?? createOctoApp;
    const app = await startApp({
      ...(parsed.host !== undefined ? { host: parsed.host } : {}),
      ...(parsed.port !== undefined ? { port: parsed.port } : {}),
      dataDir: parsed.dataDir,
    });

    io.stdout(`Octo listening on ${app.url} (dataDir: ${app.dataDir})`);

    let closing = false;
    const exit = io.exit ?? ((code: number) => process.exit(code));
    const shutdown = async () => {
      if (closing) return;
      closing = true;
      try {
        await app.close();
      } finally {
        exit(0);
      }
    };

    const onSignal =
      io.onSignal ??
      ((signal: NodeJS.Signals, handler: () => void) => {
        process.on(signal, handler);
      });

    onSignal('SIGINT', () => void shutdown());
    onSignal('SIGTERM', () => void shutdown());

    return { exitCode: 0, app };
  } catch (error) {
    io.stderr(formatStartupError(error, errorContext));
    return { exitCode: 1 };
  }
}

function isMainModule(): boolean {
  const entry = process.argv[1];
  if (!entry) return false;
  try {
    return realpathSync(entry) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (isMainModule()) {
  const result = await runCli(process.argv.slice(2));
  if (result.exitCode !== 0) {
    process.exitCode = result.exitCode;
  }
}
