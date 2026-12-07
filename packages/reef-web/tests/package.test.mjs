import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  cp,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  writeFile,
} from 'node:fs/promises';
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

    const dest = join(temp, 'node_modules', '@warmsea', 'reef-web');
    await mkdir(dest, { recursive: true });
    execFileSync('tar', [
      '-xf',
      join(temp, archive),
      '--strip-components=1',
      '-C',
      dest,
    ]);

    const packedManifest = JSON.parse(
      await readFile(join(dest, 'package.json'), 'utf8'),
    );
    const depNames = Object.keys(packedManifest.dependencies ?? {}).sort();
    assert.deepEqual(depNames, ['@warmsea/reef', '@warmsea/reef-server']);

    const reefDest = join(temp, 'node_modules', '@warmsea', 'reef');
    await mkdir(reefDest, { recursive: true });
    const reefRoot = resolve('..', 'reef');
    await cp(join(reefRoot, 'package.json'), join(reefDest, 'package.json'));
    await cp(join(reefRoot, 'dist'), join(reefDest, 'dist'), {
      recursive: true,
    });

    const serverDest = join(temp, 'node_modules', '@warmsea', 'reef-server');
    await mkdir(serverDest, { recursive: true });
    const serverRoot = resolve('..', 'reef-server');
    await cp(
      join(serverRoot, 'package.json'),
      join(serverDest, 'package.json'),
    );
    await cp(join(serverRoot, 'dist'), join(serverDest, 'dist'), {
      recursive: true,
    });

    const serverRequire = createRequire(join(serverRoot, 'package.json'));
    const zodPkgPath = serverRequire.resolve('zod/package.json');
    const zodDest = join(temp, 'node_modules', 'zod');
    await cp(dirname(zodPkgPath), zodDest, { recursive: true });

    await writeFile(join(temp, 'package.json'), '{"type":"module"}');
    await writeFile(
      join(temp, 'surface.mjs'),
      `import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { registerHooks } from 'node:module';

const noNodeHook = registerHooks({
  resolve(specifier, context, next) {
    if (specifier.startsWith('node:')) {
      throw new Error(\`Forbidden node:* import in @warmsea/reef-web: \${specifier}\`);
    }
    return next(specifier, context);
  },
});

const webMod = await import('@warmsea/reef-web');
noNodeHook.deregister();

assert.equal(webMod.appBarSlot.id, 'reef:web:app-bar');
assert.equal(webMod.viewSlot.id, 'reef:web:views');
assert.equal(webMod.settingsSectionSlot.id, 'reef:web:settings-sections');
assert.equal(webMod.webShellService.id, 'reef:web:shell');

const hostMod = await import('@warmsea/reef-web/host');
assert.equal(typeof hostMod.resolveWebDistDir, 'function');
assert.equal(typeof hostMod.webAssetsPlugin, 'object');
const webDistDir = hostMod.resolveWebDistDir();
assert.equal(existsSync(join(webDistDir, 'index.html')), true);
assert.equal(existsSync(join(webDistDir, 'assets', 'shared', 'reef-web.js')), true);
assert.equal(existsSync(join(webDistDir, 'assets', 'shared', 'ui-ai.js')), false);
const indexHtml = readFileSync(join(webDistDir, 'index.html'), 'utf8');
assert.equal(indexHtml.includes('@warmsea/ui-ai'), false);

await assert.rejects(import('@warmsea/reef-web/dist/web/web-plugin.js'), {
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
