import assert from 'node:assert/strict';
import {
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  writeFile,
} from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';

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

    const dest = join(temp, 'node_modules', '@warmsea', 'reef');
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
    assert.equal(packedManifest.sideEffects, false);
    assert.equal(
      Object.keys(packedManifest.dependencies ?? {}).length,
      0,
      'Expected zero runtime dependencies',
    );

    await writeFile(join(temp, 'package.json'), '{"type":"module"}');
    const example = await readFile('examples/basic.ts', 'utf8');
    await writeFile(join(temp, 'consumer.ts'), example);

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
        'consumer.ts',
      ],
      { cwd: temp },
    );
    execFileSync(node, ['consumer.js'], { cwd: temp });

    await writeFile(
      join(temp, 'surface.mjs'),
      `import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

const hook = registerHooks({
  resolve(specifier, context, next) {
    if (specifier.startsWith('node:')) {
      throw new Error(\`Forbidden node:* import in @warmsea/reef: \${specifier}\`);
    }
    return next(specifier, context);
  },
});

const reefModule = await import('@warmsea/reef');
hook.deregister();

assert.equal(typeof reefModule.createReef, 'function');
assert.equal(typeof reefModule.definePlugin, 'function');
assert.equal(typeof reefModule.defineSlot, 'function');
assert.equal(typeof reefModule.defineService, 'function');
assert.equal(typeof reefModule.ReefError, 'function');

await assert.rejects(import('@warmsea/reef/dist/reef.js'), {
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
