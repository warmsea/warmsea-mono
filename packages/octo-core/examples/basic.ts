import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { definePlugin } from '@warmsea/reef';
import { createOctoCore } from '@warmsea/octo-core';
import { HealthResponseDto } from '@warmsea/octo-core/protocol';
import { httpRouteSlot } from '@warmsea/octo-core/server';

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

const dataDir = await mkdtemp(join(tmpdir(), 'octo-core-example-'));
const core = await createOctoCore({
  port: 0,
  dataDir,
  plugins: [echoPlugin],
});

try {
  const healthRes = await fetch(`${core.url}/api/health`);
  assert.equal(healthRes.status, 200);
  const health = HealthResponseDto.parse(await healthRes.json());
  assert.equal(health.ok, true);

  const echoRes = await fetch(`${core.url}/api/echo/hello`);
  assert.equal(echoRes.status, 200);
  assert.deepEqual(await echoRes.json(), { message: 'hello' });
} finally {
  await core.close();
  await rm(dataDir, { recursive: true, force: true });
}
