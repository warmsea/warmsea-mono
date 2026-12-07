import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';

export function resolveWebDistDir(): string {
  const sibling = resolve(import.meta.dirname, 'web');
  if (existsSync(join(sibling, 'index.html'))) {
    return sibling;
  }
  const distSibling = resolve(import.meta.dirname, '..', 'dist', 'web');
  if (existsSync(join(distSibling, 'index.html'))) {
    return distSibling;
  }
  throw new Error(
    `Built web shell assets not found in "${sibling}" or "${distSibling}". Run "@warmsea/reef-web" build first.`,
  );
}
