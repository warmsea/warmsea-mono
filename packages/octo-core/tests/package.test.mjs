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

    const dest = join(temp, 'node_modules', '@warmsea', 'octo-core');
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
    assert.deepEqual(depNames, ['@warmsea/reef', 'zod']);

    // Provide workspace peer/runtime deps (@warmsea/reef and zod) to the isolated consumer
    const reefDest = join(temp, 'node_modules', '@warmsea', 'reef');
    await mkdir(reefDest, { recursive: true });
    const reefRoot = resolve('..', 'reef');
    await cp(join(reefRoot, 'package.json'), join(reefDest, 'package.json'));
    await cp(join(reefRoot, 'dist'), join(reefDest, 'dist'), {
      recursive: true,
    });

    const zodPkgPath = require.resolve('zod/package.json');
    const zodDest = join(temp, 'node_modules', 'zod');
    await cp(dirname(zodPkgPath), zodDest, { recursive: true });

    await writeFile(join(temp, 'package.json'), '{"type":"module"}');
    const example = await readFile('examples/basic.ts', 'utf8');
    await writeFile(join(temp, 'consumer.ts'), example);

    const nodeTypesRoot = dirname(
      dirname(require.resolve('@types/node/package.json')),
    );

    execFileSync(
      node,
      [
        require.resolve('typescript/bin/tsc'),
        '--ignoreConfig',
        '--strict',
        '--skipLibCheck',
        '--module',
        'nodenext',
        '--target',
        'es2022',
        '--typeRoots',
        nodeTypesRoot,
        '--types',
        'node',
        'consumer.ts',
      ],
      { cwd: temp },
    );
    execFileSync(node, ['consumer.js'], { cwd: temp });

    await writeFile(
      join(temp, 'surface.mjs'),
      `import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

const noNodeHook = registerHooks({
  resolve(specifier, context, next) {
    if (specifier.startsWith('node:')) {
      throw new Error(\`Forbidden node:* import: \${specifier}\`);
    }
    return next(specifier, context);
  },
});

const protocolMod = await import('@warmsea/octo-core/protocol');
const webMod = await import('@warmsea/octo-core/web');
noNodeHook.deregister();

assert.equal(typeof protocolMod.HealthResponseDto.parse, 'function');
assert.equal(typeof protocolMod.PluginDescriptorDto.parse, 'function');
assert.equal(typeof protocolMod.PluginListResponseDto.parse, 'function');
assert.equal(typeof protocolMod.PluginLifecycleEventDto.parse, 'function');
assert.equal(typeof protocolMod.PluginUnloadRequestDto.parse, 'function');
assert.equal(typeof protocolMod.PluginUnloadResponseDto.parse, 'function');
assert.equal(typeof protocolMod.PluginDependentConflictDto.parse, 'function');

assert.equal(typeof webMod.appBarSlot.id, 'string');
assert.equal(typeof webMod.viewSlot.id, 'string');
assert.equal(typeof webMod.settingsSectionSlot.id, 'string');
assert.equal(typeof webMod.webShellService.id, 'string');

const noNodeHttpHook = registerHooks({
  resolve(specifier, context, next) {
    if (specifier === 'node:http' || specifier === 'http') {
      throw new Error(\`Forbidden node:http import in @warmsea/octo-core/server: \${specifier}\`);
    }
    return next(specifier, context);
  },
});

const serverMod = await import('@warmsea/octo-core/server');
noNodeHttpHook.deregister();

assert.equal(typeof serverMod.httpRouteSlot.id, 'string');
assert.equal(typeof serverMod.staticAssetSlot.id, 'string');
assert.equal(typeof serverMod.webBundleSlot.id, 'string');
assert.equal(typeof serverMod.serverInfoService.id, 'string');
assert.equal(typeof serverMod.HostHttpError, 'function');
assert.equal(typeof serverMod.PayloadTooLargeError, 'function');
assert.equal(typeof serverMod.InvalidJsonError, 'function');

const rootMod = await import('@warmsea/octo-core');
assert.equal(typeof rootMod.createOctoCore, 'function');
assert.equal(typeof rootMod.serverPlugin, 'object');
assert.equal(typeof rootMod.defaultDataDir, 'function');
assert.equal(typeof rootMod.loadCoreConfig, 'function');
assert.equal(typeof rootMod.CoreConfigSchema.parse, 'function');

await assert.rejects(import('@warmsea/octo-core/dist/core.js'), {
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
