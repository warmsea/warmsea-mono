import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { definePlugin, type ReefPlugin } from '@warmsea/reef';
import { staticAssetSlot } from '@warmsea/reef-server';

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

export const webAssetsPlugin: ReefPlugin<undefined> = definePlugin({
  id: 'reef-web-assets',
  name: 'Reef Web Assets',
  version: '0.1.0',
  contributesTo: [staticAssetSlot],
  activate(ctx) {
    ctx.inject(staticAssetSlot, {
      dir: resolveWebDistDir(),
      spaFallback: true,
    });
  },
});
