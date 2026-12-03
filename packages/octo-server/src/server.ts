import { readFile, stat } from 'node:fs/promises';
import {
  createServer as createHttpServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from 'node:http';
import type { AddressInfo } from 'node:net';
import {
  extname,
  isAbsolute,
  normalize,
  relative,
  resolve,
  sep,
} from 'node:path';
import {
  createChatPlugin,
  type HostHttpRequest,
  type HostLogger,
  type HostPlugin,
  type HostProviderRegistry,
  type HostSseWriter,
  type PluginRoute,
} from '@warmsea/octo-chat';
import { defaultDataDir, loadConfig } from './config.js';
import { createProviderRegistry } from './providers.js';

const MAX_BODY_BYTES = 1024 * 1024; // 1 MiB

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
};

const defaultLogger: HostLogger = {
  info(message, meta) {
    console.log(`[octo-server] ${message}`, meta ?? '');
  },
  warn(message, meta) {
    console.warn(`[octo-server] ${message}`, meta ?? '');
  },
  error(message, meta) {
    console.error(`[octo-server] ${message}`, meta ?? '');
  },
};

export interface CreateServerOptions {
  host?: '127.0.0.1' | 'localhost' | '::1';
  port?: number;
  dataDir?: string;
  staticDir?: string;
  allowedOrigins?: string[];
  providers?: HostProviderRegistry;
  plugins?: HostPlugin[];
  logger?: HostLogger;
  cancelGraceMs?: number;
}

export interface OctoServer {
  readonly url: string;
  readonly port: number;
  readonly host: string;
  readonly dataDir: string;
  close(): Promise<void>;
}

interface CompiledRoute {
  plugin: HostPlugin;
  route: PluginRoute;
  segments: string[];
}

function splitPath(path: string): string[] {
  return path.split('/').filter(Boolean);
}

function matchRoute(
  compiled: CompiledRoute[],
  method: string,
  pathname: string,
): { route: PluginRoute; params: Record<string, string> } | undefined {
  const parts = splitPath(pathname);
  for (const entry of compiled) {
    if (entry.route.method !== method) continue;
    if (entry.segments.length !== parts.length) continue;
    const params: Record<string, string> = {};
    let matched = true;
    for (let i = 0; i < entry.segments.length; i++) {
      const seg = entry.segments[i];
      if (seg.startsWith(':')) {
        params[seg.slice(1)] = decodeURIComponent(parts[i]);
      } else if (seg !== parts[i]) {
        matched = false;
        break;
      }
    }
    if (matched) return { route: entry.route, params };
  }
  return undefined;
}

async function readJsonBody(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > MAX_BODY_BYTES) {
      const err = new Error('Payload too large');
      (err as Error & { statusCode?: number }).statusCode = 413;
      throw err;
    }
    chunks.push(buf);
  }
  const text = Buffer.concat(chunks).toString('utf8');
  if (!text.trim()) return {};
  return JSON.parse(text) as unknown;
}

function sendJson(
  res: ServerResponse,
  status: number,
  body?: unknown,
  headers?: Record<string, string>,
): void {
  const outHeaders: Record<string, string> = {
    'cache-control': 'no-store',
    ...(headers ?? {}),
  };
  if (status === 204 || body === undefined) {
    res.writeHead(status, outHeaders);
    res.end();
    return;
  }
  const payload = JSON.stringify(body);
  outHeaders['content-type'] = 'application/json; charset=utf-8';
  outHeaders['content-length'] = String(Buffer.byteLength(payload));
  res.writeHead(status, outHeaders);
  res.end(payload);
}

function isHostAllowed(
  req: IncomingMessage,
  allowedHosts: Set<string>,
): boolean {
  const hostHeader = req.headers.host;
  if (typeof hostHeader !== 'string') {
    return false;
  }
  return allowedHosts.has(hostHeader.trim().toLowerCase());
}

function isOriginAllowed(
  req: IncomingMessage,
  allowedOrigins: Set<string>,
): boolean {
  const method = (req.method ?? 'GET').toUpperCase();
  const origin = req.headers.origin;
  const secFetchSite = req.headers['sec-fetch-site'];

  if (secFetchSite === 'cross-site') {
    return false;
  }

  const isMutating =
    method === 'POST' ||
    method === 'PUT' ||
    method === 'PATCH' ||
    method === 'DELETE';

  if (isMutating) {
    if (typeof origin !== 'string' || !allowedOrigins.has(origin)) {
      return false;
    }
    return true;
  }

  if (typeof origin === 'string' && !allowedOrigins.has(origin)) {
    return false;
  }
  return true;
}

async function serveStatic(
  staticDir: string,
  pathname: string,
  method: string,
  res: ServerResponse,
): Promise<boolean> {
  let decoded: string;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return false;
  }
  if (decoded.includes('\\') || decoded.includes('\0')) {
    return false;
  }
  const root = resolve(staticDir);
  const rel = decoded === '/' ? 'index.html' : decoded.replace(/^\/+/, '');
  const candidate = resolve(root, normalize(rel));
  const relCheck = relative(root, candidate);
  if (
    isAbsolute(relCheck) ||
    relCheck === '..' ||
    relCheck.startsWith(`..${sep}`)
  ) {
    return false;
  }

  let target: string | undefined;
  try {
    const info = await stat(candidate);
    if (info.isFile()) {
      target = candidate;
    }
  } catch {
    // fall through to SPA index.html fallback
  }

  if (!target) {
    const fallback = resolve(root, 'index.html');
    try {
      const fallbackInfo = await stat(fallback);
      if (!fallbackInfo.isFile()) return false;
      target = fallback;
    } catch {
      return false;
    }
  }

  let data: Buffer;
  try {
    data = await readFile(target);
  } catch {
    return false;
  }
  if (res.writableEnded || res.destroyed) {
    return true;
  }
  const mime =
    MIME_TYPES[extname(target).toLowerCase()] ?? 'application/octet-stream';
  res.writeHead(200, {
    'content-type': mime,
    'content-length': String(data.length),
  });
  res.end(method === 'HEAD' ? undefined : data);
  return true;
}

export async function createServer(
  options: CreateServerOptions = {},
): Promise<OctoServer> {
  const dataDir = options.dataDir ?? defaultDataDir();
  const config = loadConfig(dataDir);
  const host = options.host ?? config.host;
  const port = options.port ?? config.port;
  const logger = options.logger ?? defaultLogger;

  const providers =
    options.providers ??
    (await createProviderRegistry({
      dataDir,
      providers: config.providers,
      logger,
    }));

  const plugins: HostPlugin[] = options.plugins ?? [
    createChatPlugin(
      { dataDir, providers, logger },
      { cancelGraceMs: options.cancelGraceMs },
    ),
  ];

  for (const plugin of plugins) {
    await plugin.start?.();
  }

  const compiledRoutes: CompiledRoute[] = [];
  for (const plugin of plugins) {
    const baseParts = splitPath(plugin.basePath);
    for (const route of plugin.routes) {
      compiledRoutes.push({
        plugin,
        route,
        segments: [...baseParts, ...splitPath(route.pattern)],
      });
    }
  }

  const capabilities = plugins.map((p) => ({ id: p.id, basePath: p.basePath }));
  const allowedOrigins = new Set<string>(
    options.allowedOrigins ?? config.allowedOrigins,
  );
  const allowedHosts = new Set<string>();
  const openSseClosers = new Set<() => void>();

  const httpServer: Server = createHttpServer((req, res) => {
    void handleRequest(req, res);
  });

  async function handleRequest(
    req: IncomingMessage,
    res: ServerResponse,
  ): Promise<void> {
    try {
      if (!isHostAllowed(req, allowedHosts)) {
        sendJson(res, 403, {
          error: 'forbidden_host',
          message: 'Invalid or disallowed Host header.',
        });
        return;
      }

      const method = (req.method ?? 'GET').toUpperCase();
      const urlHost = host === '::1' ? '[::1]' : host;
      const url = new URL(req.url ?? '/', `http://${urlHost}`);
      const pathname = url.pathname;

      if (pathname.startsWith('/api/')) {
        if (!isOriginAllowed(req, allowedOrigins)) {
          sendJson(res, 403, {
            error: 'forbidden_origin',
            message: 'Cross-origin or missing-origin request rejected.',
          });
          return;
        }

        if (method === 'GET' && pathname === '/api/health') {
          sendJson(res, 200, { ok: true, capabilities });
          return;
        }

        if (method === 'GET' && pathname === '/api/capabilities') {
          sendJson(res, 200, { capabilities });
          return;
        }

        const matched = matchRoute(compiledRoutes, method, pathname);
        if (!matched) {
          sendJson(res, 404, {
            error: 'not_found',
            message: 'Route not found.',
          });
          return;
        }

        const abortController = new AbortController();
        res.on('close', () => {
          if (!res.writableEnded) {
            abortController.abort();
          }
        });

        const headers: Record<string, string | undefined> = {};
        for (const [k, v] of Object.entries(req.headers)) {
          headers[k.toLowerCase()] = Array.isArray(v) ? v.join(', ') : v;
        }

        let cachedBody: Promise<unknown> | undefined;
        const hostReq: HostHttpRequest = {
          method,
          path: pathname,
          params: matched.params,
          query: url.searchParams,
          headers,
          json<T>() {
            cachedBody ??= readJsonBody(req);
            return cachedBody as Promise<T>;
          },
          signal: abortController.signal,
        };

        const result = await matched.route.handle(hostReq);
        if (result.kind === 'sse') {
          res.writeHead(200, {
            'content-type': 'text/event-stream; charset=utf-8',
            'cache-control': 'no-cache, no-transform',
            connection: 'keep-alive',
            ...(result.headers ?? {}),
          });
          res.flushHeaders?.();

          const closeCallbacks: (() => void)[] = [];
          let closed = false;
          const cleanup = () => {
            if (closed) return;
            closed = true;
            openSseClosers.delete(cleanup);
            for (const cb of closeCallbacks) {
              try {
                cb();
              } catch {
                // ignore cleanup errors
              }
            }
            if (!res.writableEnded) {
              res.end();
            }
          };
          openSseClosers.add(cleanup);
          res.on('close', () => {
            if (!res.writableEnded) {
              cleanup();
            }
          });
          if (res.destroyed || res.closed) {
            cleanup();
            return;
          }

          const writer: HostSseWriter = {
            send(ev) {
              if (closed || res.writableEnded) return;
              if (ev.id !== undefined) res.write(`id: ${ev.id}\n`);
              if (ev.event !== undefined) res.write(`event: ${ev.event}\n`);
              res.write(`data: ${JSON.stringify(ev.data)}\n\n`);
            },
            comment(text) {
              if (closed || res.writableEnded) return;
              res.write(`: ${text}\n\n`);
            },
            close() {
              cleanup();
            },
            onClose(cb) {
              closeCallbacks.push(cb);
            },
          };

          await result.stream(writer);
          return;
        }

        sendJson(res, result.status, result.body, result.headers);
        return;
      }

      if (options.staticDir && (method === 'GET' || method === 'HEAD')) {
        if (await serveStatic(options.staticDir, pathname, method, res)) {
          return;
        }
      }

      sendJson(res, 404, { error: 'not_found', message: 'Not found.' });
    } catch (error) {
      if (res.headersSent) {
        if (!res.writableEnded) res.end();
        return;
      }
      if (
        error instanceof URIError ||
        error instanceof SyntaxError ||
        error instanceof TypeError
      ) {
        sendJson(res, 400, {
          error: 'bad_request',
          message: 'Malformed request URL or JSON body.',
        });
        return;
      }
      const statusCode =
        (error as Error & { statusCode?: number })?.statusCode ?? 500;
      logger.error('Request error', {
        url: req.url,
        error: error instanceof Error ? error.message : String(error),
      });
      sendJson(res, statusCode, {
        error: statusCode === 413 ? 'payload_too_large' : 'internal_error',
        message:
          statusCode === 413
            ? 'Request body exceeds size limit.'
            : 'Internal server error.',
      });
    }
  }

  await new Promise<void>((resolveListen, rejectListen) => {
    httpServer.once('error', rejectListen);
    httpServer.listen(port, host, () => {
      httpServer.off('error', rejectListen);
      resolveListen();
    });
  });

  const addr = httpServer.address() as AddressInfo;
  const boundPort = addr.port;
  allowedOrigins.add(`http://127.0.0.1:${boundPort}`);
  allowedOrigins.add(`http://localhost:${boundPort}`);
  allowedHosts.add(`127.0.0.1:${boundPort}`);
  allowedHosts.add(`localhost:${boundPort}`);
  if (boundPort === 80) {
    allowedHosts.add('127.0.0.1');
    allowedHosts.add('localhost');
  }
  if (host === '::1' || addr.address === '::1') {
    allowedOrigins.add(`http://[::1]:${boundPort}`);
    allowedHosts.add(`[::1]:${boundPort}`);
    if (boundPort === 80) {
      allowedHosts.add('[::1]');
    }
  }

  const serverUrl = `http://${host === '::1' ? '[::1]' : host}:${boundPort}`;

  return {
    url: serverUrl,
    port: boundPort,
    host,
    dataDir,
    async close() {
      for (const cleanup of Array.from(openSseClosers)) {
        cleanup();
      }
      await new Promise<void>((resolveClose) => {
        httpServer.close(() => resolveClose());
      });
      for (const plugin of plugins) {
        await plugin.stop?.();
      }
    },
  };
}
