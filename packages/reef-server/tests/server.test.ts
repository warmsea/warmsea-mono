import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { request as httpRequest } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  definePlugin,
  defineService,
  PluginProtectedError,
} from '@warmsea/reef';
import { createReefServer, type ReefServer } from '../src/index.js';
import {
  HealthResponseDto,
  PluginDependentConflictDto,
  PluginDescriptorDto,
  PluginLifecycleEventDto,
  PluginListResponseDto,
  PluginUnloadResponseDto,
} from '../src/protocol.js';
import {
  httpRouteSlot,
  RouteValidationError,
  staticAssetSlot,
  webBundleSlot,
  type HttpSseWriter,
} from '../src/contracts.js';

const cleanups: (() => Promise<void>)[] = [];

async function makeTempDir(prefix = 'reef-server-test-'): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), prefix));
  cleanups.push(async () => {
    await rm(dir, { recursive: true, force: true });
  });
  return dir;
}

async function startServer(
  options: Omit<Parameters<typeof createReefServer>[0], 'dataDir'> & {
    dataDir?: string;
  } = {},
): Promise<ReefServer> {
  const dataDir = options?.dataDir ?? (await makeTempDir());
  const core = await createReefServer({ port: 0, ...options, dataDir });
  cleanups.push(async () => {
    await core.close();
  });
  return core;
}

function rawHttpRequest(options: {
  port: number;
  method?: string;
  path: string;
  headers?: Record<string, string>;
  body?: string | Buffer;
}): Promise<{
  statusCode: number;
  headers: Record<string, string | string[] | undefined>;
  body: string;
}> {
  return new Promise((resolveReq, rejectReq) => {
    const req = httpRequest(
      {
        hostname: '127.0.0.1',
        port: options.port,
        method: options.method ?? 'GET',
        path: options.path,
        headers: options.headers,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => {
          resolveReq({
            statusCode: res.statusCode ?? 0,
            headers: res.headers,
            body: Buffer.concat(chunks).toString('utf8'),
          });
        });
      },
    );
    req.on('error', rejectReq);
    if (options.body !== undefined) {
      req.write(options.body);
    }
    req.end();
  });
}

afterEach(async () => {
  while (cleanups.length > 0) {
    const fn = cleanups.pop()!;
    await fn();
  }
});

describe('@warmsea/reef-server', () => {
  it('enforces Host, Origin, and Sec-Fetch-Site security guards', async () => {
    const mutPlugin = definePlugin({
      id: 'mut',
      contributesTo: [httpRouteSlot],
      activate(ctx) {
        ctx.inject(httpRouteSlot, {
          basePath: '/api/mut',
          routes: [
            {
              method: 'POST',
              pattern: '/echo',
              async handle(req) {
                return { status: 200, body: await req.json() };
              },
            },
          ],
        });
      },
    });
    const core = await startServer({ plugins: [mutPlugin] });

    const badHost = await rawHttpRequest({
      port: core.port,
      path: '/api/health',
      headers: { host: 'evil.example:80' },
    });
    expect(badHost.statusCode).toBe(403);

    const crossSite = await fetch(`${core.url}/api/health`, {
      headers: { 'sec-fetch-site': 'cross-site' },
    });
    expect(crossSite.status).toBe(403);

    const missingOrigin = await fetch(`${core.url}/api/mut/echo`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ a: 1 }),
    });
    expect(missingOrigin.status).toBe(403);

    const wrongOrigin = await fetch(`${core.url}/api/mut/echo`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        origin: 'http://evil.example',
      },
      body: JSON.stringify({ a: 1 }),
    });
    expect(wrongOrigin.status).toBe(403);

    const allowed = await fetch(`${core.url}/api/mut/echo`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        origin: core.url,
      },
      body: JSON.stringify({ ok: true }),
    });
    expect(allowed.status).toBe(200);
    expect(await allowed.json()).toEqual({ ok: true });
  });

  it('enforces 413 PayloadTooLargeError and 400 InvalidJsonError', async () => {
    const bodyPlugin = definePlugin({
      id: 'body-cap',
      contributesTo: [httpRouteSlot],
      activate(ctx) {
        ctx.inject(httpRouteSlot, {
          basePath: '/api/body',
          routes: [
            {
              method: 'POST',
              pattern: '/default',
              async handle(req) {
                const raw = await req.bytes();
                return { status: 200, body: { size: raw.byteLength } };
              },
            },
            {
              method: 'POST',
              pattern: '/small',
              maxBodyBytes: 16,
              async handle(req) {
                return { status: 200, body: await req.json() };
              },
            },
          ],
        });
      },
    });
    const core = await startServer({ plugins: [bodyPlugin] });

    const tooLargeDefault = await fetch(`${core.url}/api/body/default`, {
      method: 'POST',
      headers: { origin: core.url },
      body: 'x'.repeat(1024 * 1024 + 1),
    });
    expect(tooLargeDefault.status).toBe(413);

    const tooLargeCustom = await fetch(`${core.url}/api/body/small`, {
      method: 'POST',
      headers: { origin: core.url, 'content-type': 'application/json' },
      body: JSON.stringify({ text: 'more than sixteen bytes' }),
    });
    expect(tooLargeCustom.status).toBe(413);

    const invalidJson = await fetch(`${core.url}/api/body/small`, {
      method: 'POST',
      headers: { origin: core.url, 'content-type': 'application/json' },
      body: '{bad',
    });
    expect(invalidJson.status).toBe(400);
    expect(await invalidJson.json()).toMatchObject({ error: 'invalid_json' });
  });

  it('supports PUT, HEAD, HttpRawResponse (string/Uint8Array/ReadableStream), and wildcard precedence', async () => {
    const rawPlugin = definePlugin({
      id: 'raw-ops',
      contributesTo: [httpRouteSlot],
      activate(ctx) {
        ctx.inject(httpRouteSlot, {
          basePath: '/api/files',
          routes: [
            {
              method: 'GET',
              pattern: '/*path',
              handle(req) {
                return {
                  kind: 'raw',
                  status: 200,
                  contentType: 'text/plain; charset=utf-8',
                  body: `wild:${req.params.path}`,
                };
              },
            },
            {
              method: 'GET',
              pattern: '/:id',
              handle(req) {
                return {
                  kind: 'raw',
                  status: 200,
                  contentType: 'application/octet-stream',
                  body: new TextEncoder().encode(`param:${req.params.id}`),
                };
              },
            },
            {
              method: 'GET',
              pattern: '/stream',
              handle() {
                const stream = new ReadableStream<Uint8Array>({
                  start(controller) {
                    controller.enqueue(new TextEncoder().encode('chunk-1-'));
                    controller.enqueue(new TextEncoder().encode('chunk-2'));
                    controller.close();
                  },
                });
                return {
                  kind: 'raw',
                  status: 200,
                  contentType: 'text/plain; charset=utf-8',
                  body: stream,
                };
              },
            },
            {
              method: 'PUT',
              pattern: '/upload',
              async handle(req) {
                const text = await req.text();
                return { status: 200, body: { received: text } };
              },
            },
            {
              method: 'HEAD',
              pattern: '/ping',
              handle() {
                return {
                  status: 200,
                  headers: { 'x-ping': 'pong' },
                  body: { ignored: true },
                };
              },
            },
          ],
        });
      },
    });
    const core = await startServer({ plugins: [rawPlugin] });

    const streamRes = await fetch(`${core.url}/api/files/stream`);
    expect(streamRes.status).toBe(200);
    expect(await streamRes.text()).toBe('chunk-1-chunk-2');

    const paramRes = await fetch(`${core.url}/api/files/doc42`);
    expect(paramRes.status).toBe(200);
    expect(await paramRes.text()).toBe('param:doc42');

    const wildRes = await fetch(`${core.url}/api/files/a/b/c.txt`);
    expect(wildRes.status).toBe(200);
    expect(await wildRes.text()).toBe('wild:a/b/c.txt');

    const putRes = await fetch(`${core.url}/api/files/upload`, {
      method: 'PUT',
      headers: { origin: core.url },
      body: 'hello put',
    });
    expect(putRes.status).toBe(200);
    expect(await putRes.json()).toEqual({ received: 'hello put' });

    const headRes = await fetch(`${core.url}/api/files/ping`, {
      method: 'HEAD',
    });
    expect(headRes.status).toBe(200);
    expect(headRes.headers.get('x-ping')).toBe('pong');
    expect(await headRes.text()).toBe('');
  });

  it('rejects colliding routes on core.load() and keeps existing routes intact', async () => {
    const firstPlugin = definePlugin({
      id: 'first',
      contributesTo: [httpRouteSlot],
      activate(ctx) {
        ctx.inject(httpRouteSlot, {
          basePath: '/api/shared',
          routes: [
            {
              method: 'GET',
              pattern: '/ping',
              handle: () => ({ status: 200, body: { owner: 'first' } }),
            },
          ],
        });
      },
    });

    const collidingPlugin = definePlugin({
      id: 'second',
      contributesTo: [httpRouteSlot],
      activate(ctx) {
        ctx.inject(httpRouteSlot, {
          basePath: '/api/shared/sub',
          routes: [
            {
              method: 'GET',
              pattern: '/ping',
              handle: () => ({ status: 200, body: { owner: 'second' } }),
            },
          ],
        });
      },
    });

    const core = await startServer({ plugins: [firstPlugin] });
    await expect(core.load(collidingPlugin)).rejects.toBeInstanceOf(
      RouteValidationError,
    );
    expect(core.reef.has('second')).toBe(false);

    const res = await fetch(`${core.url}/api/shared/ping`);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ owner: 'first' });
  });

  it('supports live core.load()/core.unload(), immediate SSE teardown, and /api/plugins/events notifications', async () => {
    const core = await startServer();

    // Protect serverPlugin against unload
    await expect(core.unload('server')).rejects.toBeInstanceOf(
      PluginProtectedError,
    );

    // Subscribe to /api/plugins/events
    const eventsController = new AbortController();
    const eventsRes = await fetch(`${core.url}/api/plugins/events`, {
      signal: eventsController.signal,
    });
    expect(eventsRes.status).toBe(200);
    const eventsReader = eventsRes.body!.getReader();
    const decoder = new TextDecoder();

    async function readNextDataEvent(): Promise<unknown> {
      let buffer = '';
      while (true) {
        const { done, value } = await eventsReader.read();
        if (done) throw new Error('Events stream ended unexpectedly');
        buffer += decoder.decode(value, { stream: true });
        const frames = buffer.split('\n\n');
        buffer = frames.pop() ?? '';
        for (const frame of frames) {
          const dataLine = frame
            .split('\n')
            .find((line) => line.startsWith('data: '));
          if (dataLine) {
            return JSON.parse(dataLine.slice(6)) as unknown;
          }
        }
      }
    }

    let seenDataDir: string | undefined;
    let sseClosed = false;
    let activeWriter: HttpSseWriter | undefined;

    const livePlugin = definePlugin({
      id: 'live',
      name: 'Live Plugin',
      version: '1.0.0',
      contributesTo: [httpRouteSlot],
      activate(ctx) {
        seenDataDir = ctx.dataDir;
        ctx.inject(httpRouteSlot, {
          basePath: '/api/live',
          routes: [
            {
              method: 'GET',
              pattern: '/hello',
              handle: () => ({ status: 200, body: { hello: 'world' } }),
            },
            {
              method: 'GET',
              pattern: '/stream',
              handle() {
                return {
                  kind: 'sse',
                  stream(writer) {
                    activeWriter = writer;
                    writer.send({ event: 'ready', data: { ok: true } });
                    writer.onClose(() => {
                      sseClosed = true;
                    });
                  },
                };
              },
            },
          ],
        });
      },
    });

    await core.load(livePlugin);
    expect(seenDataDir).toBe(join(core.dataDir, 'plugins', 'live'));

    const loadedEvent = PluginLifecycleEventDto.parse(
      await readNextDataEvent(),
    );
    expect(loadedEvent.type).toBe('plugin.loaded');
    if (loadedEvent.type === 'plugin.loaded') {
      expect(loadedEvent.plugin.id).toBe('live');
      expect(loadedEvent.plugin.basePaths).toEqual(['/api/live']);
    }

    const helloRes = await fetch(`${core.url}/api/live/hello`);
    expect(helloRes.status).toBe(200);
    expect(await helloRes.json()).toEqual({ hello: 'world' });

    // Open plugin SSE stream
    const pluginSseRes = await fetch(`${core.url}/api/live/stream`);
    expect(pluginSseRes.status).toBe(200);
    const pluginSseReader = pluginSseRes.body!.getReader();
    const firstChunk = await pluginSseReader.read();
    expect(firstChunk.done).toBe(false);
    expect(activeWriter).toBeDefined();

    // Unload plugin: active SSE stream must terminate immediately & route must return 404
    await core.unload('live');
    expect(sseClosed).toBe(true);

    // Drain to EOF quickly
    let eof = false;
    while (true) {
      const next = await pluginSseReader.read();
      if (next.done) {
        eof = true;
        break;
      }
    }
    expect(eof).toBe(true);

    const unloadedEvent = PluginLifecycleEventDto.parse(
      await readNextDataEvent(),
    );
    expect(unloadedEvent.type).toBe('plugin.unloaded');
    if (unloadedEvent.type === 'plugin.unloaded') {
      expect(unloadedEvent.pluginId).toBe('live');
    }

    const afterUnload = await fetch(`${core.url}/api/live/hello`);
    expect(afterUnload.status).toBe(404);

    eventsController.abort();
    await eventsReader.cancel().catch(() => {});
  });

  it('exposes default and custom appName in GET /api/health', async () => {
    const defaultCore = await startServer();

    const defaultHealth = HealthResponseDto.parse(
      await (await fetch(`${defaultCore.url}/api/health`)).json(),
    );
    expect(defaultHealth.appName).toBe('Reef');

    const customCore = await startServer({ appName: '  Coral Studio  ' });

    const customHealth = HealthResponseDto.parse(
      await (await fetch(`${customCore.url}/api/health`)).json(),
    );
    expect(customHealth.appName).toBe('Coral Studio');

    await expect(
      createReefServer({
        port: 0,
        dataDir: await makeTempDir(),
        appName: '   ',
      }),
    ).rejects.toThrow();
  });

  it('aggregates reef.health() in /api/health and serves web bundles & SPA fallback', async () => {
    const tempDir = await makeTempDir();
    const webDir = join(tempDir, 'web');
    const staticDir = join(tempDir, 'static');
    await mkdir(webDir, { recursive: true });
    await mkdir(staticDir, { recursive: true });

    const jsFile = join(webDir, 'bundle.js');
    const cssFile = join(webDir, 'bundle.css');
    await writeFile(jsFile, 'export const loaded = true;\n');
    await writeFile(cssFile, 'body { color: teal; }\n');
    await writeFile(join(staticDir, 'index.html'), '<html>SPA</html>');
    await writeFile(join(staticDir, 'app.js'), 'console.log("app");');

    const uiPlugin = definePlugin({
      id: 'ui-ext',
      name: 'UI Extension',
      version: '0.2.0',
      contributesTo: [webBundleSlot, staticAssetSlot],
      activate(ctx) {
        ctx.inject(webBundleSlot, { entryFile: jsFile, cssFile });
        ctx.inject(staticAssetSlot, { dir: staticDir, spaFallback: true });
      },
      health() {
        return { status: 'degraded', message: 'warming cache' };
      },
    });

    const badBundlePlugin = definePlugin({
      id: 'bad-bundle',
      contributesTo: [webBundleSlot],
      activate(ctx) {
        ctx.inject(webBundleSlot, {
          entryFile: join(webDir, '..', 'escape.js'),
        });
      },
    });

    const core = await startServer({
      dataDir: join(tempDir, 'data'),
      plugins: [uiPlugin, badBundlePlugin],
    });

    // /api/health aggregates plugin health
    const healthRes = await fetch(`${core.url}/api/health`);
    expect(healthRes.status).toBe(200);
    const health = HealthResponseDto.parse(await healthRes.json());
    expect(health.ok).toBe(true);
    expect(health.status).toBe('degraded');
    expect(health.appName).toBe('Reef');
    expect(health.plugins['ui-ext']?.status).toBe('degraded');

    // /api/plugins lists descriptors with web bundle URLs & monotonic revision
    const pluginsRes = await fetch(`${core.url}/api/plugins`);
    expect(pluginsRes.status).toBe(200);
    const pluginList = PluginListResponseDto.parse(await pluginsRes.json());
    const uiDescriptor = pluginList.plugins.find((p) => p.id === 'ui-ext');
    expect(uiDescriptor?.web).toEqual({
      jsUrl: '/api/plugins/ui-ext/web.js',
      cssUrl: '/api/plugins/ui-ext/web.css',
      revision: expect.any(Number),
    });

    // Web bundle JS & CSS serving
    const jsRes = await fetch(`${core.url}/api/plugins/ui-ext/web.js`);
    expect(jsRes.status).toBe(200);
    expect(jsRes.headers.get('content-type')).toContain('text/javascript');
    expect(await jsRes.text()).toContain('export const loaded = true;');

    const cssRes = await fetch(`${core.url}/api/plugins/ui-ext/web.css`);
    expect(cssRes.status).toBe(200);
    expect(cssRes.headers.get('content-type')).toContain('text/css');
    expect(await cssRes.text()).toContain('color: teal');

    // Path traversal rejection on URL
    const traversalUrl = await rawHttpRequest({
      port: core.port,
      path: '/api/plugins/%2e%2e/web.js',
      headers: { host: `127.0.0.1:${core.port}` },
    });
    expect(traversalUrl.statusCode).toBe(400);

    const traversalDotDot = await rawHttpRequest({
      port: core.port,
      path: '/api/plugins/ui-ext/../secret/web.js',
      headers: { host: `127.0.0.1:${core.port}` },
    });
    expect(traversalDotDot.statusCode).toBe(400);

    // Non-existent plugin bundle returns 404
    const missingBundle = await fetch(`${core.url}/api/plugins/unknown/web.js`);
    expect(missingBundle.status).toBe(404);

    // Static asset serving & SPA fallback
    const staticAsset = await fetch(`${core.url}/app.js`);
    expect(staticAsset.status).toBe(200);
    expect(await staticAsset.text()).toContain('console.log("app")');

    const spaRoute = await fetch(`${core.url}/nested/client/route`);
    expect(spaRoute.status).toBe(200);
    expect(await spaRoute.text()).toBe('<html>SPA</html>');
  });

  it('rejects registered web bundle path containing traversal segments', async () => {
    const tempDir = await makeTempDir();
    const traversalPlugin = definePlugin({
      id: 'trav',
      contributesTo: [webBundleSlot],
      activate(ctx) {
        ctx.inject(webBundleSlot, {
          entryFile: `${tempDir}/sub/../secret.js`,
        });
      },
    });
    const core = await startServer({
      dataDir: join(tempDir, 'data'),
      plugins: [traversalPlugin],
    });

    const res = await fetch(`${core.url}/api/plugins/trav/web.js`);
    expect(res.status).toBe(400);
  });

  it('rolls back startup cleanly on bind error (EADDRINUSE)', async () => {
    const first = await startServer();
    let secondActivated = false;

    const afterServerPlugin = definePlugin({
      id: 'after',
      activate() {
        secondActivated = true;
      },
    });

    await expect(
      createReefServer({
        host: '127.0.0.1',
        port: first.port,
        dataDir: await makeTempDir(),
        plugins: [afterServerPlugin],
      }),
    ).rejects.toThrow();

    expect(secondActivated).toBe(false);
  });

  it('serves no static web UI by default and mounts static assets when webDir is supplied', async () => {
    const defaultServer = await startServer();
    const defaultRes = await fetch(`${defaultServer.url}/`);
    expect(defaultRes.status).toBe(404);

    const staticDir = await makeTempDir();
    await writeFile(join(staticDir, 'index.html'), '<html>Reef Web</html>');

    const withWebDir = await startServer({ webDir: staticDir });
    const indexRes = await fetch(`${withWebDir.url}/`);
    expect(indexRes.status).toBe(200);
    expect(await indexRes.text()).toBe('<html>Reef Web</html>');

    const disabledServer = await startServer({ webDir: false });
    const missingRes = await fetch(`${disabledServer.url}/`);
    expect(missingRes.status).toBe(404);
  });

  it('returns 500 internal_error when a route handler throws TypeError and 400 bad_request for malformed URLs', async () => {
    const buggyPlugin = definePlugin({
      id: 'buggy',
      contributesTo: [httpRouteSlot],
      activate(ctx) {
        ctx.inject(httpRouteSlot, {
          basePath: '/api/buggy',
          routes: [
            {
              method: 'GET',
              pattern: '/type-error',
              handle() {
                throw new TypeError(
                  "Cannot read properties of undefined (reading 'foo')",
                );
              },
            },
            {
              method: 'GET',
              pattern: '/items/:id',
              handle(req) {
                return { status: 200, body: { id: req.params.id } };
              },
            },
          ],
        });
      },
    });
    const core = await startServer({ plugins: [buggyPlugin] });

    const handlerTypeError = await fetch(`${core.url}/api/buggy/type-error`);
    expect(handlerTypeError.status).toBe(500);
    expect(await handlerTypeError.json()).toEqual({
      error: 'internal_error',
      message: 'Internal server error.',
    });

    const malformedUrl = await rawHttpRequest({
      port: core.port,
      path: '//[::1/api/health',
      headers: { host: `127.0.0.1:${core.port}` },
    });
    expect(malformedUrl.statusCode).toBe(400);
    expect(JSON.parse(malformedUrl.body)).toEqual({
      error: 'bad_request',
      message: 'Malformed request URL.',
    });

    const malformedParam = await rawHttpRequest({
      port: core.port,
      path: '/api/buggy/items/%E0%A4%A',
      headers: { host: `127.0.0.1:${core.port}` },
    });
    expect(malformedParam.statusCode).toBe(400);
    expect(JSON.parse(malformedParam.body)).toEqual({
      error: 'bad_request',
      message: 'Malformed request URL.',
    });

    const malformedBundleId = await rawHttpRequest({
      port: core.port,
      path: '/api/plugins/%E0%A4%A/web.js',
      headers: { host: `127.0.0.1:${core.port}` },
    });
    expect(malformedBundleId.statusCode).toBe(400);
    expect(JSON.parse(malformedBundleId.body)).toEqual({
      error: 'bad_request',
      message: 'Malformed request URL.',
    });
  });

  it('sets baseline security headers and appropriate cache-control headers across API and static responses', async () => {
    const tempDir = await makeTempDir();
    const staticDir = join(tempDir, 'static');
    await mkdir(join(staticDir, 'assets', 'shared'), { recursive: true });
    await writeFile(join(staticDir, 'index.html'), '<html>App</html>');
    await writeFile(
      join(staticDir, 'assets', 'app-1234abcd.js'),
      'export const v = 1;\n',
    );
    await writeFile(
      join(staticDir, 'assets', 'shared', 'vue.js'),
      'export const vue = true;\n',
    );
    await writeFile(join(staticDir, 'favicon.ico'), 'ico');

    const rawPlugin = definePlugin({
      id: 'raw-hdr',
      contributesTo: [httpRouteSlot],
      activate(ctx) {
        ctx.inject(httpRouteSlot, {
          basePath: '/api/raw-hdr',
          routes: [
            {
              method: 'GET',
              pattern: '/text',
              handle: () => ({
                kind: 'raw',
                status: 200,
                contentType: 'text/plain; charset=utf-8',
                body: 'ok',
              }),
            },
          ],
        });
      },
    });

    const core = await startServer({
      dataDir: join(tempDir, 'data'),
      webDir: staticDir,
      plugins: [rawPlugin],
    });

    const healthRes = await fetch(`${core.url}/api/health`);
    expect(healthRes.headers.get('x-content-type-options')).toBe('nosniff');
    expect(healthRes.headers.get('x-frame-options')).toBe('DENY');
    expect(healthRes.headers.get('cache-control')).toBe('no-store');

    const rawRes = await fetch(`${core.url}/api/raw-hdr/text`);
    expect(rawRes.headers.get('x-content-type-options')).toBe('nosniff');
    expect(rawRes.headers.get('x-frame-options')).toBe('DENY');
    expect(rawRes.headers.get('cache-control')).toBe('no-store');

    const indexRes = await fetch(`${core.url}/`);
    expect(indexRes.headers.get('x-content-type-options')).toBe('nosniff');
    expect(indexRes.headers.get('x-frame-options')).toBe('DENY');
    expect(indexRes.headers.get('cache-control')).toBe('no-cache');

    const spaRes = await fetch(`${core.url}/nested/route`);
    expect(spaRes.headers.get('x-content-type-options')).toBe('nosniff');
    expect(spaRes.headers.get('x-frame-options')).toBe('DENY');
    expect(spaRes.headers.get('cache-control')).toBe('no-cache');

    const hashedAssetRes = await fetch(`${core.url}/assets/app-1234abcd.js`);
    expect(hashedAssetRes.headers.get('x-content-type-options')).toBe(
      'nosniff',
    );
    expect(hashedAssetRes.headers.get('x-frame-options')).toBe('DENY');
    expect(hashedAssetRes.headers.get('cache-control')).toBe(
      'public, max-age=31536000, immutable',
    );

    const sharedShimRes = await fetch(`${core.url}/assets/shared/vue.js`);
    expect(sharedShimRes.headers.get('x-content-type-options')).toBe('nosniff');
    expect(sharedShimRes.headers.get('x-frame-options')).toBe('DENY');
    expect(sharedShimRes.headers.get('cache-control')).toBe('no-cache');

    const faviconRes = await fetch(`${core.url}/favicon.ico`);
    expect(faviconRes.headers.get('x-content-type-options')).toBe('nosniff');
    expect(faviconRes.headers.get('x-frame-options')).toBe('DENY');
    expect(faviconRes.headers.get('cache-control')).toBe('no-cache');

    const sseController = new AbortController();
    const sseRes = await fetch(`${core.url}/api/plugins/events`, {
      signal: sseController.signal,
    });
    expect(sseRes.headers.get('x-content-type-options')).toBe('nosniff');
    expect(sseRes.headers.get('x-frame-options')).toBe('DENY');
    expect(sseRes.headers.get('cache-control')).toBe('no-cache, no-transform');
    sseController.abort();
    await sseRes.body?.cancel().catch(() => {});
  });

  it('supports plugin catalog, enabled: false boot, strict Zod config stripping, and atomic config.json persistence', async () => {
    const dataDir = await makeTempDir();
    await writeFile(
      join(dataDir, 'config.json'),
      JSON.stringify(
        {
          host: '127.0.0.1',
          allowedOrigins: ['http://127.0.0.1:4123'],
          plugins: {
            strict: { enabled: true, greeting: 'hello' },
            disabled: { enabled: false, note: 'keep-me' },
          },
        },
        null,
        2,
      ),
    );

    const StrictConfigSchema = z
      .object({
        greeting: z.string().default('hi'),
      })
      .strict();

    let lastGreeting = '';
    const strictPlugin = definePlugin({
      id: 'strict',
      name: 'Strict Plugin',
      version: '1.0.0',
      configSchema: StrictConfigSchema,
      contributesTo: [httpRouteSlot],
      activate(ctx) {
        lastGreeting = ctx.config.greeting;
        ctx.inject(httpRouteSlot, {
          basePath: '/api/strict',
          routes: [
            {
              method: 'GET',
              pattern: '/greeting',
              handle: () => ({ status: 200, body: { greeting: lastGreeting } }),
            },
          ],
        });
      },
    });

    const disabledPlugin = definePlugin({
      id: 'disabled',
      name: 'Disabled Plugin',
      version: '0.2.0',
      activate() {},
    });

    const entryDisabledPlugin = definePlugin({
      id: 'entry-off',
      name: 'Entry Off',
      activate() {},
    });

    const core = await startServer({
      dataDir,
      plugins: [
        strictPlugin,
        disabledPlugin,
        { plugin: entryDisabledPlugin, enabled: false },
      ],
    });

    const listRes = await fetch(`${core.url}/api/plugins`);
    expect(listRes.status).toBe(200);
    const list = PluginListResponseDto.parse(await listRes.json());
    const byId = new Map(list.plugins.map((p) => [p.id, p]));

    expect(byId.get('strict')?.status).toBe('active');
    expect(byId.get('strict')?.health?.status).toBe('healthy');
    expect(byId.get('disabled')?.status).toBe('unloaded');
    expect(byId.get('entry-off')?.status).toBe('unloaded');
    expect(lastGreeting).toBe('hello');

    // Load disabled plugin via HTTP API -> persists enabled: true & preserves other keys
    const loadRes = await fetch(`${core.url}/api/plugins/disabled/load`, {
      method: 'POST',
      headers: { origin: core.url },
    });
    expect(loadRes.status).toBe(200);
    const loadedDesc = PluginDescriptorDto.parse(await loadRes.json());
    expect(loadedDesc.status).toBe('active');

    const persistedAfterLoad = JSON.parse(
      await readFile(join(dataDir, 'config.json'), 'utf8'),
    ) as {
      allowedOrigins: string[];
      plugins: Record<string, Record<string, unknown>>;
    };
    expect(persistedAfterLoad.allowedOrigins).toEqual([
      'http://127.0.0.1:4123',
    ]);
    expect(persistedAfterLoad.plugins.disabled).toEqual({
      enabled: true,
      note: 'keep-me',
    });

    // Update strict plugin config on disk and reload -> picks up latest config
    await writeFile(
      join(dataDir, 'config.json'),
      JSON.stringify(
        {
          ...persistedAfterLoad,
          plugins: {
            ...persistedAfterLoad.plugins,
            strict: { enabled: true, greeting: 'updated' },
          },
        },
        null,
        2,
      ),
    );

    const reloadRes = await fetch(`${core.url}/api/plugins/strict/reload`, {
      method: 'POST',
      headers: { origin: core.url },
    });
    expect(reloadRes.status).toBe(200);
    const greetingRes = await fetch(`${core.url}/api/strict/greeting`);
    expect(await greetingRes.json()).toEqual({ greeting: 'updated' });
  });

  it('handles dependent unload conflicts (409), cascade unload persistence, protected 403, and reload with web bundle revision bump', async () => {
    const tempDir = await makeTempDir();
    const dataDir = join(tempDir, 'data');
    const bundleFile = join(tempDir, 'provider-web.js');
    await writeFile(bundleFile, 'export default {};\n', 'utf8');

    const sharedSvc = defineService<{ tag: string }>('test:shared');

    const providerPlugin = definePlugin({
      id: 'provider',
      name: 'Provider',
      provides: [sharedSvc],
      contributesTo: [webBundleSlot],
      activate(ctx) {
        ctx.provide(sharedSvc, { tag: 'v1' });
        ctx.inject(webBundleSlot, { entryFile: bundleFile });
      },
    });

    const consumerPlugin = definePlugin({
      id: 'consumer',
      name: 'Consumer',
      requires: [sharedSvc],
      activate(ctx) {
        ctx.require(sharedSvc);
      },
    });

    const core = await startServer({
      dataDir,
      plugins: [providerPlugin, consumerPlugin],
    });

    // Verify Origin guard on mutating management endpoints
    const noOrigin = await fetch(`${core.url}/api/plugins/consumer/unload`, {
      method: 'POST',
    });
    expect(noOrigin.status).toBe(403);

    // Protected server plugin cannot be unloaded or reloaded
    const unloadServer = await fetch(`${core.url}/api/plugins/server/unload`, {
      method: 'POST',
      headers: { origin: core.url },
    });
    expect(unloadServer.status).toBe(403);

    const reloadServer = await fetch(`${core.url}/api/plugins/server/reload`, {
      method: 'POST',
      headers: { origin: core.url },
    });
    expect(reloadServer.status).toBe(403);

    // Verify dependents list and initial web bundle revision
    const initialList = PluginListResponseDto.parse(
      await (await fetch(`${core.url}/api/plugins`)).json(),
    );
    const initialProvider = initialList.plugins.find(
      (p) => p.id === 'provider',
    )!;
    expect(initialProvider.dependents).toEqual(['consumer']);
    const initialWebRev = initialProvider.web!.revision;

    // Reload provider -> preserves active dependent consumer AND increments web bundle revision
    const reloadRes = await fetch(`${core.url}/api/plugins/provider/reload`, {
      method: 'POST',
      headers: { origin: core.url },
    });
    expect(reloadRes.status).toBe(200);
    const reloadedProvider = PluginDescriptorDto.parse(await reloadRes.json());
    expect(reloadedProvider.status).toBe('active');
    expect(reloadedProvider.dependents).toEqual(['consumer']);
    expect(reloadedProvider.web!.revision).toBeGreaterThan(initialWebRev);

    // Unload provider without cascade -> 409 dependent_plugins_active, nothing unloaded
    const conflictRes = await fetch(`${core.url}/api/plugins/provider/unload`, {
      method: 'POST',
      headers: { origin: core.url, 'content-type': 'application/json' },
      body: JSON.stringify({ cascade: false }),
    });
    expect(conflictRes.status).toBe(409);
    const conflict = PluginDependentConflictDto.parse(await conflictRes.json());
    expect(conflict.dependents).toEqual(['consumer']);
    expect(core.reef.has('provider')).toBe(true);
    expect(core.reef.has('consumer')).toBe(true);

    // Unload provider with cascade: true -> unloads both and persists enabled: false for both
    const cascadeRes = await fetch(`${core.url}/api/plugins/provider/unload`, {
      method: 'POST',
      headers: { origin: core.url, 'content-type': 'application/json' },
      body: JSON.stringify({ cascade: true }),
    });
    expect(cascadeRes.status).toBe(200);
    const cascadeBody = PluginUnloadResponseDto.parse(await cascadeRes.json());
    expect(cascadeBody.unloaded.sort()).toEqual(['consumer', 'provider']);
    expect(core.reef.has('provider')).toBe(false);
    expect(core.reef.has('consumer')).toBe(false);

    const saved = JSON.parse(
      await readFile(join(dataDir, 'config.json'), 'utf8'),
    ) as { plugins: Record<string, { enabled?: boolean }> };
    expect(saved.plugins.provider?.enabled).toBe(false);
    expect(saved.plugins.consumer?.enabled).toBe(false);

    // Restart core with same dataDir -> both stay unloaded on boot
    await core.close();
    const restarted = await startServer({
      dataDir,
      plugins: [providerPlugin, consumerPlugin],
    });
    expect(restarted.reef.has('provider')).toBe(false);
    expect(restarted.reef.has('consumer')).toBe(false);
  });
});
