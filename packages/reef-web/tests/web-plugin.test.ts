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
  settingsSectionSlot,
  viewSlot,
  webShellService,
  type ReefWebPluginProps,
} from '@warmsea/reef-web';
import { webPlugin } from '../src/web/web-plugin.js';
import { bootstrapReefWeb } from '../src/web/bootstrap.js';

let mountEl: HTMLDivElement;
const cleanups: (() => Promise<void>)[] = [];

// jsdom does not implement HTMLDialogElement.showModal/close natively
if (
  typeof HTMLDialogElement !== 'undefined' &&
  typeof HTMLDialogElement.prototype.showModal !== 'function'
) {
  HTMLDialogElement.prototype.showModal = function showModal(
    this: HTMLDialogElement,
  ) {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.removeAttribute('open');
    this.dispatchEvent(new Event('close'));
  };
}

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
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ revision: 0, plugins: [] }),
    })),
  );
});

afterEach(async () => {
  while (cleanups.length > 0) {
    const fn = cleanups.pop()!;
    await fn();
  }
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.head.querySelectorAll('link[data-reef-plugin]').forEach((el) => {
    el.remove();
  });
});

async function createShellReef(): Promise<Reef> {
  const reef = createReef();
  await reef.load(webPlugin, {
    protected: true,
    config: { mountTarget: mountEl, apiBaseUrl: 'http://127.0.0.1:3789' },
  });
  cleanups.push(async () => {
    await reef.dispose();
  });
  await flushUi();
  return reef;
}

describe('webPlugin', () => {
  it('renders built-in bottom Settings AppBar item and Plugins section by default', async () => {
    await createShellReef();

    expect(
      mountEl.querySelector(
        '.wui-app-bar__group--bottom [data-testid="settings-icon"]',
      ),
    ).not.toBeNull();
    expect(
      mountEl.querySelector('[data-testid="settings-view"]'),
    ).not.toBeNull();
    expect(
      mountEl.querySelector('[data-testid="settings-nav-plugins"]'),
    ).not.toBeNull();
    expect(
      mountEl.querySelector('[data-testid="plugins-settings"]'),
    ).not.toBeNull();
    expect(window.location.pathname).toBe('/settings/plugins');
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
        const typedProps = props as unknown as ReefWebPluginProps;
        return () =>
          h(
            'div',
            { 'data-testid': 'alpha-view' },
            `Alpha (${typedProps.pluginId})`,
          );
      },
    });

    const ExtraBottomIcon = defineComponent({
      name: 'ExtraBottomIcon',
      setup() {
        return () => h('span', { 'data-testid': 'extra-bottom-icon' }, 'E');
      },
    });

    const ExtraView = defineComponent({
      name: 'ExtraView',
      setup() {
        return () => h('div', { 'data-testid': 'extra-view' }, 'Extra');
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

    const extraPlugin = definePlugin({
      id: 'extra',
      contributesTo: [appBarSlot, viewSlot],
      activate(ctx) {
        ctx.inject(appBarSlot, {
          id: 'extra-nav',
          label: 'Extra',
          viewId: 'extra',
          placement: 'bottom',
          order: 10,
          component: ExtraBottomIcon,
        });
        ctx.inject(viewSlot, {
          id: 'extra',
          title: 'Extra',
          order: 10,
          component: ExtraView,
        });
      },
    });

    await reef.load(alphaPlugin);
    await reef.load(extraPlugin);
    await flushUi();

    expect(
      mountEl
        .querySelector('[data-testid="alpha-icon"]')
        ?.getAttribute('data-active'),
    ).toBe('true');
    expect(
      mountEl.querySelector(
        '.wui-app-bar__group--bottom [data-testid="extra-bottom-icon"]',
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

    // Unload Beta -> falls back to built-in Settings view
    await reef.unload('beta');
    await flushUi();
    expect(
      mountEl.querySelector('[data-testid="settings-view"]'),
    ).not.toBeNull();
    expect(window.location.pathname).toBe('/settings/plugins');
  });

  it('bootstrapReefWeb updates document.title from GET /api/health and defaults to Reef when omitted or unreachable', async () => {
    class FakeEventSource {
      constructor(public url: string) {}
      addEventListener() {}
      close() {}
    }
    vi.stubGlobal('EventSource', FakeEventSource);

    // 1. Custom appName from /api/health
    document.title = 'Initial';
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith('/api/health')) {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              ok: true,
              status: 'healthy',
              appName: 'Coral Studio',
              plugins: {},
            }),
          };
        }
        return {
          ok: true,
          status: 200,
          json: async () => ({ revision: 0, plugins: [] }),
        };
      }),
    );

    const customRuntime = await bootstrapReefWeb({
      mountTarget: mountEl,
      apiBaseUrl: 'http://127.0.0.1:3789',
    });
    expect(document.title).toBe('Coral Studio');
    await customRuntime.dispose();

    // 2. Omitted appName defaults to Reef
    document.title = 'Stale Title';
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith('/api/health')) {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              ok: true,
              status: 'healthy',
              plugins: {},
            }),
          };
        }
        return {
          ok: true,
          status: 200,
          json: async () => ({ revision: 0, plugins: [] }),
        };
      }),
    );

    const omittedRuntime = await bootstrapReefWeb({
      mountTarget: mountEl,
      apiBaseUrl: 'http://127.0.0.1:3789',
    });
    expect(document.title).toBe('Reef');
    await omittedRuntime.dispose();

    // 3. Unreachable /api/health defaults to Reef without failing bootstrap
    document.title = 'Stale Title';
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith('/api/health')) {
          throw new Error('network error');
        }
        return {
          ok: true,
          status: 200,
          json: async () => ({ revision: 0, plugins: [] }),
        };
      }),
    );

    const unreachableRuntime = await bootstrapReefWeb({
      mountTarget: mountEl,
      apiBaseUrl: 'http://127.0.0.1:3789',
    });
    cleanups.push(async () => {
      await unreachableRuntime.dispose();
    });
    expect(document.title).toBe('Reef');
  });

  it('bootstrapReefWeb protects webPlugin and syncs plugin.loaded / plugin.unloaded SSE', async () => {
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
    const runtime = await bootstrapReefWeb({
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
        'link[data-reef-plugin="dyn"]',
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
      'link[data-reef-plugin="dyn"]',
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
      document.head.querySelector('link[data-reef-plugin="dyn"]'),
    ).toBeNull();
    expect(
      mountEl.querySelector('[data-testid="settings-view"]'),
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

    const runtime = await bootstrapReefWeb({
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

    const runtime = await bootstrapReefWeb({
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
    const initialFetchCount = fetchMock.mock.calls.length;
    expect(initialFetchCount).toBeGreaterThanOrEqual(1);
    expect(runtime.reef.has('alpha')).toBe(true);

    // Initial EventSource open must not duplicate the bootstrap fetch
    emitSse('open');
    await flushUi();
    expect(fetchMock).toHaveBeenCalledTimes(initialFetchCount);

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
      expect(fetchMock.mock.calls.length).toBeGreaterThan(initialFetchCount);
      expect(runtime.reef.has('alpha')).toBe(false);
      expect(runtime.reef.has('beta')).toBe(true);
    });
    await flushUi();
    expect(mountEl.querySelector('[data-testid="alpha-view"]')).toBeNull();
    expect(mountEl.querySelector('[data-testid="beta-view"]')).not.toBeNull();
  });

  it('reactively renders settingsSectionSlot entries with grouping, URL sync, and unload fallback', async () => {
    const reef = await createShellReef();

    const CustomSettingsPanel = defineComponent({
      name: 'CustomSettingsPanel',
      props: {
        pluginId: { type: String, required: true },
        shell: { type: Object, required: true },
      },
      setup(props) {
        return () =>
          h(
            'div',
            { 'data-testid': 'custom-settings-panel' },
            `Custom settings from ${props.pluginId}`,
          );
      },
    });

    const customPlugin = definePlugin({
      id: 'custom-ext',
      contributesTo: [settingsSectionSlot],
      activate(ctx) {
        ctx.inject(settingsSectionSlot, {
          id: 'appearance',
          label: 'Appearance',
          group: 'Workspace',
          order: 10,
          component: CustomSettingsPanel,
        });
      },
    });

    await reef.load(customPlugin);
    await flushUi();

    expect(
      mountEl.querySelector('[data-testid="settings-group-Workspace"]'),
    ).not.toBeNull();
    const appearanceLink = mountEl.querySelector<HTMLAnchorElement>(
      '[data-testid="settings-nav-appearance"]',
    );
    expect(appearanceLink).not.toBeNull();

    appearanceLink!.dispatchEvent(
      new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 }),
    );
    await flushUi();

    expect(window.location.pathname).toBe('/settings/appearance');
    expect(
      mountEl.querySelector('[data-testid="custom-settings-panel"]')
        ?.textContent,
    ).toBe('Custom settings from custom-ext');

    // Unload plugin -> sidebar item disappears and Settings falls back to plugins
    await reef.unload('custom-ext');
    await flushUi();

    expect(
      mountEl.querySelector('[data-testid="settings-nav-appearance"]'),
    ).toBeNull();
    expect(window.location.pathname).toBe('/settings/plugins');
    expect(
      mountEl.querySelector('[data-testid="plugins-settings"]'),
    ).not.toBeNull();
  });

  it('preserves direct navigation to a plugin-contributed /settings/<id> route until plugins load and falls back on unload', async () => {
    class FakeEventSource {
      constructor(public url: string) {}
      addEventListener() {}
      close() {}
    }

    window.history.replaceState(null, '', '/settings/chat');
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
              id: 'other',
              status: 'active',
              web: { jsUrl: '/api/plugins/other/web.js', revision: 1 },
            },
            {
              id: 'chat',
              status: 'active',
              web: { jsUrl: '/api/plugins/chat/web.js', revision: 1 },
            },
          ],
        }),
      })),
    );

    const otherPlugin = definePlugin({
      id: 'other',
      contributesTo: [settingsSectionSlot],
      activate(ctx) {
        ctx.inject(settingsSectionSlot, {
          id: 'other',
          label: 'Other',
          group: 'Plugins',
          order: 5,
          component: defineComponent({
            setup: () => () =>
              h('div', { 'data-testid': 'other-settings-panel' }, 'Other'),
          }),
        });
      },
    });

    const chatPlugin = definePlugin({
      id: 'chat',
      contributesTo: [appBarSlot, viewSlot, settingsSectionSlot],
      activate(ctx) {
        ctx.inject(appBarSlot, { id: 'chat', label: 'Chat', viewId: 'chat' });
        ctx.inject(viewSlot, {
          id: 'chat',
          title: 'Chat',
          order: 0,
          component: defineComponent({
            setup: () => () => h('div', { 'data-testid': 'chat-view' }, 'Chat'),
          }),
        });
        ctx.inject(settingsSectionSlot, {
          id: 'chat',
          label: 'Chat',
          group: 'Plugins',
          order: 10,
          component: defineComponent({
            setup: () => () =>
              h(
                'div',
                { 'data-testid': 'chat-settings-panel' },
                'Chat Settings',
              ),
          }),
        });
      },
    });

    const runtime = await bootstrapReefWeb({
      mountTarget: mountEl,
      apiBaseUrl: 'http://127.0.0.1:3789',
      importModule: async (url) => {
        if (url.includes('/other/')) return { default: otherPlugin };
        if (url.includes('/chat/')) return { default: chatPlugin };
        throw new Error(`Unexpected module URL: ${url}`);
      },
    });
    cleanups.push(async () => {
      await runtime.dispose();
    });

    await flushUi();

    expect(window.location.pathname).toBe('/settings/chat');
    expect(
      mountEl.querySelector('[data-testid="chat-settings-panel"]'),
    ).not.toBeNull();
    expect(
      mountEl
        .querySelector('[data-testid="settings-nav-chat"]')
        ?.getAttribute('aria-current'),
    ).toBe('page');

    // Unloading chat after it matched still falls back to /settings/plugins
    await runtime.reef.unload('chat');
    await flushUi();

    expect(window.location.pathname).toBe('/settings/plugins');
    expect(
      mountEl.querySelector('[data-testid="plugins-settings"]'),
    ).not.toBeNull();
  });

  it('falls back to /settings/plugins for an unknown /settings/<id> route once initial plugin sync completes', async () => {
    class FakeEventSource {
      constructor(public url: string) {}
      addEventListener() {}
      close() {}
    }

    window.history.replaceState(null, '', '/settings/nonexistent');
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
              id: 'chat',
              status: 'active',
              web: { jsUrl: '/api/plugins/chat/web.js', revision: 1 },
            },
          ],
        }),
      })),
    );

    const chatPlugin = definePlugin({
      id: 'chat',
      contributesTo: [settingsSectionSlot],
      activate(ctx) {
        ctx.inject(settingsSectionSlot, {
          id: 'chat',
          label: 'Chat',
          group: 'Plugins',
          order: 10,
          component: defineComponent({
            setup: () => () =>
              h(
                'div',
                { 'data-testid': 'chat-settings-panel' },
                'Chat Settings',
              ),
          }),
        });
      },
    });

    const runtime = await bootstrapReefWeb({
      mountTarget: mountEl,
      apiBaseUrl: 'http://127.0.0.1:3789',
      importModule: async () => ({ default: chatPlugin }),
    });
    cleanups.push(async () => {
      await runtime.dispose();
    });

    await flushUi();

    expect(window.location.pathname).toBe('/settings/plugins');
    expect(
      mountEl.querySelector('[data-testid="plugins-settings"]'),
    ).not.toBeNull();
  });

  it('PluginsSettings prompts with cascade dialog on 409 dependent_plugins_active and calls unload with cascade: true', async () => {
    let pluginsState = [
      {
        id: 'server',
        name: 'Server',
        version: '0.1.0',
        status: 'active',
        protected: true,
        provides: ['reef:server:info'],
        requires: [],
        optional: [],
        dependents: [],
        basePaths: [],
        health: { status: 'healthy' },
      },
      {
        id: 'provider',
        name: 'Provider',
        version: '1.0.0',
        status: 'active',
        protected: false,
        provides: ['svc:shared'],
        requires: [],
        optional: [],
        dependents: ['consumer'],
        basePaths: [],
        health: { status: 'healthy' },
      },
      {
        id: 'consumer',
        name: 'Consumer',
        version: '1.0.0',
        status: 'active',
        protected: false,
        provides: [],
        requires: ['svc:shared'],
        optional: [],
        dependents: [],
        basePaths: [],
        health: { status: 'healthy' },
      },
    ];

    const calls: { url: string; method: string; body?: string }[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL, init?: RequestInit) => {
        const url = String(input);
        const method = init?.method ?? 'GET';
        const body = typeof init?.body === 'string' ? init.body : undefined;
        calls.push({ url, method, body });

        if (method === 'GET' && url.endsWith('/api/plugins')) {
          return {
            ok: true,
            status: 200,
            json: async () => ({ revision: 1, plugins: pluginsState }),
          };
        }

        if (method === 'POST' && url.endsWith('/api/plugins/provider/unload')) {
          const parsed = body
            ? (JSON.parse(body) as { cascade?: boolean })
            : {};
          if (!parsed.cascade) {
            return {
              ok: false,
              status: 409,
              json: async () => ({
                error: 'dependent_plugins_active',
                message: 'Dependent plugins active.',
                dependents: ['consumer'],
              }),
            };
          }
          pluginsState = pluginsState.map((p) =>
            p.id === 'provider' || p.id === 'consumer'
              ? { ...p, status: 'unloaded', dependents: [], health: undefined }
              : p,
          ) as typeof pluginsState;
          return {
            ok: true,
            status: 200,
            json: async () => ({ unloaded: ['consumer', 'provider'] }),
          };
        }

        return { ok: true, status: 200, json: async () => ({}) };
      }),
    );

    await createShellReef();

    await vi.waitFor(() => {
      expect(
        mountEl.querySelector('[data-testid="plugin-item-provider"]'),
      ).not.toBeNull();
    });

    expect(
      mountEl.querySelector('[data-testid="plugin-protected-server"]'),
    ).not.toBeNull();
    expect(
      mountEl.querySelector('[data-testid="plugin-unload-server"]'),
    ).toBeNull();
    expect(
      mountEl.querySelector('[data-testid="plugin-dependents-provider"]')
        ?.textContent,
    ).toContain('consumer');

    // Click Unload on provider -> 409 opens cascade dialog
    mountEl
      .querySelector<HTMLButtonElement>(
        '[data-testid="plugin-unload-provider"]',
      )!
      .click();

    await vi.waitFor(() => {
      const dialog = mountEl.querySelector<HTMLDialogElement>(
        '[data-testid="cascade-unload-dialog"]',
      );
      expect(dialog?.hasAttribute('open')).toBe(true);
    });
    expect(
      mountEl.querySelector('[data-testid="cascade-dependents"]')?.textContent,
    ).toContain('consumer');

    // Confirm cascade unload
    mountEl
      .querySelector<HTMLButtonElement>('[data-testid="cascade-confirm"]')!
      .click();

    await vi.waitFor(() => {
      expect(
        mountEl.querySelector('[data-testid="plugin-status-provider"]')
          ?.textContent,
      ).toContain('unloaded');
      expect(
        mountEl.querySelector('[data-testid="plugin-status-consumer"]')
          ?.textContent,
      ).toContain('unloaded');
    });

    expect(
      calls.some(
        (c) =>
          c.method === 'POST' &&
          c.url.endsWith('/api/plugins/provider/unload') &&
          c.body === JSON.stringify({ cascade: true }),
      ),
    ).toBe(true);
  });
});
