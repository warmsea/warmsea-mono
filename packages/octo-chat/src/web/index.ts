import '@warmsea/ui-ai/style.css';
import './style.css';
import { appBarSlot, settingsSectionSlot, viewSlot } from '@warmsea/reef-web';
import { definePlugin, type ReefPlugin } from '@warmsea/reef';
import ChatIcon from './ChatIcon.vue';
import ChatSettingsSection from './ChatSettingsSection.vue';
import ChatView from './ChatView.vue';

export {
  ApiError,
  createChatApiClient,
  type ChatApiClient,
  type ChatApiClientOptions,
  type ChatSettingsDto,
  type CreateConversationResponse,
  type SubmitTurnResponse,
  type UpdateChatSettingsRequestDto,
} from './client.js';
export { default as ChatIcon } from './ChatIcon.vue';
export { default as ChatSettingsSection } from './ChatSettingsSection.vue';
export { default as ChatView } from './ChatView.vue';

export const chatWebPlugin: ReefPlugin = definePlugin({
  id: 'chat',
  name: 'Chat',
  version: '0.1.0',
  contributesTo: [appBarSlot, viewSlot, settingsSectionSlot],
  activate(ctx) {
    ctx.inject(appBarSlot, {
      id: 'chat',
      label: 'Chat',
      viewId: 'chat',
      order: 0,
      component: ChatIcon,
    });
    ctx.inject(viewSlot, {
      id: 'chat',
      title: 'Chat',
      order: 0,
      component: ChatView,
    });
    ctx.inject(settingsSectionSlot, {
      id: 'chat',
      label: 'Chat',
      group: 'Plugins',
      order: 10,
      component: ChatSettingsSection,
    });
  },
});

export default chatWebPlugin;
