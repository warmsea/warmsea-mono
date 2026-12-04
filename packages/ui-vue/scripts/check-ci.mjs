import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { availableBun } from '../../../scripts/workspaces.mjs';

const directory = fileURLToPath(new URL('../', import.meta.url));
const bun = availableBun();

for (const args of [['check:code'], ['test:browsers']]) {
  const result = spawnSync(bun, ['run', ...args], {
    cwd: directory,
    stdio: 'inherit',
    env: process.env,
  });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}
