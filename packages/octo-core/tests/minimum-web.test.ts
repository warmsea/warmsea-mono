// @vitest-environment jsdom
import { defineComponent, h, nextTick, onMounted, onUnmounted, ref } from 'vue';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createReef,
  definePlugin,
  PluginProtectedError,
  type Reef,
} from '@warmsea/reef';
import {
  appBarSlot,
  viewSlot,
  webShellService,
  type OctoWebPluginProps,
} from '@warmsea/octo-core/web';
import { minimumWebPlugin } from '../src/web/minimum-web.js';
import { bootstrapOctoWeb } from '../src/web/bootstrap.js';

let mountEl: HTMLDivElement;
const cleanups: (() => Promise<void>)[] = [];

async function flushUi(): Promise<void> {
  await nextTick();
  await Promise.resolve();
  await nextTick();
}

beforeEach(() => {
  window.history.replaceState(null, '', '/');
  mountEl = document.createElement('div');
  mountEl.id = 'app';
  document.body.innerHTML = '';
  document.body.appendChild(mountEl);
});

afterEach(async () => {
  while (cleanups.length > 0) {
    const fn = cleanups.pop()!;
    await fn();
  }
  vi.restoreAllMocks();
  document.head.querySelectorAll('link[data-octo-plugin]').forEach((el) => {
    el.remove();
  });
});

async function createShellReef(): Promise<Reef> {
  const reef = createReef();
  await reef.load(minimumWebPlugin, {
    protected: true,
    config: { mountTarget: mountEl, apiBaseUrl: 'http://127.0.0.1:3789' },
  });
  cleanups.push(async () => {
    await reef.dispose();
  });
  await flushUi();
  return reef;
}

describe('minimumWebPlugin', () => {
  it('renders clean empty state when zero views are injected', async () => {
    await createShellReef();

    const empty = mountEl.querySelector('[data-testid="octo-empty-state"]');
    expect(empty).not.toBeNull();
    expect(empty?.textContent).toContain('No views loaded');
    expect(mountEl.querySelectorAll('.wui-app-bar__link')).toHaveLength(0);
  });

  it('reactively updates AppBar top/bottom items, dynamic #icon slot, and workspace views', async () => {
    const reef = await createShellReef();

    const AlphaIcon = defineComponent({
      name: 'AlphaIcon',
      props: { active: { type: Boolean, default: false } },
      setup(props) {
        return () =>
          h(
            'span',
            {
              'data-testid': 'alpha-icon',
              'data-active': String(props.active),
            },
            'A',
          );
      },
    });

    const AlphaView = defineComponent({
      name: 'AlphaView',
      props: {
        pluginId: { type: String, required: true },
        shell: { type: Object, required: true },
      },
      setup(props) {
        const typedProps = props as unknown as OctoWebPluginProps;
        return () =>
          h(
            'div',
            { 'data-testid': 'alpha-view' },
            `Alpha (${typedProps.pluginId})`,
          );
      },
    });

    const SettingsIcon = defineComponent({
      name: 'SettingsIcon',
      setup() {
        return () => h('span', { 'data-testid': 'settings-icon' }, 'S');
      },
    });

    const SettingsView = defineComponent({
      name: 'SettingsView',
      setup() {
        return () => h('div', { 'data-testid': 'settings-view' }, 'Settings');
      },
    });

    const alphaPlugin = definePlugin({
      id: 'alpha',
      contributesTo: [appBarSlot, viewSlot],
      activate(ctx) {
        ctx.inject(appBarSlot, {
          id: 'alpha-nav',
          label: 'Alpha',
          viewId: 'alpha',
          order: 1,
          component: AlphaIcon,
        });
        ctx.inject(viewSlot, {
          id: 'alpha',
          title: 'Alpha',
          order: 1,
          component: AlphaView,
        });
      },
    });

    const settingsPlugin = definePlugin({
      id: 'settings',
      contributesTo: [appBarSlot, viewSlot],
      activate(ctx) {
        ctx.inject(appBarSlot, {
          id: 'settings-nav',
          label: 'Settings',
          viewId: 'settings',
          placement: 'bottom',
          order: 10,
          component: SettingsIcon,
        });
        ctx.inject(viewSlot, {
          id: 'settings',
          title: 'Settings',
          order: 10,
          component: SettingsView,
        });
      },
    });

    await reef.load(alphaPlugin);
    await reef.load(settingsPlugin);
    await flushUi();

    expect(
      mountEl.querySelector('[data-testid="octo-empty-state"]'),
    ).toBeNull();
    expect(
      mountEl
        .querySelector('[data-testid="alpha-icon"]')
        ?.getAttribute('data-active'),
    ).toBe('true');
    expect(
      mountEl.querySelector(
        '.wui-app-bar__group--bottom [data-testid="settings-icon"]',
      ),
    ).not.toBeNull();
    expect(
      mountEl.querySelector('[data-testid="alpha-view"]')?.textContent,
    ).toBe('Alpha (alpha)');
  });

  it('supports History API pushState navigation and popstate Back/Forward', async () => {
    const reef = await createShellReef();
    const shell = reef.service(webShellService)!;
    const seenChanges: (string | undefined)[] = [];
    const unsubscribe = shell.onActiveViewChange((id) => seenChanges.push(id));
    cleanups.push(async () => unsubscribe());

    const makePlugin = (id: string, label: string, order: number) =>
      definePlugin({
        id,
        contributesTo: [appBarSlot, viewSlot],
        activate(ctx) {
          ctx.inject(appBarSlot, { id, label, viewId: id, order });
          ctx.inject(viewSlot, {
            id,
            title: label,
            order,
            component: defineComponent({
              setup: () => () =>
                h('div', { 'data-testid': `view-${id}` }, label),
            }),
          });
        },
      });

    await reef.load(makePlugin('first', 'First', 1));
    await reef.load(makePlugin('second', 'Second', 2));
    await flushUi();

    expect(window.location.pathname).toBe('/first');
    expect(mountEl.querySelector('[data-testid="view-first"]')).not.toBeNull();

    // Click second AppBar link -> pushState to /second
    const secondLink = mountEl.querySelector<HTMLAnchorElement>(
      'a[aria-label="Second"]',
    );
    expect(secondLink).not.toBeNull();
    secondLink!.dispatchEvent(
      new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 }),
    );
    await flushUi();

    expect(window.location.pathname).toBe('/second');
    expect(shell.activeViewId).toBe('second');
    expect(mountEl.querySelector('[data-testid="view-second"]')).not.toBeNull();

    // Programmatic subPath navigation -> /first/threads/42
    shell.setActiveView('first', 'threads/42');
    await flushUi();
    expect(window.location.pathname).toBe('/first/threads/42');
    expect(shell.activeViewId).toBe('first');

    // Simulate browser Back to /second via popstate
    window.history.replaceState({ viewId: 'second' }, '', '/second');
    window.dispatchEvent(new PopStateEvent('popstate'));
    await flushUi();
    expect(shell.activeViewId).toBe('second');
    expect(mountEl.querySelector('[data-testid="view-second"]')).not.toBeNull();

    // Simulate browser Forward to /first/threads/42 via popstate
    window.history.replaceState({ viewId: 'first' }, '', '/first/threads/42');
    window.dispatchEvent(new PopStateEvent('popstate'));
    await flushUi();
    expect(shell.activeViewId).toBe('first');
    expect(mountEl.querySelector('[data-testid="view-first"]')).not.toBeNull();
    expect(seenChanges).toContain('second');
    expect(seenChanges).toContain('first');
  });

  it('preserves state in KeepAlive across view switches and destroys cached instances immediately on unload', async () => {
    const reef = await createShellReef();
    const shell = reef.service(webShellService)!;

    let alphaMounts = 0;
    let alphaUnmounts = 0;

    const AlphaStateful = defineComponent({
      setup() {
        const count = ref(0);
        onMounted(() => {
          alphaMounts += 1;
        });
        onUnmounted(() => {
          alphaUnmounts += 1;
        });
        return () =>
          h('div', { 'data-testid': 'alpha-stateful' }, [
            h('span', { 'data-testid': 'alpha-count' }, String(count.value)),
            h(
              'button',
              {
                'data-testid': 'alpha-inc',
                onClick: () => {
                  count.value += 1;
                },
              },
              '+1',
            ),
          ]);
      },
    });

    const alphaPlugin = definePlugin({
      id: 'alpha',
      contributesTo: [appBarSlot, viewSlot],
      activate(ctx) {
        ctx.inject(appBarSlot, { id: 'alpha', label: 'Alpha', order: 1 });
        ctx.inject(viewSlot, {
          id: 'alpha',
          title: 'Alpha',
          order: 1,
          component: AlphaStateful,
        });
      },
    });

    const betaPlugin = definePlugin({
      id: 'beta',
      contributesTo: [appBarSlot, viewSlot],
      activate(ctx) {
        ctx.inject(appBarSlot, { id: 'beta', label: 'Beta', order: 2 });
        ctx.inject(viewSlot, {
          id: 'beta',
          title: 'Beta',
          order: 2,
          component: defineComponent({
            setup: () => () => h('div', { 'data-testid': 'beta-view' }, 'Beta'),
          }),
        });
      },
    });

    await reef.load(alphaPlugin);
    await reef.load(betaPlugin);
    await flushUi();

    expect(alphaMounts).toBe(1);
    expect(alphaUnmounts).toBe(0);

    // Mutate state in Alpha
    mountEl
      .querySelector<HTMLButtonElement>('[data-testid="alpha-inc"]')!
      .click();
    await flushUi();
    expect(
      mountEl.querySelector('[data-testid="alpha-count"]')?.textContent,
    ).toBe('1');

    // Switch to Beta -> Alpha stays cached in KeepAlive
    shell.setActiveView('beta');
    await flushUi();
    expect(mountEl.querySelector('[data-testid="beta-view"]')).not.toBeNull();
    expect(alphaUnmounts).toBe(0);

    // Switch back to Alpha -> counter state is preserved and no remount occurred
    shell.setActiveView('alpha');
    await flushUi();
    expect(alphaMounts).toBe(1);
    expect(
      mountEl.querySelector('[data-testid="alpha-count"]')?.textContent,
    ).toBe('1');

    // Switch to Beta again, then unload Alpha while Alpha is backgrounded in KeepAlive
    shell.setActiveView('beta');
    await flushUi();
    expect(alphaUnmounts).toBe(0);

    await reef.unload('alpha');
    await flushUi();
    // Cached KeepAlive instance MUST be destroyed immediately on unload
    expect(alphaUnmounts).toBe(1);
    expect(mountEl.querySelector('[data-testid="beta-view"]')).not.toBeNull();

    // Unload Beta -> back to empty state
    await reef.unload('beta');
    await flushUi();
    expect(
      mountEl.querySelector('[data-testid="octo-empty-state"]'),
    ).not.toBeNull();
    expect(window.location.pathname).toBe('/');
  });

  it('bootstrapOctoWeb protects minimumWebPlugin and syncs plugin.loaded / plugin.unloaded SSE', async () => {
    const sseListeners = new Map<string, ((ev: Event) => void)[]>();
    class FakeEventSource {
      closed = false;
      constructor(public url: string) {}
      addEventListener(type: string, listener: (ev: Event) => void) {
        const list = sseListeners.get(type) ?? [];
        list.push(listener);
        sseListeners.set(type, list);
      }
      close() {
        this.closed = true;
      }
    }

    vi.stubGlobal('EventSource', FakeEventSource);
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: true,
        status: 200,
        json: async () => ({ revision: 0, plugins: [] }),
      })),
    );

    const dynamicPlugin = definePlugin({
      id: 'dyn',
      contributesTo: [appBarSlot, viewSlot],
      activate(ctx) {
        ctx.inject(appBarSlot, { id: 'dyn', label: 'Dynamic', viewId: 'dyn' });
        ctx.inject(viewSlot, {
          id: 'dyn',
          title: 'Dynamic',
          component: defineComponent({
            setup: () => () =>
              h('div', { 'data-testid': 'dyn-view' }, 'Dynamic View'),
          }),
        });
      },
    });

    const importedUrls: string[] = [];
    const runtime = await bootstrapOctoWeb({
      mountTarget: mountEl,
      apiBaseUrl: 'http://127.0.0.1:3789',
      importModule: async (url) => {
        importedUrls.push(url);
        return { default: dynamicPlugin };
      },
    });
    cleanups.push(async () => {
      await runtime.dispose();
    });

    // Protected web plugin cannot be unloaded
    await expect(runtime.reef.unload('web')).rejects.toBeInstanceOf(
      PluginProtectedError,
    );

    // Emit plugin.loaded SSE event
    for (const listener of sseListeners.get('plugin.loaded') ?? []) {
      listener(
        new MessageEvent('plugin.loaded', {
          data: JSON.stringify({
            type: 'plugin.loaded',
            revision: 1,
            plugin: {
              id: 'dyn',
              status: 'active',
              protected: false,
              provides: [],
              requires: [],
              optional: [],
              basePaths: [],
              web: {
                jsUrl: '/api/plugins/dyn/web.js',
                cssUrl: '/api/plugins/dyn/web.css',
                revision: 1,
              },
            },
          }),
        }),
      );
    }

    // Trigger load event on the injected <link> so jsdom resolves immediately
    await vi.waitFor(() => {
      const link = document.head.querySelector<HTMLLinkElement>(
        'link[data-octo-plugin="dyn"]',
      );
      expect(link).not.toBeNull();
      link!.dispatchEvent(new Event('load'));
    });

    await vi.waitFor(() => {
      expect(mountEl.querySelector('[data-testid="dyn-view"]')).not.toBeNull();
    });

    expect(importedUrls).toEqual([
      'http://127.0.0.1:3789/api/plugins/dyn/web.js?v=1',
    ]);
    const injectedLink = document.head.querySelector<HTMLLinkElement>(
      'link[data-octo-plugin="dyn"]',
    );
    expect(injectedLink?.getAttribute('href')).toBe(
      'http://127.0.0.1:3789/api/plugins/dyn/web.css?v=1',
    );

    // Emit plugin.unloaded SSE event
    for (const listener of sseListeners.get('plugin.unloaded') ?? []) {
      listener(
        new MessageEvent('plugin.unloaded', {
          data: JSON.stringify({
            type: 'plugin.unloaded',
            revision: 2,
            pluginId: 'dyn',
          }),
        }),
      );
    }

    await vi.waitFor(() => {
      expect(mountEl.querySelector('[data-testid="dyn-view"]')).toBeNull();
    });
    expect(
      document.head.querySelector('link[data-octo-plugin="dyn"]'),
    ).toBeNull();
    expect(
      mountEl.querySelector('[data-testid="octo-empty-state"]'),
    ).not.toBeNull();
  });

  it('isolates per-plugin load failures during initial bootstrap so remaining plugins still load', async () => {
    class FakeEventSource {
      constructor(public url: string) {}
      addEventListener() {}
      close() {}
    }

    vi.stubGlobal('EventSource', FakeEventSource);
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: true,
        status: 200,
        json: async () => ({
          revision: 1,
          plugins: [
            {
              id: 'broken',
              status: 'active',
              web: { jsUrl: '/api/plugins/broken/web.js', revision: 1 },
            },
            {
              id: 'healthy',
              status: 'active',
              web: { jsUrl: '/api/plugins/healthy/web.js', revision: 1 },
            },
          ],
        }),
      })),
    );

    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    const healthyPlugin = definePlugin({
      id: 'healthy',
      contributesTo: [appBarSlot, viewSlot],
      activate(ctx) {
        ctx.inject(appBarSlot, {
          id: 'healthy',
          label: 'Healthy',
          viewId: 'healthy',
        });
        ctx.inject(viewSlot, {
          id: 'healthy',
          title: 'Healthy',
          component: defineComponent({
            setup: () => () =>
              h('div', { 'data-testid': 'healthy-view' }, 'Healthy View'),
          }),
        });
      },
    });

    const runtime = await bootstrapOctoWeb({
      mountTarget: mountEl,
      apiBaseUrl: 'http://127.0.0.1:3789',
      importModule: async (url) => {
        if (url.includes('/broken/')) {
          throw new Error('broken plugin bundle failed');
        }
        return { default: healthyPlugin };
      },
    });
    cleanups.push(async () => {
      await runtime.dispose();
    });

    await flushUi();

    expect(runtime.reef.has('broken')).toBe(false);
    expect(runtime.reef.has('healthy')).toBe(true);
    expect(
      mountEl.querySelector('[data-testid="healthy-view"]'),
    ).not.toBeNull();
    expect(errorSpy).toHaveBeenCalled();
  });

  it('re-syncs GET /api/plugins on EventSource reconnect without duplicating initial fetch', async () => {
    const sseListeners = new Map<string, ((ev: Event) => void)[]>();
    class FakeEventSource {
      constructor(public url: string) {}
      addEventListener(type: string, listener: (ev: Event) => void) {
        const list = sseListeners.get(type) ?? [];
        list.push(listener);
        sseListeners.set(type, list);
      }
      close() {}
    }

    const emitSse = (type: string) => {
      for (const listener of sseListeners.get(type) ?? []) {
        listener(new Event(type));
      }
    };

    const makeSimplePlugin = (id: string, label: string) =>
      definePlugin({
        id,
        contributesTo: [appBarSlot, viewSlot],
        activate(ctx) {
          ctx.inject(appBarSlot, { id, label, viewId: id });
          ctx.inject(viewSlot, {
            id,
            title: label,
            component: defineComponent({
              setup: () => () =>
                h('div', { 'data-testid': `${id}-view` }, label),
            }),
          });
        },
      });

    let serverPlugins = [
      {
        id: 'alpha',
        status: 'active',
        web: { jsUrl: '/api/plugins/alpha/web.js', revision: 1 },
      },
    ];

    const fetchMock = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ revision: 1, plugins: serverPlugins }),
    }));

    vi.stubGlobal('EventSource', FakeEventSource);
    vi.stubGlobal('fetch', fetchMock);

    const alphaPlugin = makeSimplePlugin('alpha', 'Alpha');
    const betaPlugin = makeSimplePlugin('beta', 'Beta');

    const runtime = await bootstrapOctoWeb({
      mountTarget: mountEl,
      apiBaseUrl: 'http://127.0.0.1:3789',
      importModule: async (url) => {
        if (url.includes('/alpha/')) return { default: alphaPlugin };
        if (url.includes('/beta/')) return { default: betaPlugin };
        throw new Error(`Unexpected module URL: ${url}`);
      },
    });
    cleanups.push(async () => {
      await runtime.dispose();
    });

    await flushUi();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(runtime.reef.has('alpha')).toBe(true);

    // Initial EventSource open must not duplicate the bootstrap fetch
    emitSse('open');
    await flushUi();
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Simulate server changes during disconnect: alpha unloaded, beta loaded
    serverPlugins = [
      {
        id: 'beta',
        status: 'active',
        web: { jsUrl: '/api/plugins/beta/web.js', revision: 2 },
      },
    ];

    // Connection drops, then reconnects
    emitSse('error');
    emitSse('open');

    await vi.waitFor(() => {
      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(runtime.reef.has('alpha')).toBe(false);
      expect(runtime.reef.has('beta')).toBe(true);
    });
    await flushUi();
    expect(mountEl.querySelector('[data-testid="alpha-view"]')).toBeNull();
    expect(mountEl.querySelector('[data-testid="beta-view"]')).not.toBeNull();
  });
});
