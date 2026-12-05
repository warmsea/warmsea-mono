import { execFileSync, spawn } from 'node:child_process';
import { resolve } from 'node:path';

const packageDir = resolve(import.meta.dirname, '..');

execFileSync(
  process.execPath,
  [resolve(packageDir, 'scripts', 'check-workspace.mjs'), 'build'],
  { cwd: packageDir, stdio: 'inherit' },
);

const child = spawn(
  process.execPath,
  [resolve(packageDir, 'dist', 'cli.js'), ...process.argv.slice(2)],
  { cwd: process.cwd(), stdio: 'inherit' },
);

const forwardSignal = (signal) => {
  if (!child.killed) {
    child.kill(signal);
  }
};

process.on('SIGINT', () => forwardSignal('SIGINT'));
process.on('SIGTERM', () => forwardSignal('SIGTERM'));

child.on('exit', (code, signal) => {
  if (signal) {
    process.kill(process.pid, signal);
    return;
  }
  process.exit(code ?? 0);
});
