import { addons } from 'storybook/manager-api';

addons.setConfig({
  layoutCustomisations: {
    showPanel: ({ storyId }, defaultValue) =>
      [
        'warmsea-app-bar--demos',
        'warmsea-button--demos',
        'warmsea-dialog--demos',
        'warmsea-heading--demos',
        'warmsea-icon-button--demos',
        'warmsea-input--demos',
        'warmsea-menu--demos',
        'warmsea-select--demos',
        'warmsea-text--demos',
        'warmsea-textarea--demos',
        'warmsea-tooltip--demos',
      ].includes(storyId ?? '')
        ? false
        : defaultValue,
  },
});
