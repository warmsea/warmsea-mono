import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { definePlugin } from '@warmsea/reef';
import { createOctoCore } from '../dist/index.js';
import { httpRouteSlot, webBundleSlot } from '../dist/server.js';

const FIXTURE_WEB_JS = `
import { defineComponent, h, ref } from 'vue';
import { Button } from '@warmsea/ui-vue';
import { definePlugin } from '@warmsea/reef';
import { appBarSlot, viewSlot } from '@warmsea/octo-core/web';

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
  const tempDir = await mkdtemp(join(tmpdir(), 'octo-core-e2e-'));
  const dataDir = join(tempDir, 'data');
  const fixtureJs = join(tempDir, 'fixture-web.js');
  const fixtureCss = join(tempDir, 'fixture-web.css');

  await writeFile(fixtureJs, FIXTURE_WEB_JS, 'utf8');
  await writeFile(fixtureCss, FIXTURE_WEB_CSS, 'utf8');

  const core = await createOctoCore({ port: 0, dataDir });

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
    // 1. Open shell with zero plugins -> verify single importmap before module script + empty state
    await page.goto(core.url);
    await expect(page.getByTestId('octo-empty-state')).toBeVisible();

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
    await expect(page.getByTestId('octo-empty-state')).toBeHidden();

    // Verify plugin <link> stylesheet was injected and applied
    const cssLink = page.locator('link[data-octo-plugin="fixture"]');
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

    // 3. Unload fixture plugin -> removes icon, view, <link>, restores empty state, API returns 404
    await core.unload('fixture');

    await expect(page.getByTestId('fixture-icon')).toHaveCount(0);
    await expect(page.getByTestId('fixture-view')).toHaveCount(0);
    await expect(page.locator('link[data-octo-plugin="fixture"]')).toHaveCount(
      0,
    );
    await expect(page.getByTestId('octo-empty-state')).toBeVisible();

    const afterUnloadRes = await fetch(`${core.url}/api/fixture/ping`);
    expect(afterUnloadRes.status).toBe(404);

    expect(pageErrors).toEqual([]);
  } finally {
    await core.close();
    await rm(tempDir, { recursive: true, force: true });
  }
});
