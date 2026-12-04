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

    const sdkRoot = dirname(
      require.resolve('@warmsea/octo-agent-sdk/package.json'),
    );
    const sdkDest = join(temp, 'node_modules', '@warmsea', 'octo-agent-sdk');
    await mkdir(sdkDest, { recursive: true });
    await cp(join(sdkRoot, 'package.json'), join(sdkDest, 'package.json'));
    await cp(join(sdkRoot, 'dist'), join(sdkDest, 'dist'), { recursive: true });

    await writeFile(join(temp, 'package.json'), '{"type":"module"}');
    await writeFile(
      join(temp, 'surface.mjs'),
      `import assert from 'node:assert/strict';
import { isBuiltin, registerHooks } from 'node:module';

const hook = registerHooks({
  resolve(specifier, context, next) {
    if (
      specifier.startsWith('node:') ||
      specifier === 'sqlite' ||
      isBuiltin(specifier)
    ) {
      throw new Error('Unexpected Node builtin import from @warmsea/octo-chat/protocol: ' + specifier);
    }
    return next(specifier, context);
  },
});

const protocol = await import('@warmsea/octo-chat/protocol');
hook.deregister();

assert.ok(Array.isArray(protocol.CHAT_SSE_EVENT_TYPES));
assert.ok(protocol.CHAT_SSE_EVENT_TYPES.includes('conversation.snapshot'));
assert.equal(typeof protocol.conversationDtoSchema.parse, 'function');
assert.equal(typeof protocol.chatSseEventSchema.parse, 'function');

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
