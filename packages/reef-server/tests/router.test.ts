import { describe, expect, it } from 'vitest';
import type { SlotEntry } from '@warmsea/reef';
import { compileRouteTable, matchCompiledRoute } from '../src/router.js';
import type { HttpRouteMount, PluginRoute } from '../src/contracts.js';

function entry(
  pluginId: string,
  basePath: string,
  routes: readonly PluginRoute[],
): SlotEntry<HttpRouteMount> {
  return {
    id: `${pluginId}:${basePath}`,
    pluginId,
    value: { basePath, routes },
  };
}

const ok = (): { status: number; body: { ok: boolean } } => ({
  status: 200,
  body: { ok: true },
});

describe('router', () => {
  it('validates basePath format and rejects reserved prefixes', () => {
    const result = compileRouteTable([
      entry('bad1', '/chat', [{ method: 'GET', pattern: '/', handle: ok }]),
      entry('bad2', '/api/chat/', [
        { method: 'GET', pattern: '/', handle: ok },
      ]),
      entry('bad3', '/api/Chat', [{ method: 'GET', pattern: '/', handle: ok }]),
      entry('res1', '/api/health', [
        { method: 'GET', pattern: '/', handle: ok },
      ]),
      entry('res2', '/api/health/extra', [
        { method: 'GET', pattern: '/', handle: ok },
      ]),
      entry('res3', '/api/plugins', [
        { method: 'GET', pattern: '/', handle: ok },
      ]),
      entry('res4', '/api/plugins/custom', [
        { method: 'GET', pattern: '/', handle: ok },
      ]),
      entry('good', '/api/chat', [{ method: 'GET', pattern: '/', handle: ok }]),
    ]);

    expect(result.rejected.has('bad1')).toBe(true);
    expect(result.rejected.has('bad2')).toBe(true);
    expect(result.rejected.has('bad3')).toBe(true);
    expect(result.rejected.has('res1')).toBe(true);
    expect(result.rejected.has('res2')).toBe(true);
    expect(result.rejected.has('res3')).toBe(true);
    expect(result.rejected.has('res4')).toBe(true);
    expect(result.rejected.has('good')).toBe(false);
    expect(result.routes).toHaveLength(1);
  });

  it('rejects overlapping basePath prefixes', () => {
    const result = compileRouteTable([
      entry('chat', '/api/chat', [{ method: 'GET', pattern: '/', handle: ok }]),
      entry('chat-dup', '/api/chat', [
        { method: 'POST', pattern: '/', handle: ok },
      ]),
      entry('chat-sub', '/api/chat/v2', [
        { method: 'GET', pattern: '/', handle: ok },
      ]),
      entry('notes', '/api/notes/v1', [
        { method: 'GET', pattern: '/', handle: ok },
      ]),
      entry('notes-parent', '/api/notes', [
        { method: 'GET', pattern: '/', handle: ok },
      ]),
    ]);

    expect(result.rejected.has('chat')).toBe(false);
    expect(result.rejected.has('chat-dup')).toBe(true);
    expect(result.rejected.has('chat-sub')).toBe(true);
    expect(result.rejected.has('notes')).toBe(false);
    expect(result.rejected.has('notes-parent')).toBe(true);
    expect(result.routes).toHaveLength(2);
  });

  it('rejects duplicate (method, normalizedPattern) collisions and mid-path wildcards', () => {
    const result = compileRouteTable([
      entry('dup-param', '/api/items', [
        { method: 'GET', pattern: '/:id', handle: ok },
        { method: 'GET', pattern: '/:itemId', handle: ok },
      ]),
      entry('dup-wild', '/api/files', [
        { method: 'GET', pattern: '/*a', handle: ok },
        { method: 'GET', pattern: '/*b', handle: ok },
      ]),
      entry('mid-wild', '/api/broken', [
        { method: 'GET', pattern: '/*a/tail', handle: ok },
      ]),
      entry('ok-methods', '/api/ok', [
        { method: 'GET', pattern: '/:id', handle: ok },
        { method: 'PUT', pattern: '/:otherId', handle: ok },
      ]),
    ]);

    expect(result.rejected.has('dup-param')).toBe(true);
    expect(result.rejected.has('dup-wild')).toBe(true);
    expect(result.rejected.has('mid-wild')).toBe(true);
    expect(result.rejected.has('ok-methods')).toBe(false);
    expect(result.routes).toHaveLength(2);
  });

  it('matches static > :param > /*wildcard regardless of registration order', () => {
    const wildHandle = () => ({ status: 200, body: { kind: 'wildcard' } });
    const paramHandle = () => ({ status: 200, body: { kind: 'param' } });
    const staticHandle = () => ({ status: 200, body: { kind: 'static' } });
    const exactHandle = () => ({ status: 200, body: { kind: 'exact' } });

    const { routes } = compileRouteTable([
      entry('items', '/api/items', [
        { method: 'GET', pattern: '/*rest', handle: wildHandle },
        { method: 'GET', pattern: '/:id', handle: paramHandle },
        { method: 'GET', pattern: '/special', handle: staticHandle },
        { method: 'GET', pattern: '', handle: exactHandle },
      ]),
    ]);

    const mExact = matchCompiledRoute(routes, 'GET', '/api/items');
    expect(mExact?.route.handle).toBe(exactHandle);

    const mStatic = matchCompiledRoute(routes, 'GET', '/api/items/special');
    expect(mStatic?.route.handle).toBe(staticHandle);

    const mParam = matchCompiledRoute(routes, 'GET', '/api/items/abc%20123');
    expect(mParam?.route.handle).toBe(paramHandle);
    expect(mParam?.params).toEqual({ id: 'abc 123' });

    const mWild = matchCompiledRoute(routes, 'GET', '/api/items/a/b/c');
    expect(mWild?.route.handle).toBe(wildHandle);
    expect(mWild?.params).toEqual({ rest: 'a/b/c' });
  });
});
