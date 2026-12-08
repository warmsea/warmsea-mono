import {
  computed,
  createApp,
  defineComponent,
  h,
  markRaw,
  ref,
  shallowRef,
  type Component,
} from 'vue';
import {
  definePlugin,
  type PluginContext,
  type ReefPlugin,
  type SlotEntry,
} from '@warmsea/reef';
import {
  appBarSlot,
  settingsSectionSlot,
  viewSlot,
  webShellService,
  type AppBarSlotItem,
  type SettingsSectionSlotItem,
  type ViewSlotItem,
  type WebShellService,
} from '@warmsea/reef-web';
import AppShell, { type ResolvedViewEntry } from './AppShell.vue';
import PluginsSettings from './PluginsSettings.vue';
import SettingsIcon from './SettingsIcon.vue';
import SettingsView, { type ResolvedSettingsSection } from './SettingsView.vue';

const SETTINGS_VIEW_ID = 'settings';
const DEFAULT_SETTINGS_SECTION_ID = 'plugins';

export interface WebConfig {
  readonly mountTarget?: string | Element;
  readonly apiBaseUrl?: string;
  readonly initialSyncPromise?: Promise<void>;
}

export interface ParsedRoutePath {
  readonly viewId: string | undefined;
  readonly subPath: string;
}

export function parseRoutePath(pathname: string): ParsedRoutePath {
  const trimmed = pathname.replace(/^\/+/, '');
  if (!trimmed) {
    return { viewId: undefined, subPath: '' };
  }
  const slashIndex = trimmed.indexOf('/');
  const rawViewId = slashIndex === -1 ? trimmed : trimmed.slice(0, slashIndex);
  const subPath = slashIndex === -1 ? '' : trimmed.slice(slashIndex + 1);
  let viewId: string;
  try {
    viewId = decodeURIComponent(rawViewId);
  } catch {
    viewId = rawViewId;
  }
  return { viewId: viewId || undefined, subPath };
}

export function buildRoutePath(viewId: string, subPath?: string): string {
  const encodedId = encodeURIComponent(viewId);
  const cleanSub = subPath ? subPath.replace(/^\/+/, '') : '';
  return cleanSub ? `/${encodedId}/${cleanSub}` : `/${encodedId}`;
}

function decodeFirstSegment(subPath: string): string | undefined {
  const first = subPath.replace(/^\/+/, '').split('/')[0];
  if (!first) return undefined;
  try {
    return decodeURIComponent(first);
  } catch {
    return first;
  }
}

function resolveMountElement(target: string | Element | undefined): Element {
  if (target && typeof target !== 'string') {
    return target;
  }
  const selector = target ?? '#app';
  const el = document.querySelector(selector);
  if (!el) {
    throw new Error(`Mount target "${selector}" not found in document.`);
  }
  return el;
}

export const webPlugin: ReefPlugin<WebConfig | undefined> = definePlugin({
  id: 'web',
  name: 'Web Shell',
  version: '0.1.0',
  provides: [webShellService],
  collects: [appBarSlot, viewSlot, settingsSectionSlot],
  contributesTo: [appBarSlot, viewSlot, settingsSectionSlot],

  activate(ctx: PluginContext<WebConfig | undefined>) {
    const config = ctx.config ?? {};
    const apiBaseUrl =
      config.apiBaseUrl ??
      (typeof window !== 'undefined' ? window.location.origin : '');

    const appBarEntries = shallowRef<readonly SlotEntry<AppBarSlotItem>[]>([]);
    const viewEntries = shallowRef<readonly SlotEntry<ViewSlotItem>[]>([]);
    const settingsSectionEntries = shallowRef<
      readonly SlotEntry<SettingsSectionSlotItem>[]
    >([]);

    const initialPath =
      typeof window !== 'undefined'
        ? parseRoutePath(window.location.pathname)
        : { viewId: undefined, subPath: '' };

    const initialRequestedSettingsSectionId =
      initialPath.viewId === SETTINGS_VIEW_ID
        ? decodeFirstSegment(initialPath.subPath)
        : undefined;

    const requestedViewId = ref<string | undefined>(initialPath.viewId);
    const activeViewId = ref<string | undefined>(undefined);
    const activeSubPath = ref<string>(initialPath.subPath);
    const pendingSettingsSectionId = ref<string | undefined>(
      initialRequestedSettingsSectionId &&
        initialRequestedSettingsSectionId !== DEFAULT_SETTINGS_SECTION_ID
        ? initialRequestedSettingsSectionId
        : undefined,
    );
    let disposed = false;
    const listeners = new Set<(viewId: string | undefined) => void>();
    const wrapperCache = new Map<string, Component>();

    function notifyActiveViewChange(nextId: string | undefined): void {
      for (const listener of [...listeners]) {
        try {
          listener(nextId);
        } catch {
          // ignore listener errors
        }
      }
    }

    const resolvedSettingsSections = computed<
      readonly ResolvedSettingsSection[]
    >(() =>
      [...settingsSectionEntries.value]
        .sort((a, b) => (a.value.order ?? 0) - (b.value.order ?? 0))
        .map((entry) => ({
          id: entry.value.id,
          pluginId: entry.pluginId,
          item: entry.value,
          component: markRaw(entry.value.component as Component),
        })),
    );

    function resolveFallbackSettingsSectionId(): string | undefined {
      const sections = resolvedSettingsSections.value;
      if (sections.some((s) => s.id === DEFAULT_SETTINGS_SECTION_ID)) {
        return DEFAULT_SETTINGS_SECTION_ID;
      }
      return sections[0]?.id;
    }

    const activeSettingsSectionId = computed<string | undefined>(() => {
      const requested = decodeFirstSegment(activeSubPath.value);
      if (
        requested &&
        resolvedSettingsSections.value.some((s) => s.id === requested)
      ) {
        return requested;
      }
      if (pendingSettingsSectionId.value !== undefined) {
        return undefined;
      }
      return resolveFallbackSettingsSectionId();
    });

    function setActiveViewInternal(
      nextId: string | undefined,
      historyMode: 'none' | 'push' | 'replace',
      subPath?: string,
    ): void {
      let resolvedSubPath = subPath;
      if (nextId === SETTINGS_VIEW_ID) {
        const candidate = resolvedSubPath
          ? decodeFirstSegment(resolvedSubPath)
          : undefined;
        const valid =
          candidate !== undefined &&
          resolvedSettingsSections.value.some((s) => s.id === candidate);
        if (valid) {
          if (pendingSettingsSectionId.value === candidate) {
            pendingSettingsSectionId.value = undefined;
          }
        } else if (
          candidate !== undefined &&
          pendingSettingsSectionId.value === candidate
        ) {
          resolvedSubPath = candidate;
        } else {
          resolvedSubPath = resolveFallbackSettingsSectionId() ?? '';
        }
      }

      const changed = activeViewId.value !== nextId;
      activeViewId.value = nextId;
      activeSubPath.value = resolvedSubPath ?? '';

      if (typeof window !== 'undefined' && historyMode !== 'none') {
        const nextUrl = nextId ? buildRoutePath(nextId, resolvedSubPath) : '/';
        if (window.location.pathname !== nextUrl) {
          if (historyMode === 'push') {
            window.history.pushState(
              { viewId: nextId, subPath: resolvedSubPath ?? '' },
              '',
              nextUrl,
            );
          } else {
            window.history.replaceState(
              { viewId: nextId, subPath: resolvedSubPath ?? '' },
              '',
              nextUrl,
            );
          }
        }
      }

      if (changed) {
        notifyActiveViewChange(nextId);
      }
    }

    const shell: WebShellService = {
      get activeViewId() {
        return activeViewId.value;
      },
      apiBaseUrl,
      setActiveView(viewId: string, subPath?: string) {
        pendingSettingsSectionId.value = undefined;
        requestedViewId.value = viewId;
        const exists = viewEntries.value.some((e) => e.value.id === viewId);
        setActiveViewInternal(exists ? viewId : undefined, 'push', subPath);
      },
      onActiveViewChange(listener) {
        listeners.add(listener);
        return () => {
          listeners.delete(listener);
        };
      },
    };

    ctx.provide(webShellService, shell);

    const SettingsViewHost = markRaw(
      defineComponent({
        name: 'ReefSettingsViewHost',
        setup() {
          return () =>
            h(SettingsView, {
              sections: resolvedSettingsSections.value,
              activeSectionId: activeSettingsSectionId.value,
              shell,
              onSelect: (sectionId: string) => {
                shell.setActiveView(SETTINGS_VIEW_ID, sectionId);
              },
            });
        },
      }),
    );

    ctx.inject(appBarSlot, {
      id: SETTINGS_VIEW_ID,
      label: 'Settings',
      placement: 'bottom',
      order: 1000,
      viewId: SETTINGS_VIEW_ID,
      component: markRaw(SettingsIcon),
    });

    ctx.inject(viewSlot, {
      id: SETTINGS_VIEW_ID,
      title: 'Settings',
      order: 1000,
      component: SettingsViewHost,
    });

    ctx.inject(settingsSectionSlot, {
      id: DEFAULT_SETTINGS_SECTION_ID,
      label: 'Plugins',
      order: 0,
      component: markRaw(PluginsSettings),
    });

    function getOrCreateWrapper(entry: SlotEntry<ViewSlotItem>): {
      keepAliveName: string;
      wrapper: Component;
    } {
      const keepAliveName = `reef-view-${entry.id}`;
      let wrapper = wrapperCache.get(entry.id);
      if (!wrapper) {
        const pluginId = entry.pluginId;
        const ViewComponent = entry.value.component as Component;
        wrapper = markRaw(
          defineComponent({
            name: keepAliveName,
            setup() {
              return () =>
                h(ViewComponent, {
                  pluginId,
                  shell,
                });
            },
          }),
        );
        wrapperCache.set(entry.id, wrapper);
      }
      return { keepAliveName, wrapper };
    }

    const sortedAppBarItems = computed<readonly AppBarSlotItem[]>(() =>
      [...appBarEntries.value]
        .sort((a, b) => (a.value.order ?? 0) - (b.value.order ?? 0))
        .map((e) => e.value),
    );

    const topItems = computed<readonly AppBarSlotItem[]>(() =>
      sortedAppBarItems.value.filter((item) => item.placement !== 'bottom'),
    );

    const bottomItems = computed<readonly AppBarSlotItem[]>(() =>
      sortedAppBarItems.value.filter((item) => item.placement === 'bottom'),
    );

    const resolvedViews = computed<readonly ResolvedViewEntry[]>(() =>
      [...viewEntries.value]
        .sort((a, b) => (a.value.order ?? 0) - (b.value.order ?? 0))
        .map((entry) => {
          const { keepAliveName, wrapper } = getOrCreateWrapper(entry);
          return {
            id: entry.value.id,
            title: entry.value.title,
            keepAliveName,
            wrapper,
          };
        }),
    );

    const activeKeepAliveIds = computed<readonly string[]>(() =>
      resolvedViews.value.map((v) => v.keepAliveName),
    );

    const activeView = computed<ResolvedViewEntry | undefined>(() =>
      resolvedViews.value.find((v) => v.id === activeViewId.value),
    );

    const activeAppBarId = computed<string | undefined>(() => {
      const currentViewId = activeViewId.value;
      if (!currentViewId) return undefined;
      const matched = sortedAppBarItems.value.find(
        (item) => (item.viewId ?? item.id) === currentViewId,
      );
      return matched?.id;
    });

    function syncSettingsSections(
      entries: readonly SlotEntry<SettingsSectionSlotItem>[],
    ): void {
      settingsSectionEntries.value = entries;
      if (activeViewId.value !== SETTINGS_VIEW_ID) {
        return;
      }
      const pending = pendingSettingsSectionId.value;
      if (pending !== undefined) {
        if (resolvedSettingsSections.value.some((s) => s.id === pending)) {
          pendingSettingsSectionId.value = undefined;
          setActiveViewInternal(SETTINGS_VIEW_ID, 'none', pending);
        }
        return;
      }
      const currentSection = decodeFirstSegment(activeSubPath.value);
      const stillValid =
        currentSection !== undefined &&
        resolvedSettingsSections.value.some((s) => s.id === currentSection);
      if (!stillValid) {
        const fallback = resolveFallbackSettingsSectionId();
        setActiveViewInternal(SETTINGS_VIEW_ID, 'replace', fallback);
      }
    }

    function syncViews(entries: readonly SlotEntry<ViewSlotItem>[]): void {
      const currentIds = new Set(entries.map((e) => e.id));
      for (const cachedId of [...wrapperCache.keys()]) {
        if (!currentIds.has(cachedId)) {
          wrapperCache.delete(cachedId);
        }
      }
      viewEntries.value = entries;

      const views = resolvedViews.value;
      if (views.length === 0) {
        const hadActive = activeViewId.value !== undefined;
        setActiveViewInternal(undefined, hadActive ? 'replace' : 'none');
        return;
      }

      const requested = requestedViewId.value;
      if (requested && views.some((v) => v.id === requested)) {
        const historyMode =
          requested === SETTINGS_VIEW_ID && !activeSubPath.value
            ? 'replace'
            : 'none';
        setActiveViewInternal(requested, historyMode, activeSubPath.value);
        return;
      }

      if (
        activeViewId.value &&
        views.some((v) => v.id === activeViewId.value) &&
        !(
          requested === undefined &&
          activeViewId.value === SETTINGS_VIEW_ID &&
          views[0]!.id !== SETTINGS_VIEW_ID
        )
      ) {
        return;
      }

      const fallback = views[0]!.id;
      requestedViewId.value =
        fallback === SETTINGS_VIEW_ID ? undefined : fallback;
      setActiveViewInternal(fallback, 'replace');
    }

    const appBarView = ctx.slot(appBarSlot);
    appBarEntries.value = appBarView.entries();
    appBarView.subscribe((entries) => {
      appBarEntries.value = entries;
    });

    const settingsSectionView = ctx.slot(settingsSectionSlot);
    syncSettingsSections(settingsSectionView.entries());
    settingsSectionView.subscribe((entries) => {
      syncSettingsSections(entries);
    });

    const viewSlotView = ctx.slot(viewSlot);
    syncViews(viewSlotView.entries());
    viewSlotView.subscribe((entries) => {
      syncViews(entries);
    });

    function handleAppBarActivate(
      item: AppBarSlotItem,
      event: MouseEvent,
    ): void {
      if (
        event.defaultPrevented ||
        event.button !== 0 ||
        event.metaKey ||
        event.ctrlKey ||
        event.shiftKey ||
        event.altKey
      ) {
        return;
      }
      event.preventDefault();
      const targetViewId = item.viewId ?? item.id;
      shell.setActiveView(targetViewId);
    }

    function handlePopState(): void {
      pendingSettingsSectionId.value = undefined;
      const parsed = parseRoutePath(window.location.pathname);
      requestedViewId.value = parsed.viewId;
      const views = resolvedViews.value;
      if (parsed.viewId && views.some((v) => v.id === parsed.viewId)) {
        setActiveViewInternal(parsed.viewId, 'none', parsed.subPath);
      } else if (!parsed.viewId && views.length > 0) {
        setActiveViewInternal(views[0]!.id, 'none');
      } else {
        setActiveViewInternal(undefined, 'none');
      }
    }

    if (config.initialSyncPromise) {
      void config.initialSyncPromise.finally(() => {
        if (disposed) return;
        const pending = pendingSettingsSectionId.value;
        if (pending === undefined) return;
        pendingSettingsSectionId.value = undefined;
        if (activeViewId.value !== SETTINGS_VIEW_ID) return;
        if (resolvedSettingsSections.value.some((s) => s.id === pending)) {
          setActiveViewInternal(SETTINGS_VIEW_ID, 'none', pending);
        } else {
          const fallback = resolveFallbackSettingsSectionId();
          setActiveViewInternal(SETTINGS_VIEW_ID, 'replace', fallback);
        }
      });
    }

    if (typeof window !== 'undefined') {
      window.addEventListener('popstate', handlePopState);
    }

    const RootComponent = defineComponent({
      name: 'ReefWebRoot',
      setup() {
        return () =>
          h(AppShell, {
            topItems: topItems.value,
            bottomItems: bottomItems.value,
            activeAppBarId: activeAppBarId.value,
            activeView: activeView.value,
            activeKeepAliveIds: activeKeepAliveIds.value,
            onActivate: handleAppBarActivate,
          });
      },
    });

    const mountEl = resolveMountElement(config.mountTarget);
    const app = createApp(RootComponent);
    app.mount(mountEl);

    ctx.onDispose(() => {
      disposed = true;
      if (typeof window !== 'undefined') {
        window.removeEventListener('popstate', handlePopState);
      }
      app.unmount();
      wrapperCache.clear();
      listeners.clear();
    });
  },
});
