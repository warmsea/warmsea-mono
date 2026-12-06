import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { definePlugin } from '@warmsea/reef';
import { createReefServer, httpRouteSlot } from '@warmsea/reef-server';
import { HealthResponseDto } from '@warmsea/reef-server/protocol';

const echoPlugin = definePlugin({
  id: 'echo',
  name: 'Echo',
  version: '0.1.0',
  contributesTo: [httpRouteSlot],
  activate(ctx) {
    ctx.inject(httpRouteSlot, {
      basePath: '/api/echo',
      routes: [
        {
          method: 'GET',
          pattern: '/:message',
          handle(req) {
            return {
              status: 200,
              body: { message: req.params.message },
            };
          },
        },
      ],
    });
  },
});

const dataDir = await mkdtemp(join(tmpdir(), 'reef-server-example-'));
const server = await createReefServer({
  port: 0,
  dataDir,
  plugins: [echoPlugin],
});

try {
  const healthRes = await fetch(`${server.url}/api/health`);
  assert.equal(healthRes.status, 200);
  const health = HealthResponseDto.parse(await healthRes.json());
  assert.equal(health.ok, true);

  const echoRes = await fetch(`${server.url}/api/echo/hello`);
  assert.equal(echoRes.status, 200);
  assert.deepEqual(await echoRes.json(), { message: 'hello' });
} finally {
  await server.close();
  await rm(dataDir, { recursive: true, force: true });
}
