import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cp, mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';

const require = createRequire(import.meta.url);

async function checkPackage() {
  assert.equal(globalThis.Bun?.version, '1.4.3');
  const node = process.env.NODE ?? 'node';
  const base = resolve('.artifacts', 'package');
  await mkdir(base, { recursive: true });
  const temp = await mkdtemp(join(base, 'run-'));
  try {
    execFileSync(process.execPath, ['pm', 'pack', '--destination', temp], {
      stdio: 'pipe',
    });
    const archive = (await readdir(temp)).find((n) => n.endsWith('.tgz'));
    assert.ok(archive);

    const dest = join(temp, 'node_modules', '@warmsea', 'octo-chat');
    await mkdir(dest, { recursive: true });
    execFileSync('tar', [
      '-xf',
      join(temp, archive),
      '--strip-components=1',
      '-C',
      dest,
    ]);

    await cp(
      dirname(require.resolve('zod/package.json')),
      join(temp, 'node_modules', 'zod'),
      { recursive: true },
    );

    for (const pkg of [
      '@warmsea/reef',
      '@warmsea/reef-server',
      '@warmsea/reef-web',
      '@warmsea/octo-agent-sdk',
    ]) {
      const pkgRoot = dirname(require.resolve(`${pkg}/package.json`));
      const pkgDest = join(temp, 'node_modules', ...pkg.split('/'));
      await mkdir(pkgDest, { recursive: true });
      await cp(join(pkgRoot, 'package.json'), join(pkgDest, 'package.json'));
      await cp(join(pkgRoot, 'dist'), join(pkgDest, 'dist'), {
        recursive: true,
      });
    }

    await writeFile(join(temp, 'package.json'), '{"type":"module"}');
    await writeFile(
      join(temp, 'surface.mjs'),
      `import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { isBuiltin, registerHooks } from 'node:module';
import { resolve } from 'node:path';

const importMapBrowserStubs = new Map([
  [
    'vue',
    'export const Comment = Symbol("Comment"); export const Fragment = Symbol("Fragment"); export const Text = Symbol("Text"); export const computed = (fn) => ({ value: fn }); export const createBlock = () => ({}); export const createCommentVNode = () => ({}); export const createElementBlock = () => ({}); export const createElementVNode = () => ({}); export const createTextVNode = () => ({}); export const createVNode = () => ({}); export const defineComponent = (c) => c; export const guardReactiveProps = (p) => p; export const h = () => ({}); export const inject = () => undefined; export const mergeProps = (...a) => Object.assign({}, ...a); export const nextTick = () => Promise.resolve(); export const normalizeClass = (c) => c; export const normalizeProps = (p) => p; export const normalizeStyle = (s) => s; export const onActivated = () => {}; export const onBeforeUnmount = () => {}; export const onDeactivated = () => {}; export const onMounted = () => {}; export const openBlock = () => {}; export const ref = (v) => ({ value: v }); export const renderList = () => []; export const renderSlot = () => ({}); export const toDisplayString = (v) => String(v); export const unref = (v) => v; export const useAttrs = () => ({}); export const useId = () => "id"; export const useSlots = () => ({}); export const watch = () => () => {}; export const withCtx = (fn) => fn; export const withModifiers = (fn) => fn;',
  ],
  [
    '@warmsea/ui-vue',
    'export const Button = {}; export const Heading = {}; export const IconButton = {}; export const Input = {}; export const Menu = {}; export const Select = {}; export const Text = {}; export const Textarea = {};',
  ],
]);

const hook = registerHooks({
  resolve(specifier, context, next) {
    if (
      specifier.startsWith('node:') ||
      specifier === 'sqlite' ||
      isBuiltin(specifier)
    ) {
      throw new Error('Unexpected Node builtin import from browser-safe entry: ' + specifier);
    }
    if (importMapBrowserStubs.has(specifier)) {
      return { url: 'virtual:importmap/' + encodeURIComponent(specifier), shortCircuit: true };
    }
    return next(specifier, context);
  },
  load(url, context, next) {
    if (url.startsWith('virtual:importmap/')) {
      const specifier = decodeURIComponent(url.slice('virtual:importmap/'.length));
      return {
        format: 'module',
        source: importMapBrowserStubs.get(specifier),
        shortCircuit: true,
      };
    }
    return next(url, context);
  },
});

const protocol = await import('@warmsea/octo-chat/protocol');
const web = await import('@warmsea/octo-chat/web');
hook.deregister();

assert.ok(Array.isArray(protocol.CHAT_SSE_EVENT_TYPES));
assert.ok(protocol.CHAT_SSE_EVENT_TYPES.includes('conversation.snapshot'));
assert.equal(typeof protocol.conversationDtoSchema.parse, 'function');
assert.equal(typeof protocol.chatSseEventSchema.parse, 'function');

assert.equal(web.chatWebPlugin.id, 'chat');
assert.equal(web.default, web.chatWebPlugin);
assert.equal(typeof web.chatWebPlugin.activate, 'function');
assert.equal(typeof web.createChatApiClient, 'function');
const webCssPath = resolve('node_modules', '@warmsea', 'octo-chat', 'dist', 'web', 'style.css');
assert.ok(existsSync(webCssPath), 'Expected dist/web/style.css in packed tarball');
const webCss = readFileSync(webCssPath, 'utf8');
const wuiIdx = webCss.indexOf('.wui-');
const chatIdx = webCss.indexOf('.octo-chat-layout');
assert.ok(wuiIdx >= 0 && chatIdx > wuiIdx, 'Expected @warmsea/ui-ai CSS before octo-chat styles');
assert.equal(webCss.includes('--wui-color-primary:'), false, 'Expected @warmsea/ui-tokens not to be re-bundled');

const server = await import('@warmsea/octo-chat/server');
assert.equal(server.chatServerPlugin.id, 'chat');
assert.equal(typeof server.chatServerPlugin.activate, 'function');
assert.equal(typeof server.chatServerConfigSchema.parse, 'function');

const root = await import('@warmsea/octo-chat');
assert.equal(root.chatServerPlugin, server.chatServerPlugin);
assert.equal('createChatPlugin' in root, false);

await assert.rejects(import('@warmsea/octo-chat/dist/storage.js'), {
  code: 'ERR_PACKAGE_PATH_NOT_EXPORTED',
});
`,
    );
    execFileSync(node, ['surface.mjs'], { cwd: temp });
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
}

await checkPackage();
