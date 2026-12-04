import { resolve } from 'node:path';
import vue from '@vitejs/plugin-vue';
import { build, defineConfig, type Plugin } from 'vite';

const packageDir = import.meta.dirname;
const webRoot = resolve(packageDir, 'src/web');
const webOutDir = resolve(packageDir, 'dist/web');
const sharedOutDir = resolve(webOutDir, 'assets/shared');

const SHARED_IMPORT_MAP = {
  imports: {
    vue: '/assets/shared/vue.js',
    '@warmsea/ui-vue': '/assets/shared/ui-vue.js',
    '@warmsea/ui-ai': '/assets/shared/ui-ai.js',
    '@warmsea/reef': '/assets/shared/reef.js',
    '@warmsea/octo-core/web': '/assets/shared/octo-core-web.js',
  },
} as const;

const SHARED_SPECIFIERS = new Set<string>(
  Object.keys(SHARED_IMPORT_MAP.imports),
);

interface SharedShimSpec {
  readonly fileName: string;
  readonly source: string;
  readonly external: readonly string[];
}

const SHARED_SHIMS: readonly SharedShimSpec[] = [
  {
    fileName: 'vue.js',
    source: "export * from 'vue';\n",
    external: [],
  },
  {
    fileName: 'ui-vue.js',
    source: "export * from '@warmsea/ui-vue';\n",
    external: ['vue'],
  },
  {
    fileName: 'ui-ai.js',
    source: "export * from '@warmsea/ui-ai';\n",
    external: ['vue', '@warmsea/ui-vue'],
  },
  {
    fileName: 'reef.js',
    source: "export * from '@warmsea/reef';\n",
    external: [],
  },
  {
    fileName: 'octo-core-web.js',
    source: `export * from ${JSON.stringify(resolve(packageDir, 'src/web.ts'))};\n`,
    external: ['@warmsea/reef'],
  },
];

function virtualEntryPlugin(virtualId: string, source: string): Plugin {
  const resolvedId = `\0${virtualId}`;
  return {
    name: `octo-virtual-shim:${virtualId}`,
    resolveId(id) {
      if (id === virtualId) return resolvedId;
      return undefined;
    },
    load(id) {
      if (id === resolvedId) return source;
      return undefined;
    },
  };
}

function w2ImportMapAndShimsPlugin(): Plugin {
  let builtShims = false;
  return {
    name: 'octo-w2-import-map-and-shims',
    enforce: 'post',
    transformIndexHtml: {
      order: 'post',
      handler(html) {
        // Strip any existing importmap tags and place a single canonical importmap
        // immediately after <head> so it always precedes any <script type="module">.
        const stripped = html.replace(
          /\s*<script\s+type="importmap">[\s\S]*?<\/script>\s*/gi,
          '\n',
        );
        const importMapTag = `    <script type="importmap">\n${JSON.stringify(SHARED_IMPORT_MAP, null, 2)}\n    </script>`;
        return stripped.replace(/<head([^>]*)>/i, `<head$1>\n${importMapTag}`);
      },
    },
    async closeBundle() {
      if (builtShims) return;
      builtShims = true;
      for (const shim of SHARED_SHIMS) {
        const virtualId = `virtual:octo-shared-${shim.fileName}`;
        await build({
          configFile: false,
          root: packageDir,
          logLevel: 'warn',
          define: {
            'process.env.NODE_ENV': '"production"',
            __VUE_OPTIONS_API__: 'true',
            __VUE_PROD_DEVTOOLS__: 'false',
            __VUE_PROD_HYDRATION_MISMATCH_DETAILS__: 'false',
          },
          plugins: [virtualEntryPlugin(virtualId, shim.source)],
          build: {
            outDir: sharedOutDir,
            emptyOutDir: false,
            minify: true,
            cssCodeSplit: false,
            rollupOptions: {
              input: virtualId,
              preserveEntrySignatures: 'strict',
              external: [...shim.external],
              output: {
                format: 'es',
                entryFileNames: shim.fileName,
              },
            },
          },
        });
      }
    },
  };
}

export default defineConfig({
  root: webRoot,
  base: '/',
  plugins: [vue(), w2ImportMapAndShimsPlugin()],
  build: {
    outDir: webOutDir,
    emptyOutDir: true,
    cssCodeSplit: false,
    rollupOptions: {
      external: (id) => SHARED_SPECIFIERS.has(id),
    },
  },
});
