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
  viewSlot,
  webShellService,
  type AppBarSlotItem,
  type ViewSlotItem,
  type WebShellService,
} from '@warmsea/octo-core/web';
import AppShell, { type ResolvedViewEntry } from './AppShell.vue';

export interface MinimumWebConfig {
  readonly mountTarget?: string | Element;
  readonly apiBaseUrl?: string;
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

export const minimumWebPlugin: ReefPlugin<MinimumWebConfig | undefined> =
  definePlugin({
    id: 'web',
    name: 'Minimum Web Shell',
    version: '0.1.0',
    provides: [webShellService],
    collects: [appBarSlot, viewSlot],

    activate(ctx: PluginContext<MinimumWebConfig | undefined>) {
      const config = ctx.config ?? {};
      const apiBaseUrl =
        config.apiBaseUrl ??
        (typeof window !== 'undefined' ? window.location.origin : '');

      const appBarEntries = shallowRef<readonly SlotEntry<AppBarSlotItem>[]>(
        [],
      );
      const viewEntries = shallowRef<readonly SlotEntry<ViewSlotItem>[]>([]);

      const initialPath =
        typeof window !== 'undefined'
          ? parseRoutePath(window.location.pathname)
          : { viewId: undefined, subPath: '' };

      const requestedViewId = ref<string | undefined>(initialPath.viewId);
      const activeViewId = ref<string | undefined>(undefined);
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

      function setActiveViewInternal(
        nextId: string | undefined,
        historyMode: 'none' | 'push' | 'replace',
        subPath?: string,
      ): void {
        const changed = activeViewId.value !== nextId;
        activeViewId.value = nextId;

        if (typeof window !== 'undefined' && historyMode !== 'none') {
          const nextUrl = nextId ? buildRoutePath(nextId, subPath) : '/';
          if (window.location.pathname !== nextUrl) {
            if (historyMode === 'push') {
              window.history.pushState(
                { viewId: nextId, subPath: subPath ?? '' },
                '',
                nextUrl,
              );
            } else {
              window.history.replaceState(
                { viewId: nextId, subPath: subPath ?? '' },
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

      function getOrCreateWrapper(entry: SlotEntry<ViewSlotItem>): {
        keepAliveName: string;
        wrapper: Component;
      } {
        const keepAliveName = `octo-view-${entry.id}`;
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
          setActiveViewInternal(requested, 'none');
          return;
        }

        if (
          activeViewId.value &&
          views.some((v) => v.id === activeViewId.value)
        ) {
          return;
        }

        const fallback = views[0]!.id;
        requestedViewId.value = fallback;
        setActiveViewInternal(fallback, 'replace');
      }

      const appBarView = ctx.slot(appBarSlot);
      appBarEntries.value = appBarView.entries();
      appBarView.subscribe((entries) => {
        appBarEntries.value = entries;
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
        const parsed = parseRoutePath(window.location.pathname);
        requestedViewId.value = parsed.viewId;
        const views = resolvedViews.value;
        if (parsed.viewId && views.some((v) => v.id === parsed.viewId)) {
          setActiveViewInternal(parsed.viewId, 'none');
        } else if (!parsed.viewId && views.length > 0) {
          setActiveViewInternal(views[0]!.id, 'none');
        } else {
          setActiveViewInternal(undefined, 'none');
        }
      }

      if (typeof window !== 'undefined') {
        window.addEventListener('popstate', handlePopState);
      }

      const RootComponent = defineComponent({
        name: 'OctoMinimumWebRoot',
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
        if (typeof window !== 'undefined') {
          window.removeEventListener('popstate', handlePopState);
        }
        app.unmount();
        wrapperCache.clear();
        listeners.clear();
      });
    },
  });
