#!/usr/bin/env node
import { defaultDataDir } from './config.js';
import { createServer } from './server.js';

const portEnv = process.env.OCTO_PORT;
const port = portEnv ? Number.parseInt(portEnv, 10) : undefined;
const staticDir = process.env.OCTO_STATIC_DIR || undefined;
const dataDir = defaultDataDir();

const server = await createServer({
  ...(port !== undefined && Number.isFinite(port) ? { port } : {}),
  dataDir,
  staticDir,
});

console.log(
  `Octo server listening on ${server.url} (dataDir: ${server.dataDir})`,
);

const shutdown = async () => {
  await server.close();
  process.exit(0);
};

process.on('SIGINT', () => void shutdown());
process.on('SIGTERM', () => void shutdown());
