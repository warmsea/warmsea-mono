import { addons } from 'storybook/manager-api';

addons.setConfig({
  layoutCustomisations: {
    showPanel: ({ storyId }, defaultValue) =>
      [
        'warmsea-ai-agent-turn--demos',
        'warmsea-ai-approval-card--demos',
        'warmsea-ai-chat-input--demos',
        'warmsea-ai-chat-transcript--demos',
        'warmsea-ai-markdown-content--demos',
        'warmsea-ai-reasoning-block--demos',
        'warmsea-ai-tool-activity--demos',
        'warmsea-ai-user-message--demos',
      ].includes(storyId ?? '')
        ? false
        : defaultValue,
  },
});
