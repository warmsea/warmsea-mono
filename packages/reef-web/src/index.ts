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

export interface ReefWebPluginProps {
  readonly pluginId: string;
  readonly shell: WebShellService;
}

export const appBarSlot: SlotToken<AppBarSlotItem> =
  defineSlot<AppBarSlotItem>('reef:web:app-bar');

export const viewSlot: SlotToken<ViewSlotItem> =
  defineSlot<ViewSlotItem>('reef:web:views');

export const settingsSectionSlot: SlotToken<SettingsSectionSlotItem> =
  defineSlot<SettingsSectionSlotItem>('reef:web:settings-sections');

export const webShellService: ServiceToken<WebShellService> =
  defineService<WebShellService>('reef:web:shell');
