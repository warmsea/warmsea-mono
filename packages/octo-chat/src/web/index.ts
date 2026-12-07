import '@warmsea/ui-ai/style.css';
import './style.css';
import { appBarSlot, viewSlot } from '@warmsea/reef-web';
import { definePlugin, type ReefPlugin } from '@warmsea/reef';
import ChatIcon from './ChatIcon.vue';
import ChatView from './ChatView.vue';

export {
  ApiError,
  createChatApiClient,
  type ChatApiClient,
  type ChatApiClientOptions,
  type CreateConversationResponse,
  type SubmitTurnResponse,
} from './client.js';
export { default as ChatIcon } from './ChatIcon.vue';
export { default as ChatView } from './ChatView.vue';

export const chatWebPlugin: ReefPlugin = definePlugin({
  id: 'chat',
  name: 'Chat',
  version: '0.1.0',
  contributesTo: [appBarSlot, viewSlot],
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
  },
});

export default chatWebPlugin;
