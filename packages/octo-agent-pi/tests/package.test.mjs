import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  mkdir,
  mkdtemp,
  readdir,
  rm,
  cp,
  writeFile,
  readFile,
  symlink,
} from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { tmpdir } from 'node:os';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const tmp = await mkdtemp(join(tmpdir(), 'octo-pi-consumer-'));
try {
  assert.equal(globalThis.Bun?.version, '1.4.3');
  execFileSync(process.execPath, ['pm', 'pack', '--destination', tmp], {
    stdio: 'pipe',
  });
  const archive = (await readdir(tmp)).find((name) => name.endsWith('.tgz'));
  assert.ok(archive);
  const dest = join(tmp, 'node_modules', '@warmsea', 'octo-agent-pi');
  await mkdir(dest, { recursive: true });
  execFileSync('tar', [
    '-xf',
    join(tmp, archive),
    '--strip-components=1',
    '-C',
    dest,
  ]);
  const { dependencies } = JSON.parse(
    await readFile(join(dest, 'package.json'), 'utf8'),
  );
  for (const [name, version] of Object.entries(dependencies)) {
    assert.ok(!version.startsWith('workspace:'));
    const parts = name.split('/');
    const installed = JSON.parse(
      await readFile(resolve('node_modules', ...parts, 'package.json'), 'utf8'),
    );
    assert.ok(Bun.semver.satisfies(installed.version, version));
    if (parts.length === 2) {
      const directory = join(tmp, 'node_modules', parts[0]);
      await mkdir(directory, { recursive: true });
      await symlink(
        resolve('node_modules', ...parts),
        join(directory, parts[1]),
        'junction',
      );
    } else {
      await symlink(
        resolve('node_modules', name),
        join(tmp, 'node_modules', name),
        'junction',
      );
    }
  }
  await writeFile(join(tmp, 'package.json'), '{"type":"module"}');
  // The consumer provides its own model backend; it is not an adapter dependency.
  await symlink(
    resolve('node_modules', '@earendil-works', 'pi-ai'),
    join(tmp, 'node_modules', '@earendil-works', 'pi-ai'),
    'junction',
  );
  await mkdir(join(tmp, 'node_modules', '@types'));
  await symlink(
    resolve('node_modules', '@types', 'node'),
    join(tmp, 'node_modules', '@types', 'node'),
    'junction',
  );
  await cp(join(dest, 'examples', 'chat.ts'), join(tmp, 'consumer.ts'));
  const node = 'node';
  execFileSync(
    node,
    [
      require.resolve('typescript/bin/tsc'),
      '--ignoreConfig',
      '--strict',
      '--types',
      'node',
      '--skipLibCheck',
      '--module',
      'nodenext',
      '--target',
      'es2022',
      'consumer.ts',
    ],
    { cwd: tmp },
  );
  assert.match(
    execFileSync(node, ['consumer.js'], { cwd: tmp, encoding: 'utf8' }),
    /Hello from the offline model\./,
  );
  await writeFile(
    join(tmp, 'surface.mjs'),
    `import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
const hook = registerHooks({
  resolve(specifier, context, next) {
    if (specifier === '@warmsea/reef' || specifier.startsWith('@warmsea/reef/')) {
      throw Error('unexpected reef import from root: ' + specifier);
    }
    return next(specifier, context);
  },
});
const rootMod = await import('@warmsea/octo-agent-pi');
hook.deregister();
assert.equal(typeof rootMod.PiAgentProvider, 'function');
assert.equal(typeof rootMod.createLocalPiProvider, 'function');
const pluginMod = await import('@warmsea/octo-agent-pi/plugin');
assert.equal(pluginMod.piPlugin.id, 'agent-pi');
assert.equal(typeof pluginMod.piPluginConfigSchema.parse, 'function');
assert.equal(typeof pluginMod.createPiPlugin, 'function');
await assert.rejects(
  import('@warmsea/octo-agent-pi/dist/local-provider.js'),
  { code: 'ERR_PACKAGE_PATH_NOT_EXPORTED' },
);
`,
  );
  execFileSync(node, ['surface.mjs'], { cwd: tmp });
} finally {
  await rm(tmp, { recursive: true, force: true });
}
