import { resolve } from 'node:path';
import vue from '@vitejs/plugin-vue';
import { defineConfig } from 'vite';

const packageDir = import.meta.dirname;

const SHARED_EXTERNALS = [
  'vue',
  '@warmsea/ui-vue',
  '@warmsea/ui-ai',
  '@warmsea/reef',
  '@warmsea/octo-core/web',
] as const;

export default defineConfig({
  root: packageDir,
  plugins: [vue()],
  build: {
    outDir: resolve(packageDir, 'dist/web'),
    emptyOutDir: true,
    cssCodeSplit: false,
    lib: {
      entry: resolve(packageDir, 'src/web/index.ts'),
      formats: ['es'],
      fileName: () => 'index.js',
      cssFileName: 'style',
    },
    rollupOptions: {
      external: [...SHARED_EXTERNALS],
    },
  },
});
