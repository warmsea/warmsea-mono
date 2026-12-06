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

    const dest = join(temp, 'node_modules', '@warmsea', 'octo-app');
    await mkdir(dest, { recursive: true });
    execFileSync('tar', [
      '-xf',
      join(temp, archive),
      '--strip-components=1',
      '-C',
      dest,
    ]);

    const pkgJson = JSON.parse(
      await readFile(join(dest, 'package.json'), 'utf8'),
    );
    assert.equal(pkgJson.bin?.octo, './dist/cli.js');
    assert.equal(
      '@earendil-works/pi-coding-agent' in (pkgJson.dependencies ?? {}),
      false,
    );

    const cliSource = await readFile(join(dest, 'dist', 'cli.js'), 'utf8');
    assert.ok(
      cliSource.startsWith('#!/usr/bin/env node'),
      'Expected dist/cli.js to start with node shebang',
    );

    const copilotPkgJson =
      require.resolve('@warmsea/octo-agent-copilot/package.json');
    const copilotRequire = createRequire(copilotPkgJson);

    const externalDeps = [
      ['zod', require.resolve('zod/package.json')],
      [
        '@agentclientprotocol/sdk',
        copilotRequire.resolve('@agentclientprotocol/sdk/package.json'),
      ],
    ];
    for (const [dep, pkgJsonPath] of externalDeps) {
      const depRoot = dirname(pkgJsonPath);
      const depDest = join(temp, 'node_modules', ...dep.split('/'));
      await mkdir(dirname(depDest), { recursive: true });
      await cp(depRoot, depDest, { recursive: true });
    }

    for (const pkg of [
      '@warmsea/reef',
      '@warmsea/reef-server',
      '@warmsea/reef-web',
      '@warmsea/octo-agent-sdk',
      '@warmsea/octo-agent-copilot',
      '@warmsea/octo-agent-pi',
      '@warmsea/octo-chat',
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

const mod = await import('@warmsea/octo-app');
assert.equal(typeof mod.createOctoApp, 'function');
assert.equal(typeof mod.defaultDataDir, 'function');
assert.equal(typeof mod.loadServerConfig, 'function');
assert.ok(Array.isArray(mod.DEFAULT_OCTO_PLUGINS));
assert.deepEqual(
  mod.DEFAULT_OCTO_PLUGINS.map((p) => p.id),
  ['agent-sdk', 'agent-copilot', 'agent-pi', 'chat'],
);
`,
    );
    execFileSync(node, ['surface.mjs'], { cwd: temp });
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
}

await checkPackage();
