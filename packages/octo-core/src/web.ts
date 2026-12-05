import {
  defineService,
  defineSlot,
  type ServiceToken,
  type SlotToken,
} from '@warmsea/reef';

export interface AppBarSlotItem {
  readonly id: string;
  readonly label: string;
  readonly icon?: string;
  readonly order?: number;
  readonly placement?: 'top' | 'bottom';
  readonly viewId?: string;
  readonly component?: unknown;
}

export interface ViewSlotItem {
  readonly id: string;
  readonly title: string;
  readonly route?: string;
  readonly order?: number;
  readonly component: unknown;
}

export interface SettingsSectionSlotItem {
  readonly id: string;
  readonly label: string;
  readonly group?: string;
  readonly order?: number;
  readonly icon?: string;
  readonly component: unknown;
}

export interface WebShellService {
  readonly activeViewId: string | undefined;
  readonly apiBaseUrl: string;
  setActiveView(viewId: string, subPath?: string): void;
  onActiveViewChange(
    listener: (viewId: string | undefined) => void,
  ): () => void;
}

export interface OctoWebPluginProps {
  readonly pluginId: string;
  readonly shell: WebShellService;
}

export const appBarSlot: SlotToken<AppBarSlotItem> =
  defineSlot<AppBarSlotItem>('octo:web:app-bar');

export const viewSlot: SlotToken<ViewSlotItem> =
  defineSlot<ViewSlotItem>('octo:web:views');

export const settingsSectionSlot: SlotToken<SettingsSectionSlotItem> =
  defineSlot<SettingsSectionSlotItem>('octo:web:settings-sections');

export const webShellService: ServiceToken<WebShellService> =
  defineService<WebShellService>('octo:web:shell');
