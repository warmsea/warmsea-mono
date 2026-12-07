import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createOctoApp, type OctoApp } from '../src/index.js';

interface PluginSummaryResponse {
  id: string;
  status: string;
  dependents?: string[];
}

const tempDirs: string[] = [];
const apps: OctoApp[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function readConfigJson(dataDir: string): Record<string, unknown> {
  return JSON.parse(
    readFileSync(join(dataDir, 'config.json'), 'utf8'),
  ) as Record<string, unknown>;
}

afterEach(async () => {
  while (apps.length > 0) {
    await apps.pop()!.close();
  }
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('createOctoApp', () => {
  it('wires default plugins and exposes health, plugins, and chat providers', async () => {
    const dataDir = makeTempDir('octo-app-default-');
    const app = await createOctoApp({ port: 0, dataDir });
    apps.push(app);

    const healthRes = await fetch(`${app.url}/api/health`);
    expect(healthRes.status).toBe(200);
    expect(await healthRes.json()).toMatchObject({
      ok: true,
      appName: 'Octo',
    });

    const pluginsRes = await fetch(`${app.url}/api/plugins`);
    expect(pluginsRes.status).toBe(200);
    const pluginsBody = (await pluginsRes.json()) as {
      plugins: PluginSummaryResponse[];
    };
    const statusById = Object.fromEntries(
      pluginsBody.plugins.map((p) => [p.id, p.status]),
    );
    expect(statusById).toMatchObject({
      server: 'active',
      'agent-sdk': 'active',
      'agent-copilot': 'active',
      'agent-pi': 'active',
      chat: 'active',
    });

    const providersRes = await fetch(`${app.url}/api/chat/providers`);
    expect(providersRes.status).toBe(200);
    const providersBody = (await providersRes.json()) as {
      providers: Array<{ id: string }>;
    };
    expect(providersBody.providers.map((p) => p.id)).toEqual(
      expect.arrayContaining(['copilot', 'pi']),
    );
  });

  it('registers disabled default plugins as unloaded and supports hot-load/unload with config persistence', async () => {
    const dataDir = makeTempDir('octo-app-config-');
    writeFileSync(
      join(dataDir, 'config.json'),
      JSON.stringify({
        host: '127.0.0.1',
        port: 0,
        maxBodyBytes: 2_097_152,
        plugins: {
          'agent-copilot': {
            enabled: false,
            instances: [{ id: 'copilot-custom', label: 'Custom Copilot' }],
          },
          'agent-pi': { enabled: false },
          chat: { enabled: true },
        },
      }),
      'utf8',
    );

    const app = await createOctoApp({ dataDir });
    apps.push(app);

    expect(app.host).toBe('127.0.0.1');
    expect(app.port).toBeGreaterThan(0);

    const initialPlugins = (await (
      await fetch(`${app.url}/api/plugins`)
    ).json()) as { plugins: PluginSummaryResponse[] };
    const initialStatus = Object.fromEntries(
      initialPlugins.plugins.map((p) => [p.id, p.status]),
    );
    expect(initialStatus).toMatchObject({
      server: 'active',
      'agent-sdk': 'active',
      'agent-copilot': 'unloaded',
      'agent-pi': 'unloaded',
      chat: 'active',
    });

    const initialProviders = await fetch(`${app.url}/api/chat/providers`);
    expect(initialProviders.status).toBe(200);
    expect(await initialProviders.json()).toEqual({ providers: [] });

    // Hot-load disabled default plugin and verify plugin-specific config + persistence
    const loadRes = await fetch(`${app.url}/api/plugins/agent-copilot/load`, {
      method: 'POST',
      headers: { origin: app.url },
    });
    expect(loadRes.status).toBe(200);

    const afterLoadPlugins = (await (
      await fetch(`${app.url}/api/plugins`)
    ).json()) as { plugins: PluginSummaryResponse[] };
    expect(
      afterLoadPlugins.plugins.find((p) => p.id === 'agent-copilot')?.status,
    ).toBe('active');

    const providersAfterLoad = (await (
      await fetch(`${app.url}/api/chat/providers`)
    ).json()) as { providers: Array<{ id: string }> };
    expect(providersAfterLoad.providers.map((p) => p.id)).toEqual([
      'copilot-custom',
    ]);

    const persistedAfterLoad = readConfigJson(dataDir).plugins as Record<
      string,
      Record<string, unknown>
    >;
    expect(persistedAfterLoad['agent-copilot']).toEqual({
      enabled: true,
      instances: [{ id: 'copilot-custom', label: 'Custom Copilot' }],
    });

    // Hot-unload and verify config.json persists enabled: false while keeping plugin config
    const unloadRes = await fetch(
      `${app.url}/api/plugins/agent-copilot/unload`,
      {
        method: 'POST',
        headers: { origin: app.url },
      },
    );
    expect(unloadRes.status).toBe(200);

    const afterUnloadPlugins = (await (
      await fetch(`${app.url}/api/plugins`)
    ).json()) as { plugins: PluginSummaryResponse[] };
    expect(
      afterUnloadPlugins.plugins.find((p) => p.id === 'agent-copilot')?.status,
    ).toBe('unloaded');

    const providersAfterUnload = await fetch(`${app.url}/api/chat/providers`);
    expect(await providersAfterUnload.json()).toEqual({ providers: [] });

    const persistedAfterUnload = readConfigJson(dataDir).plugins as Record<
      string,
      Record<string, unknown>
    >;
    expect(persistedAfterUnload['agent-copilot']).toEqual({
      enabled: false,
      instances: [{ id: 'copilot-custom', label: 'Custom Copilot' }],
    });
  });

  it('registers disabled chat plugin as unloaded and supports hot-load and cascade-unload', async () => {
    const dataDir = makeTempDir('octo-app-no-chat-');
    writeFileSync(
      join(dataDir, 'config.json'),
      JSON.stringify({
        plugins: {
          chat: { enabled: false },
        },
      }),
      'utf8',
    );

    const app = await createOctoApp({ port: 0, dataDir });
    apps.push(app);

    const healthRes = await fetch(`${app.url}/api/health`);
    expect(healthRes.status).toBe(200);

    const pluginsBefore = (await (
      await fetch(`${app.url}/api/plugins`)
    ).json()) as { plugins: PluginSummaryResponse[] };
    expect(pluginsBefore.plugins.find((p) => p.id === 'chat')?.status).toBe(
      'unloaded',
    );

    const chatRes = await fetch(`${app.url}/api/chat/providers`);
    expect(chatRes.status).toBe(404);

    // Hot-load chat at runtime
    const loadChatRes = await fetch(`${app.url}/api/plugins/chat/load`, {
      method: 'POST',
      headers: { origin: app.url },
    });
    expect(loadChatRes.status).toBe(200);

    const chatAfterLoad = await fetch(`${app.url}/api/chat/providers`);
    expect(chatAfterLoad.status).toBe(200);

    const pluginsWithChat = (await (
      await fetch(`${app.url}/api/plugins`)
    ).json()) as { plugins: PluginSummaryResponse[] };
    expect(
      pluginsWithChat.plugins.find((p) => p.id === 'agent-sdk')?.dependents,
    ).toEqual(['chat']);

    // Unloading agent-sdk without cascade fails with 409 because chat depends on it
    const conflictRes = await fetch(`${app.url}/api/plugins/agent-sdk/unload`, {
      method: 'POST',
      headers: { origin: app.url },
    });
    expect(conflictRes.status).toBe(409);

    // Cascade-unload unloads both agent-sdk and chat and persists both as disabled
    const cascadeRes = await fetch(`${app.url}/api/plugins/agent-sdk/unload`, {
      method: 'POST',
      headers: {
        origin: app.url,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ cascade: true }),
    });
    expect(cascadeRes.status).toBe(200);

    const pluginsAfterCascade = (await (
      await fetch(`${app.url}/api/plugins`)
    ).json()) as { plugins: PluginSummaryResponse[] };
    expect(
      pluginsAfterCascade.plugins.find((p) => p.id === 'agent-sdk')?.status,
    ).toBe('unloaded');
    expect(
      pluginsAfterCascade.plugins.find((p) => p.id === 'chat')?.status,
    ).toBe('unloaded');

    const persisted = readConfigJson(dataDir).plugins as Record<
      string,
      Record<string, unknown>
    >;
    expect(persisted['agent-sdk']?.enabled).toBe(false);
    expect(persisted.chat?.enabled).toBe(false);
  });

  it('allows overriding appName passed to createReefServer', async () => {
    const dataDir = makeTempDir('octo-app-custom-name-');
    const app = await createOctoApp({
      port: 0,
      dataDir,
      appName: 'Octo Custom',
    });
    apps.push(app);

    const healthRes = await fetch(`${app.url}/api/health`);
    expect(healthRes.status).toBe(200);
    expect(await healthRes.json()).toMatchObject({
      ok: true,
      appName: 'Octo Custom',
    });
  });

  it('uses canonical top-level server config and ignores legacy plugins.server overrides', async () => {
    const dataDir = makeTempDir('octo-app-top-level-server-');
    writeFileSync(
      join(dataDir, 'config.json'),
      JSON.stringify({
        host: '127.0.0.1',
        port: 0,
        plugins: {
          server: {
            host: 'invalid-legacy-host',
            port: 99999,
          },
        },
      }),
      'utf8',
    );

    const app = await createOctoApp({ dataDir });
    apps.push(app);

    expect(app.host).toBe('127.0.0.1');
    expect(app.port).toBeGreaterThan(0);

    const overriddenApp = await createOctoApp({
      dataDir,
      host: 'localhost',
      port: 0,
    });
    apps.push(overriddenApp);

    expect(overriddenApp.host).toBe('localhost');
    expect(overriddenApp.port).toBeGreaterThan(0);
  });
});
