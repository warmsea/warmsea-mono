import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { preview } from 'vite';

const directory = fileURLToPath(new URL('../', import.meta.url));
const runId = process.env.WUI_AI_STORYBOOK_RUN_ID ?? randomUUID();

const server = await preview({
  configFile: false,
  root: directory,
  build: { outDir: '.artifacts/storybook-static' },
  preview: {
    host: '127.0.0.1',
    port: 0,
    strictPort: true,
  },
});

try {
  const address = server.httpServer.address();
  assert.ok(address && typeof address !== 'string');
  const url = `http://127.0.0.1:${address.port}`;
  const response = await fetch(`${url}/index.json`);
  assert.ok(
    response.ok,
    'Run build:storybook before running Storybook browser checks',
  );
  console.log(`WUI_AI_STORYBOOK_URL=${url} RUN_ID=${runId} PID=${process.pid}`);
} catch (error) {
  await server.close();
  throw error;
}

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => void server.close().then(() => process.exit(0)));
}
