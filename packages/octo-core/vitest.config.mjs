import { resolve } from 'node:path';
import vue from '@vitejs/plugin-vue';

export default {
  plugins: [vue()],
  resolve: {
    alias: {
      '@warmsea/octo-core/web': resolve(import.meta.dirname, 'src/web.ts'),
    },
  },
  test: {
    include: ['tests/**/*.test.ts'],
  },
};
