#!/usr/bin/env node
import { createOctoApp, defaultDataDir } from './index.js';

const hostEnv = process.env.OCTO_HOST?.trim();
const host =
  hostEnv === '127.0.0.1' || hostEnv === 'localhost' || hostEnv === '::1'
    ? hostEnv
    : undefined;
const portEnv = process.env.OCTO_PORT?.trim();
const port = portEnv ? Number.parseInt(portEnv, 10) : undefined;
const dataDir = defaultDataDir();

const app = await createOctoApp({
  ...(host !== undefined ? { host } : {}),
  ...(port !== undefined && Number.isFinite(port) ? { port } : {}),
  dataDir,
});

console.log(`Octo listening on ${app.url} (dataDir: ${app.dataDir})`);

let closing = false;
const shutdown = async () => {
  if (closing) return;
  closing = true;
  try {
    await app.close();
  } finally {
    process.exit(0);
  }
};

process.on('SIGINT', () => void shutdown());
process.on('SIGTERM', () => void shutdown());
