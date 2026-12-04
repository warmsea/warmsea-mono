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
import { dirname, resolve, join } from 'node:path';
import { tmpdir } from 'node:os';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const tmp = await mkdtemp(join(tmpdir(), 'octo-copilot-consumer-'));
try {
  assert.equal(globalThis.Bun?.version, '1.4.3');
  execFileSync(process.execPath, ['pm', 'pack', '--destination', tmp], {
    stdio: 'pipe',
  });
  const archive = (await readdir(tmp)).find((name) => name.endsWith('.tgz'));
  assert.ok(archive);
  const dest = join(tmp, 'node_modules', '@warmsea', 'octo-agent-copilot');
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
    const pkgJsonPath = require.resolve(`${name}/package.json`);
    const installed = JSON.parse(await readFile(pkgJsonPath, 'utf8'));
    assert.ok(Bun.semver.satisfies(installed.version, version));
    const target = join(tmp, 'node_modules', ...name.split('/'));
    await mkdir(dirname(target), { recursive: true });
    await symlink(dirname(pkgJsonPath), target, 'junction');
  }
  await writeFile(join(tmp, 'package.json'), '{"type":"module"}');
  await mkdir(join(tmp, 'node_modules', '@types'));
  await symlink(
    resolve('node_modules', '@types', 'node'),
    join(tmp, 'node_modules', '@types', 'node'),
    'junction',
  );
  await cp('examples/chat.ts', join(tmp, 'consumer.ts'));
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
    /approvals: true/,
  );
  await writeFile(
    join(tmp, 'surface.mjs'),
    `import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
const hook = registerHooks({
  resolve(specifier, context, next) {
    if (specifier === '@warmsea/reef' || specifier.startsWith('@warmsea/reef/')) {
      throw Error('unexpected reef import: ' + specifier);
    }
    return next(specifier, context);
  },
});
const rootMod = await import('@warmsea/octo-agent-copilot');
hook.deregister();
assert.equal(typeof rootMod.CopilotAgentProvider, 'function');
const pluginMod = await import('@warmsea/octo-agent-copilot/plugin');
assert.equal(pluginMod.copilotPlugin.id, 'agent-copilot');
assert.equal(typeof pluginMod.copilotPluginConfigSchema?.parse, 'function');`,
  );
  execFileSync(node, ['surface.mjs'], { cwd: tmp });
} finally {
  await rm(tmp, { recursive: true, force: true });
}
