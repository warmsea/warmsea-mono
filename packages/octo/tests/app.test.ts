import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createOctoApp, type OctoApp } from '../src/index.js';

const tempDirs: string[] = [];
const apps: OctoApp[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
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

    const pluginsRes = await fetch(`${app.url}/api/plugins`);
    expect(pluginsRes.status).toBe(200);
    const pluginsBody = (await pluginsRes.json()) as {
      plugins: Array<{ id: string }>;
    };
    const pluginIds = pluginsBody.plugins.map((p) => p.id);
    expect(pluginIds).toEqual(
      expect.arrayContaining([
        'server',
        'agent-sdk',
        'agent-copilot',
        'agent-pi',
        'chat',
      ]),
    );

    const providersRes = await fetch(`${app.url}/api/chat/providers`);
    expect(providersRes.status).toBe(200);
    const providersBody = (await providersRes.json()) as {
      providers: Array<{ id: string }>;
    };
    expect(providersBody.providers.map((p) => p.id)).toEqual(
      expect.arrayContaining(['copilot', 'pi']),
    );
  });

  it('respects plugins.server config and enabled: false toggles in <dataDir>/config.json', async () => {
    const dataDir = makeTempDir('octo-app-config-');
    writeFileSync(
      join(dataDir, 'config.json'),
      JSON.stringify({
        plugins: {
          server: {
            host: '127.0.0.1',
            port: 0,
            maxBodyBytes: 2_097_152,
          },
          'agent-copilot': { enabled: false },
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

    const pluginsRes = await fetch(`${app.url}/api/plugins`);
    const pluginsBody = (await pluginsRes.json()) as {
      plugins: Array<{ id: string }>;
    };
    const pluginIds = pluginsBody.plugins.map((p) => p.id);
    expect(pluginIds).toContain('server');
    expect(pluginIds).toContain('agent-sdk');
    expect(pluginIds).toContain('chat');
    expect(pluginIds).not.toContain('agent-copilot');
    expect(pluginIds).not.toContain('agent-pi');

    const providersRes = await fetch(`${app.url}/api/chat/providers`);
    expect(providersRes.status).toBe(200);
    expect(await providersRes.json()).toEqual({ providers: [] });
  });

  it('skips chat plugin when plugins.chat.enabled is false', async () => {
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

    const chatRes = await fetch(`${app.url}/api/chat/providers`);
    expect(chatRes.status).toBe(404);
  });
});
