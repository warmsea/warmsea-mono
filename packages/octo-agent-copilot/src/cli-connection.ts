import {
  spawn,
  type SpawnOptionsWithStdioTuple,
  type ChildProcessByStdio,
} from 'node:child_process';
import { access, stat } from 'node:fs/promises';
import { constants } from 'node:fs';
import { delimiter, isAbsolute, join } from 'node:path';
import { Readable, Writable } from 'node:stream';
import * as acp from '@agentclientprotocol/sdk';
import { ProviderError } from '@warmsea/octo-agent-sdk';

export interface CopilotOptions {
  cwd: string;
  executable?: string;
}
type Options = SpawnOptionsWithStdioTuple<'pipe', 'pipe', 'pipe'>;
export type Launch = (
  file: string,
  args: string[],
  options: Options,
) => ChildProcessByStdio<Writable, Readable, Readable>;

const STDERR_RING_BYTES = 4096;
const MAX_STDERR_DIAGNOSTIC_CHARS = 400;

export class StderrRingBuffer {
  private chunks: Buffer[] = [];
  private totalBytes = 0;

  append(chunk: Buffer | string) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, 'utf8');
    if (buf.length === 0) return;
    if (buf.length >= STDERR_RING_BYTES) {
      this.chunks = [buf.subarray(buf.length - STDERR_RING_BYTES)];
      this.totalBytes = STDERR_RING_BYTES;
      return;
    }
    this.chunks.push(buf);
    this.totalBytes += buf.length;
    while (this.totalBytes > STDERR_RING_BYTES && this.chunks.length > 0) {
      const excess = this.totalBytes - STDERR_RING_BYTES;
      const first = this.chunks[0]!;
      if (first.length <= excess) {
        this.chunks.shift();
        this.totalBytes -= first.length;
      } else {
        this.chunks[0] = first.subarray(excess);
        this.totalBytes -= excess;
      }
    }
  }

  read(): string {
    if (this.totalBytes === 0) return '';
    return Buffer.concat(this.chunks, this.totalBytes).toString('utf8');
  }
}

export function sanitizeStderr(raw: string): string {
  const cleaned = raw
    .replace(/^\uFFFD+/, '')
    .replace(/\u001b\[[0-9;?]*[ -/]*[@-~]/g, '')
    .replace(/\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)/g, '')
    .replace(
      /\b(?:gh[pousr]_[A-Za-z0-9_]+|github_pat_[A-Za-z0-9_]+)\b/g,
      '[REDACTED]',
    )
    .replace(/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]+/gi, '$1 [REDACTED]')
    .replace(
      /\b(token|api[_-]?key|secret|password|authorization)\s*([=:])\s*\S+/gi,
      '$1$2[REDACTED]',
    )
    .replace(/[\u0000-\u001f\u007f-\u009f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return '';
  return cleaned.length > MAX_STDERR_DIAGNOSTIC_CHARS
    ? cleaned.slice(-MAX_STDERR_DIAGNOSTIC_CHARS).trimStart()
    : cleaned;
}
export function validate(options: CopilotOptions) {
  if (!isAbsolute(options.cwd))
    throw new ProviderError(
      'invalid_request',
      'Expected an absolute working directory',
    );
  if (
    options.executable &&
    (!isAbsolute(options.executable) ||
      (process.platform === 'win32' && !/\.exe$/i.test(options.executable)))
  )
    throw new ProviderError(
      'invalid_request',
      'Specify an absolute native executable path',
    );
}
async function executable(override?: string) {
  const name = process.platform === 'win32' ? 'copilot.exe' : 'copilot';
  const candidates = override
    ? [override]
    : (process.env.PATH ?? '')
        .split(delimiter)
        .filter((p) => isAbsolute(p))
        .map((p) => join(p, name));
  for (const p of candidates) {
    try {
      await access(p, constants.X_OK);
      if ((await stat(p)).isFile()) return p;
    } catch (e) {
      if (
        !['ENOENT', 'ENOTDIR', 'EACCES'].includes(
          (e as NodeJS.ErrnoException).code ?? '',
        )
      )
        throw new ProviderError(
          'upstream_failure',
          'Cannot inspect Copilot CLI executable',
        );
    }
  }
  throw new ProviderError(
    'upstream_failure',
    'Copilot CLI executable unavailable. Install it or specify an absolute native executable path.',
  );
}
export function safeError(e: unknown, inTurn = false, rawStderr?: string) {
  const diag = rawStderr ? sanitizeStderr(rawStderr) : '';
  const withStderr = (message: string) =>
    diag && !message.includes('(stderr:')
      ? `${message} (stderr: ${diag})`
      : message;
  if (e instanceof ProviderError) {
    return e.code === 'upstream_failure' && diag
      ? new ProviderError(e.code, withStderr(e.message))
      : e;
  }
  if (e instanceof acp.RequestError) {
    if (e.code === -32000)
      return new ProviderError(
        'auth_required',
        'Run copilot login as the OS user running the server, then retry.',
      );
    if (e.code === -32002)
      return new ProviderError(
        'context_unavailable',
        'Copilot ACP session is unavailable and cannot be resumed',
      );
    if (e.code === -32601)
      return new ProviderError(
        'unsupported',
        'Installed CLI does not support the requested ACP operation',
      );
    return new ProviderError(
      'upstream_failure',
      'Copilot CLI rejected the ACP request',
    );
  }
  return inTurn
    ? new ProviderError(
        'outcome_unknown',
        withStderr('Copilot connection lost; turn outcome is unknown'),
      )
    : new ProviderError(
        'upstream_failure',
        withStderr('Could not start the Copilot ACP session'),
      );
}
export async function bounded<T>(
  promise: Promise<T>,
  ms: number,
  message: string,
) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new ProviderError('upstream_failure', message)),
          ms,
        );
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}
export async function connect(
  options: CopilotOptions,
  app: acp.ClientApp,
  launch: Launch = spawn,
  resumeToken?: string,
) {
  validate(options);
  const child = launch(
    await executable(options.executable),
    ['--acp', '--stdio'],
    {
      cwd: options.cwd,
      stdio: ['pipe', 'pipe', 'pipe'],
      shell: false,
      windowsHide: true,
    },
  );
  const stderr = new StderrRingBuffer();
  child.stderr?.on('data', (chunk: Buffer | string) => {
    stderr.append(chunk);
  });
  const ended = new Promise<void>((resolve) =>
    child.once('close', () => resolve()),
  );
  const spawned = new Promise<void>((resolve, reject) => {
    child.once('spawn', resolve);
    child.on('error', () =>
      reject(
        new ProviderError(
          'upstream_failure',
          'Could not launch Copilot CLI; verify executable, permissions and working directory',
        ),
      ),
    );
  });
  await spawned;
  const rpc = app.connect(
    acp.ndJsonStream(
      Writable.toWeb(child.stdin),
      Readable.toWeb(child.stdout) as ReadableStream<Uint8Array>,
    ),
  );
  let stopping: Promise<void> | undefined;
  function close() {
    return (stopping ??= (async () => {
      rpc.close();
      child.stdin.end();
      try {
        await bounded(ended, 1500, 'Waiting for CLI shutdown');
      } catch {
        child.kill('SIGKILL');
        await bounded(ended, 3000, 'Copilot CLI did not exit');
      }
    })());
  }
  try {
    const established = await bounded(
      (async () => {
        const init = await rpc.agent.request('initialize', {
          protocolVersion: acp.PROTOCOL_VERSION,
          clientCapabilities: {},
        });
        if (init.protocolVersion !== acp.PROTOCOL_VERSION)
          throw new ProviderError(
            'unsupported',
            'Incompatible Copilot ACP version',
          );
        const canResume = Boolean(
          init.agentCapabilities?.sessionCapabilities?.resume,
        );
        const canLoad = Boolean(init.agentCapabilities?.loadSession);
        if (resumeToken !== undefined) {
          let configOptions: acp.SessionConfigOption[] | undefined;
          if (canResume) {
            const resumed = await rpc.agent.request('session/resume', {
              sessionId: resumeToken,
              cwd: options.cwd,
              mcpServers: [],
            });
            configOptions = resumed?.configOptions ?? undefined;
          } else if (canLoad) {
            const loaded = await rpc.agent.request('session/load', {
              sessionId: resumeToken,
              cwd: options.cwd,
              mcpServers: [],
            });
            configOptions = loaded?.configOptions ?? undefined;
          } else {
            throw new ProviderError(
              'unsupported',
              'Installed Copilot CLI does not support resuming ACP sessions',
            );
          }
          return { id: resumeToken, resumable: true, configOptions };
        }
        const session = await rpc.agent.request('session/new', {
          cwd: options.cwd,
          mcpServers: [],
        });
        if (typeof session?.sessionId !== 'string' || !session.sessionId)
          throw new ProviderError(
            'protocol_error',
            'Invalid ACP session identifier',
          );
        return {
          id: session.sessionId,
          resumable: canResume || canLoad,
          configOptions: session.configOptions ?? undefined,
        };
      })(),
      15000,
      'Timed out starting Copilot ACP session',
    );
    return {
      rpc,
      id: established.id,
      resumable: established.resumable,
      configOptions: established.configOptions,
      stderr: () => stderr.read(),
      close,
    };
  } catch (e) {
    await close();
    throw safeError(e, false, stderr.read());
  }
}
