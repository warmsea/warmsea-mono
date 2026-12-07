import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { definePlugin, defineService } from '@warmsea/reef';
import {
  createReefServer,
  httpRouteSlot,
  webBundleSlot,
} from '@warmsea/reef-server';
import { resolveWebDistDir } from '../dist/host.js';

const FIXTURE_WEB_JS = `
import { defineComponent, h, ref } from 'vue';
import { Button } from '@warmsea/ui-vue';
import { definePlugin } from '@warmsea/reef';
import { appBarSlot, viewSlot } from '@warmsea/reef-web';

const FixtureIcon = defineComponent({
  name: 'FixtureIcon',
  setup() {
    return () => h('span', { 'data-testid': 'fixture-icon' }, 'FX');
  },
});

const FixtureView = defineComponent({
  name: 'FixtureView',
  setup() {
    const count = ref(0);
    return () =>
      h('section', { class: 'fixture-panel', 'data-testid': 'fixture-view' }, [
        h('h2', null, 'Fixture Plugin View'),
        h('span', { 'data-testid': 'fixture-count' }, String(count.value)),
        h(
          Button,
          {
            'data-testid': 'fixture-increment',
            onClick: () => {
              count.value += 1;
            },
          },
          () => 'Increment',
        ),
      ]);
  },
});

export default definePlugin({
  id: 'fixture',
  name: 'Fixture Web Plugin',
  version: '1.0.0',
  contributesTo: [appBarSlot, viewSlot],
  activate(ctx) {
    ctx.inject(appBarSlot, {
      id: 'fixture',
      label: 'Fixture',
      viewId: 'fixture',
      order: 1,
      component: FixtureIcon,
    });
    ctx.inject(viewSlot, {
      id: 'fixture',
      title: 'Fixture',
      order: 1,
      component: FixtureView,
    });
  },
});
`;

const FIXTURE_WEB_CSS = `
.fixture-panel {
  background-color: rgb(18, 52, 86);
  color: rgb(255, 255, 255);
  padding: 16px;
}
`;

test('import-map web plugin loader dynamically loads & unloads a fixture plugin over SSE with shared Vue singleton', async ({
  page,
}) => {
  const tempDir = await mkdtemp(join(tmpdir(), 'reef-web-e2e-'));
  const dataDir = join(tempDir, 'data');
  const fixtureJs = join(tempDir, 'fixture-web.js');
  const fixtureCss = join(tempDir, 'fixture-web.css');

  await writeFile(fixtureJs, FIXTURE_WEB_JS, 'utf8');
  await writeFile(fixtureCss, FIXTURE_WEB_CSS, 'utf8');

  const core = await createReefServer({
    webDir: resolveWebDistDir(),
    port: 0,
    dataDir,
    appName: 'Coral Studio',
  });

  const fixturePlugin = definePlugin({
    id: 'fixture',
    name: 'Fixture',
    version: '1.0.0',
    contributesTo: [httpRouteSlot, webBundleSlot],
    activate(ctx) {
      ctx.inject(webBundleSlot, {
        entryFile: fixtureJs,
        cssFile: fixtureCss,
      });
      ctx.inject(httpRouteSlot, {
        basePath: '/api/fixture',
        routes: [
          {
            method: 'GET',
            pattern: '/ping',
            handle: () => ({
              status: 200,
              body: { ok: true, plugin: 'fixture' },
            }),
          },
        ],
      });
    },
  });

  const pageErrors: string[] = [];
  page.on('pageerror', (err) => pageErrors.push(err.message));

  try {
    // 1. Open shell with zero plugins -> verify single importmap before module script + custom appName title + default Settings view
    await page.goto(core.url);
    await expect(page).toHaveTitle('Coral Studio');
    await expect(page.getByTestId('settings-view')).toBeVisible();
    await expect(page.getByTestId('plugins-settings')).toBeVisible();

    const scriptOrder = await page.evaluate(() => {
      const scripts = Array.from(document.querySelectorAll('script'));
      const importMapIndices = scripts
        .map((s, idx) => (s.type === 'importmap' ? idx : -1))
        .filter((idx) => idx !== -1);
      const firstModuleIndex = scripts.findIndex((s) => s.type === 'module');
      return { importMapIndices, firstModuleIndex };
    });
    expect(scriptOrder.importMapIndices).toHaveLength(1);
    expect(scriptOrder.importMapIndices[0]!).toBeLessThan(
      scriptOrder.firstModuleIndex,
    );

    // 2. Dynamically load fixture plugin -> SSE loads JS + CSS, renders AppBar icon & view
    await core.load(fixturePlugin);

    await expect(page.getByTestId('fixture-icon')).toBeVisible();
    await expect(page.getByTestId('fixture-view')).toBeVisible();

    // Verify plugin <link> stylesheet was injected and applied
    const cssLink = page.locator('link[data-reef-plugin="fixture"]');
    await expect(cssLink).toHaveCount(1);
    await expect(cssLink).toHaveAttribute(
      'href',
      /^\/api\/plugins\/fixture\/web\.css\?v=\d+$/,
    );

    const bgColor = await page
      .getByTestId('fixture-view')
      .evaluate((el) => getComputedStyle(el).backgroundColor);
    expect(bgColor).toBe('rgb(18, 52, 86)');

    // Verify shared Vue singleton reactivity + @warmsea/ui-vue Button rendering
    await expect(page.getByTestId('fixture-count')).toHaveText('0');
    await page.getByTestId('fixture-increment').click();
    await expect(page.getByTestId('fixture-count')).toHaveText('1');

    // Verify plugin API route is live
    const liveRes = await fetch(`${core.url}/api/fixture/ping`);
    expect(liveRes.status).toBe(200);
    expect(await liveRes.json()).toEqual({ ok: true, plugin: 'fixture' });

    // 3. Unload fixture plugin -> removes icon, view, <link>, falls back to Settings, API returns 404
    await core.unload('fixture');

    await expect(page.getByTestId('fixture-icon')).toHaveCount(0);
    await expect(page.getByTestId('fixture-view')).toHaveCount(0);
    await expect(page.locator('link[data-reef-plugin="fixture"]')).toHaveCount(
      0,
    );
    await expect(page.getByTestId('settings-view')).toBeVisible();

    const afterUnloadRes = await fetch(`${core.url}/api/fixture/ping`);
    expect(afterUnloadRes.status).toBe(404);

    expect(pageErrors).toEqual([]);
  } finally {
    await core.close();
    await rm(tempDir, { recursive: true, force: true });
  }
});

const SETTINGS_EXT_WEB_JS = `
import { defineComponent, h } from 'vue';
import { definePlugin } from '@warmsea/reef';
import { settingsSectionSlot } from '@warmsea/reef-web';

const CustomPanel = defineComponent({
  name: 'CustomSettingsSection',
  setup() {
    return () =>
      h('div', { 'data-testid': 'ext-settings-panel' }, 'Extension Settings Panel');
  },
});

export default definePlugin({
  id: 'ext',
  name: 'Extension Settings Plugin',
  version: '1.0.0',
  contributesTo: [settingsSectionSlot],
  activate(ctx) {
    ctx.inject(settingsSectionSlot, {
      id: 'ext-config',
      label: 'Extension Config',
      group: 'Extensions',
      order: 10,
      component: CustomPanel,
    });
  },
});
`;

test('Settings UI supports hot load, dependent cascade unload dialog, reload, config persistence, and settingsSectionSlot injection', async ({
  page,
}) => {
  const tempDir = await mkdtemp(join(tmpdir(), 'reef-web-settings-e2e-'));
  const dataDir = join(tempDir, 'data');
  const extJs = join(tempDir, 'ext-web.js');
  await writeFile(extJs, SETTINGS_EXT_WEB_JS, 'utf8');

  const sharedSvc = defineService<{ ok: boolean }>('e2e:shared');

  const makePlugins = () => {
    const provider = definePlugin({
      id: 'provider',
      name: 'Provider Plugin',
      version: '1.0.0',
      provides: [sharedSvc],
      activate(ctx) {
        ctx.provide(sharedSvc, { ok: true });
      },
    });

    const consumer = definePlugin({
      id: 'consumer',
      name: 'Consumer Plugin',
      version: '1.0.0',
      requires: [sharedSvc],
      activate(ctx) {
        ctx.require(sharedSvc);
      },
    });

    const ext = definePlugin({
      id: 'ext',
      name: 'Extension Plugin',
      version: '1.0.0',
      contributesTo: [webBundleSlot],
      activate(ctx) {
        ctx.inject(webBundleSlot, { entryFile: extJs });
      },
    });

    return [provider, consumer, ext];
  };

  let core = await createReefServer({
    webDir: resolveWebDistDir(),
    port: 0,
    dataDir,
    plugins: makePlugins(),
  });

  const pageErrors: string[] = [];
  page.on('pageerror', (err) => pageErrors.push(err.message));

  try {
    await page.goto(core.url);
    await expect(page).toHaveTitle('Reef');
    await expect(page.getByTestId('settings-view')).toBeVisible();
    await expect(page.getByTestId('plugin-item-provider')).toBeVisible();
    await expect(page.getByTestId('plugin-dependents-provider')).toContainText(
      'consumer',
    );

    // 1. External plugin injects a Settings sidebar section
    await expect(page.getByTestId('settings-nav-ext-config')).toBeVisible();
    await page.getByTestId('settings-nav-ext-config').click();
    await expect(page).toHaveURL(/\/settings\/ext-config$/);
    await expect(page.getByTestId('ext-settings-panel')).toBeVisible();

    // Unloading ext while viewing its settings section removes it and falls back to /settings/plugins
    await core.unload('ext');
    await expect(page.getByTestId('settings-nav-ext-config')).toHaveCount(0);
    await expect(page).toHaveURL(/\/settings\/plugins$/);
    await expect(page.getByTestId('plugins-settings')).toBeVisible();

    // 2. Load ext back from the Plugins UI
    await expect(page.getByTestId('plugin-load-ext')).toBeVisible();
    await page.getByTestId('plugin-load-ext').click();
    await expect(page.getByTestId('plugin-status-ext')).toHaveText('active');
    await expect(page.getByTestId('settings-nav-ext-config')).toBeVisible();

    // 3. Reload provider from the Plugins UI -> stays active with consumer
    await page.getByTestId('plugin-reload-provider').click();
    await expect(page.getByTestId('plugin-status-provider')).toHaveText(
      'active',
    );
    await expect(page.getByTestId('plugin-status-consumer')).toHaveText(
      'active',
    );

    // 4. Unload provider -> prompts cascade Dialog listing consumer -> confirm unloads both
    await page.getByTestId('plugin-unload-provider').click();
    await expect(page.getByTestId('cascade-unload-dialog')).toBeVisible();
    await expect(page.getByTestId('cascade-dependents')).toContainText(
      'consumer',
    );
    await page.getByTestId('cascade-confirm').click();

    await expect(page.getByTestId('plugin-status-provider')).toHaveText(
      'unloaded',
    );
    await expect(page.getByTestId('plugin-status-consumer')).toHaveText(
      'unloaded',
    );

    // 5. Restart ReefServer with same dataDir -> provider and consumer remain unloaded
    await core.close();
    core = await createReefServer({
      webDir: resolveWebDistDir(),
      port: 0,
      dataDir,
      plugins: makePlugins(),
    });

    await page.goto(`${core.url}/settings/plugins`);
    await expect(page.getByTestId('plugin-status-provider')).toHaveText(
      'unloaded',
    );
    await expect(page.getByTestId('plugin-status-consumer')).toHaveText(
      'unloaded',
    );
    await expect(page.getByTestId('plugin-status-ext')).toHaveText('active');

    expect(pageErrors).toEqual([]);
  } finally {
    await core.close();
    await rm(tempDir, { recursive: true, force: true });
  }
});
