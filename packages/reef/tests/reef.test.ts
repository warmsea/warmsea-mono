import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import {
  CyclicDependencyError,
  DependentPluginsActiveError,
  DuplicateServiceError,
  MissingDependencyError,
  PluginAlreadyLoadedError,
  PluginConfigError,
  PluginNotFoundError,
  PluginProtectedError,
  ReefError,
  createReef,
  definePlugin,
  defineService,
  defineSlot,
  type PluginLogger,
  type StandardSchemaV1,
} from '../src/index.js';

function createSpyLogger() {
  return {
    debug: vi.fn<PluginLogger['debug']>(),
    info: vi.fn<PluginLogger['info']>(),
    warn: vi.fn<PluginLogger['warn']>(),
    error: vi.fn<PluginLogger['error']>(),
  } satisfies PluginLogger;
}

describe('@warmsea/reef', () => {
  describe('plugin ID validation', () => {
    it('accepts valid lowercase alphanumeric-hyphen IDs up to 32 chars', async () => {
      const reef = createReef();
      const ids = ['a', 'db', 'my-plugin-1', 'a'.repeat(32)];
      for (const id of ids) {
        await reef.load(
          definePlugin({
            id,
            activate() {},
          }),
        );
        expect(reef.has(id)).toBe(true);
      }
      await reef.dispose();
    });

    it('rejects invalid plugin IDs with ReefError', async () => {
      const reef = createReef();
      const invalidIds = [
        '',
        'A',
        'MyPlugin',
        '1plugin',
        '-leading',
        'has_underscore',
        'has.dot',
        'a'.repeat(33),
      ];
      for (const id of invalidIds) {
        await expect(
          reef.load(
            definePlugin({
              id,
              activate() {},
            }),
          ),
        ).rejects.toThrow(ReefError);
      }
    });
  });

  describe('load and unload lifecycle', () => {
    it('loads, inspects, and unloads a plugin with context fields and AbortSignal', async () => {
      const logger = createSpyLogger();
      const reef = createReef({ logger });
      let capturedSignal: AbortSignal | undefined;
      let capturedDataDir: string | undefined;
      let deactivated = false;

      const plugin = definePlugin({
        id: 'greeter',
        name: 'Greeter',
        version: '1.0.0',
        activate(ctx) {
          capturedSignal = ctx.signal;
          capturedDataDir = ctx.dataDir;
          expect(ctx.pluginId).toBe('greeter');
          expect(ctx.signal.aborted).toBe(false);
          ctx.logger.info('activated');
        },
        deactivate() {
          deactivated = true;
        },
      });

      await reef.load(plugin, { dataDir: '/tmp/greeter' });

      expect(reef.has('greeter')).toBe(true);
      expect(capturedDataDir).toBe('/tmp/greeter');
      expect(logger.info).toHaveBeenCalledWith('activated');
      expect(reef.get('greeter')).toMatchObject({
        id: 'greeter',
        name: 'Greeter',
        version: '1.0.0',
        status: 'active',
        protected: false,
      });
      expect(reef.list()).toHaveLength(1);

      await reef.unload('greeter');

      expect(deactivated).toBe(true);
      expect(capturedSignal?.aborted).toBe(true);
      expect(reef.has('greeter')).toBe(false);
      expect(reef.get('greeter')).toBeUndefined();
      expect(reef.list()).toHaveLength(0);
    });

    it('throws PluginAlreadyLoadedError when loading a duplicate plugin ID', async () => {
      const reef = createReef();
      const p = definePlugin({ id: 'alpha', activate() {} });
      await reef.load(p);
      await expect(reef.load(p)).rejects.toThrow(PluginAlreadyLoadedError);
    });

    it('throws PluginNotFoundError when unloading an unknown plugin ID', async () => {
      const reef = createReef();
      await expect(reef.unload('missing')).rejects.toThrow(PluginNotFoundError);
    });
  });

  describe('services and dependencies', () => {
    it('provides, requires, and optionally resolves typed services', async () => {
      const reef = createReef();
      const dbService = defineService<{ query(sql: string): string }>('db');
      const cacheService = defineService<{ get(k: string): string }>('cache');

      let queryResult = '';
      let cachePresent: unknown = 'unset';

      await reef.load(
        definePlugin({
          id: 'db-plugin',
          provides: [dbService],
          activate(ctx) {
            ctx.provide(dbService, { query: (sql) => `result:${sql}` });
          },
        }),
      );

      await reef.load(
        definePlugin({
          id: 'app-plugin',
          requires: [dbService],
          optional: [cacheService],
          activate(ctx) {
            queryResult = ctx.require(dbService).query('SELECT 1');
            cachePresent = ctx.optional(cacheService);
          },
        }),
      );

      expect(queryResult).toBe('result:SELECT 1');
      expect(cachePresent).toBeUndefined();
      expect(reef.service(dbService)?.query('PING')).toBe('result:PING');
      expect(reef.service(cacheService)).toBeUndefined();

      await reef.unload('app-plugin');
      await reef.unload('db-plugin');
      expect(reef.service(dbService)).toBeUndefined();
    });

    it('throws MissingDependencyError when required service is absent', async () => {
      const reef = createReef();
      const authService = defineService<{ user(): string }>('auth');

      await expect(
        reef.load(
          definePlugin({
            id: 'needs-auth',
            requires: [authService],
            activate() {},
          }),
        ),
      ).rejects.toThrow(MissingDependencyError);

      await expect(
        reef.load(
          definePlugin({
            id: 'runtime-needs-auth',
            activate(ctx) {
              ctx.require(authService);
            },
          }),
        ),
      ).rejects.toThrow(MissingDependencyError);
    });

    it('throws DuplicateServiceError when two plugins provide the same service', async () => {
      const reef = createReef();
      const logService = defineService<{ write(s: string): void }>('log');

      await reef.load(
        definePlugin({
          id: 'logger-a',
          provides: [logService],
          activate(ctx) {
            ctx.provide(logService, { write() {} });
          },
        }),
      );

      await expect(
        reef.load(
          definePlugin({
            id: 'logger-b',
            provides: [logService],
            activate(ctx) {
              ctx.provide(logService, { write() {} });
            },
          }),
        ),
      ).rejects.toThrow(DuplicateServiceError);

      await expect(
        reef.load(
          definePlugin({
            id: 'logger-c',
            activate(ctx) {
              ctx.provide(logService, { write() {} });
            },
          }),
        ),
      ).rejects.toThrow(DuplicateServiceError);
    });
  });

  describe('scoped disposables and activation rollback', () => {
    it('executes scoped disposables in strict LIFO order on unload', async () => {
      const reef = createReef();
      const slot = defineSlot<string>('items');
      const svc = defineService<number>('num');
      const events: string[] = [];

      reef.slot(slot).subscribe((entries) => {
        events.push(`slot:${entries.map((e) => e.value).join(',')}`);
      });

      await reef.load(
        definePlugin({
          id: 'lifo',
          provides: [svc],
          activate(ctx) {
            ctx.onDispose(() => {
              events.push('dispose:1');
            });
            ctx.inject(slot, 'first');
            ctx.onDispose(() => {
              events.push(`dispose:2:svc=${String(reef.service(svc))}`);
            });
            ctx.provide(svc, 42);
            ctx.onDispose(() => {
              events.push('dispose:3');
            });
          },
        }),
      );

      events.length = 0;
      await reef.unload('lifo');

      expect(events).toEqual([
        'dispose:3',
        'dispose:2:svc=undefined',
        'slot:',
        'dispose:1',
      ]);
      expect(reef.slot(slot).entries()).toHaveLength(0);
      expect(reef.service(svc)).toBeUndefined();
    });

    it('rolls back all slot entries, services, subscriptions, and disposers when activate throws', async () => {
      const reef = createReef();
      const slot = defineSlot<string>('routes');
      const svc = defineService<string>('api');
      const disposed: string[] = [];
      const subSpy = vi.fn();

      await expect(
        reef.load(
          definePlugin({
            id: 'broken',
            provides: [svc],
            async activate(ctx) {
              ctx.onDispose(() => {
                disposed.push('first');
              });
              ctx.inject(slot, '/a');
              ctx.provide(svc, 'v1');
              ctx.slot(slot).subscribe(subSpy);
              ctx.onDispose(() => {
                disposed.push('second');
              });
              throw new Error('boom during activate');
            },
          }),
        ),
      ).rejects.toThrow('boom during activate');

      expect(reef.has('broken')).toBe(false);
      expect(reef.list()).toHaveLength(0);
      expect(reef.slot(slot).entries()).toHaveLength(0);
      expect(reef.service(svc)).toBeUndefined();
      expect(disposed).toEqual(['second', 'first']);

      // Ensure rolled-back subscription does not receive future slot events
      subSpy.mockClear();
      await reef.load(
        definePlugin({
          id: 'healthy',
          activate(ctx) {
            ctx.inject(slot, '/ok');
          },
        }),
      );
      expect(subSpy).not.toHaveBeenCalled();
    });
  });

  describe('cascading vs non-cascading unload, protected plugins, and dispose', () => {
    it('unloads transitive dependents first when cascade is true (default)', async () => {
      const reef = createReef();
      const svcA = defineService<string>('svc-a');
      const svcB = defineService<string>('svc-b');
      const order: string[] = [];

      await reef.load(
        definePlugin({
          id: 'plugin-a',
          provides: [svcA],
          activate(ctx) {
            ctx.provide(svcA, 'a');
            ctx.onDispose(() => {
              order.push('plugin-a');
            });
          },
        }),
      );
      await reef.load(
        definePlugin({
          id: 'plugin-b',
          requires: [svcA],
          provides: [svcB],
          activate(ctx) {
            ctx.provide(svcB, `${ctx.require(svcA)}+b`);
            ctx.onDispose(() => {
              order.push('plugin-b');
            });
          },
        }),
      );
      await reef.load(
        definePlugin({
          id: 'plugin-c',
          requires: [svcB],
          activate(ctx) {
            ctx.require(svcB);
            ctx.onDispose(() => {
              order.push('plugin-c');
            });
          },
        }),
      );

      await reef.unload('plugin-a');

      expect(order).toEqual(['plugin-c', 'plugin-b', 'plugin-a']);
      expect(reef.list()).toHaveLength(0);
    });

    it('throws DependentPluginsActiveError when cascade is false and dependents exist', async () => {
      const reef = createReef();
      const svcA = defineService<string>('svc-a');

      await reef.load(
        definePlugin({
          id: 'base',
          provides: [svcA],
          activate(ctx) {
            ctx.provide(svcA, 'base');
          },
        }),
      );
      await reef.load(
        definePlugin({
          id: 'consumer',
          requires: [svcA],
          activate(ctx) {
            ctx.require(svcA);
          },
        }),
      );

      await expect(reef.unload('base', { cascade: false })).rejects.toThrow(
        DependentPluginsActiveError,
      );

      expect(reef.has('base')).toBe(true);
      expect(reef.has('consumer')).toBe(true);
    });

    it('protects plugins from unload() and only tears them down in dispose()', async () => {
      const reef = createReef();
      const coreSvc = defineService<string>('core');
      const order: string[] = [];

      await reef.load(
        definePlugin({
          id: 'core',
          provides: [coreSvc],
          activate(ctx) {
            ctx.provide(coreSvc, 'core');
            ctx.onDispose(() => {
              order.push('core');
            });
          },
        }),
        { protected: true },
      );

      await reef.load(
        definePlugin({
          id: 'feature',
          requires: [coreSvc],
          activate(ctx) {
            ctx.onDispose(() => {
              order.push('feature');
            });
          },
        }),
      );

      await expect(reef.unload('core')).rejects.toThrow(PluginProtectedError);
      expect(reef.has('core')).toBe(true);

      // Also refuse cascading unload if a transitive dependent is protected
      const midSvc = defineService<string>('mid');
      await reef.load(
        definePlugin({
          id: 'mid',
          provides: [midSvc],
          activate(ctx) {
            ctx.provide(midSvc, 'mid');
          },
        }),
      );
      await reef.load(
        definePlugin({
          id: 'protected-child',
          requires: [midSvc],
          activate() {},
        }),
        { protected: true },
      );
      await expect(reef.unload('mid', { cascade: true })).rejects.toThrow(
        PluginProtectedError,
      );
      expect(reef.has('mid')).toBe(true);
      expect(reef.has('protected-child')).toBe(true);

      await reef.dispose();
      expect(reef.list()).toHaveLength(0);
      expect(order).toEqual(['feature', 'core']);
    });
  });

  describe('loadAll topological sort, cycles, and transactional rollback', () => {
    it('loads plugins in Kahn topological order over requires/provides and contributesTo/collects', async () => {
      const reef = createReef();
      const dbSvc = defineService<string>('db');
      const cmdSlot = defineSlot<string>('commands');
      const activationOrder: string[] = [];
      let collectedCommands: string[] = [];

      const collector = definePlugin({
        id: 'collector',
        collects: [cmdSlot],
        activate(ctx) {
          activationOrder.push('collector');
          collectedCommands = ctx
            .slot(cmdSlot)
            .entries()
            .map((e) => e.value);
        },
      });

      const contributor = definePlugin({
        id: 'contributor',
        requires: [dbSvc],
        contributesTo: [cmdSlot],
        activate(ctx) {
          activationOrder.push('contributor');
          ctx.inject(cmdSlot, `cmd:${ctx.require(dbSvc)}`);
        },
      });

      const provider = definePlugin({
        id: 'provider',
        provides: [dbSvc],
        activate(ctx) {
          activationOrder.push('provider');
          ctx.provide(dbSvc, 'pg');
        },
      });

      // Intentionally passed in reverse dependency order
      await reef.loadAll([collector, contributor, provider]);

      expect(activationOrder).toEqual(['provider', 'contributor', 'collector']);
      expect(collectedCommands).toEqual(['cmd:pg']);
    });

    it('rejects dependency cycles with CyclicDependencyError', async () => {
      const reef = createReef();
      const svcA = defineService<string>('a');
      const svcB = defineService<string>('b');

      const pluginA = definePlugin({
        id: 'plugin-a',
        provides: [svcA],
        requires: [svcB],
        activate() {},
      });

      const pluginB = definePlugin({
        id: 'plugin-b',
        provides: [svcB],
        requires: [svcA],
        activate() {},
      });

      await expect(reef.loadAll([pluginA, pluginB])).rejects.toThrow(
        CyclicDependencyError,
      );
      expect(reef.list()).toHaveLength(0);

      // Mixed slot (contributesTo/collects) + service cycle
      const mixedSlot = defineSlot<string>('mixed');
      const mixedSvc = defineService<string>('mixed-svc');
      const slotProducer = definePlugin({
        id: 'slot-producer',
        requires: [mixedSvc],
        contributesTo: [mixedSlot],
        activate() {},
      });
      const slotCollector = definePlugin({
        id: 'slot-collector',
        provides: [mixedSvc],
        collects: [mixedSlot],
        activate() {},
      });

      await expect(reef.loadAll([slotProducer, slotCollector])).rejects.toThrow(
        CyclicDependencyError,
      );
    });

    it('rolls back already-loaded plugins in reverse order when a later plugin fails in loadAll', async () => {
      const reef = createReef();
      const svc1 = defineService<string>('s1');
      const svc2 = defineService<string>('s2');
      const disposals: string[] = [];

      const p1 = definePlugin({
        id: 'first',
        provides: [svc1],
        activate(ctx) {
          ctx.provide(svc1, '1');
          ctx.onDispose(() => {
            disposals.push('first');
          });
        },
      });

      const p2 = definePlugin({
        id: 'second',
        requires: [svc1],
        provides: [svc2],
        activate(ctx) {
          ctx.provide(svc2, '2');
          ctx.onDispose(() => {
            disposals.push('second');
          });
        },
      });

      const p3 = definePlugin({
        id: 'third',
        requires: [svc2],
        activate() {
          throw new Error('third failed');
        },
      });

      await expect(
        reef.loadAll([{ plugin: p1, protected: true }, p2, p3]),
      ).rejects.toThrow('third failed');

      expect(disposals).toEqual(['second', 'first']);
      expect(reef.list()).toHaveLength(0);
      expect(reef.service(svc1)).toBeUndefined();
      expect(reef.service(svc2)).toBeUndefined();
    });
  });

  describe('reactive slots', () => {
    it('emits snapshots on inject, manual entry dispose, unload, and respects unsubscribe', async () => {
      const reef = createReef();
      const navSlot = defineSlot<{ label: string }>('nav');
      const snapshots: string[][] = [];

      const unsubscribe = reef.slot(navSlot).subscribe((entries) => {
        snapshots.push(entries.map((e) => `${e.pluginId}:${e.value.label}`));
      });

      let removeFirst: (() => void) | undefined;
      await reef.load(
        definePlugin({
          id: 'menu-a',
          activate(ctx) {
            removeFirst = ctx.inject(navSlot, { label: 'Home' });
            ctx.inject(navSlot, { label: 'About' });
          },
        }),
      );

      expect(snapshots).toEqual([
        ['menu-a:Home'],
        ['menu-a:Home', 'menu-a:About'],
      ]);

      removeFirst?.();
      removeFirst?.(); // idempotent
      expect(snapshots).toEqual([
        ['menu-a:Home'],
        ['menu-a:Home', 'menu-a:About'],
        ['menu-a:About'],
      ]);

      await reef.unload('menu-a');
      expect(snapshots).toEqual([
        ['menu-a:Home'],
        ['menu-a:Home', 'menu-a:About'],
        ['menu-a:About'],
        [],
      ]);

      unsubscribe();
      await reef.load(
        definePlugin({
          id: 'menu-b',
          activate(ctx) {
            ctx.inject(navSlot, { label: 'Settings' });
          },
        }),
      );
      expect(snapshots).toHaveLength(4);
    });

    it('auto-unsubscribes plugin slot subscriptions on unload', async () => {
      const reef = createReef();
      const eventsSlot = defineSlot<string>('events');
      const seen: number[] = [];

      await reef.load(
        definePlugin({
          id: 'watcher',
          activate(ctx) {
            ctx.slot(eventsSlot).subscribe((entries) => {
              seen.push(entries.length);
            });
          },
        }),
      );

      await reef.load(
        definePlugin({
          id: 'emitter-1',
          activate(ctx) {
            ctx.inject(eventsSlot, 'e1');
          },
        }),
      );
      expect(seen).toEqual([1]);

      await reef.unload('watcher');

      await reef.load(
        definePlugin({
          id: 'emitter-2',
          activate(ctx) {
            ctx.inject(eventsSlot, 'e2');
          },
        }),
      );
      expect(seen).toEqual([1]);
    });
  });

  describe('Standard Schema v1 config validation', () => {
    it('validates and transforms plugin config with Zod v4', async () => {
      const reef = createReef();
      const configSchema = z.object({
        port: z.number().int().min(1).max(65535),
        host: z.string().default('127.0.0.1'),
      });

      let receivedConfig: z.infer<typeof configSchema> | undefined;

      const plugin = definePlugin({
        id: 'http-server',
        configSchema,
        activate(ctx) {
          receivedConfig = ctx.config;
        },
      });

      await reef.load(plugin, {
        config: { port: 8080 } as z.infer<typeof configSchema>,
      });
      expect(receivedConfig).toEqual({ port: 8080, host: '127.0.0.1' });

      await reef.unload('http-server');

      await expect(
        reef.load(plugin, {
          config: { port: -1 } as z.infer<typeof configSchema>,
        }),
      ).rejects.toThrow(PluginConfigError);
    });

    it('supports async Standard Schema v1 validators', async () => {
      const reef = createReef();
      const asyncSchema: StandardSchemaV1<{ token: string }> = {
        '~standard': {
          version: 1,
          vendor: 'custom',
          async validate(value) {
            if (
              typeof value === 'object' &&
              value !== null &&
              'token' in value &&
              typeof (value as { token: unknown }).token === 'string'
            ) {
              return {
                value: { token: (value as { token: string }).token.trim() },
              };
            }
            return { issues: [{ message: 'Expected { token: string }' }] };
          },
        },
      };

      let received: { token: string } | undefined;
      await reef.load(
        definePlugin({
          id: 'async-cfg',
          configSchema: asyncSchema,
          activate(ctx) {
            received = ctx.config;
          },
        }),
        { config: { token: '  abc  ' } },
      );

      expect(received).toEqual({ token: 'abc' });
    });
  });

  describe('health aggregation and timeout isolation', () => {
    it('aggregates healthy, degraded, throwing, and timed-out plugin health hooks', async () => {
      const reef = createReef({ healthTimeoutMs: 50 });

      await reef.load(
        definePlugin({
          id: 'no-hook',
          activate() {},
        }),
      );

      await reef.load(
        definePlugin({
          id: 'degraded-plugin',
          activate() {},
          health() {
            return { status: 'degraded', message: 'high latency' };
          },
        }),
      );

      await reef.load(
        definePlugin({
          id: 'throwing-plugin',
          activate() {},
          async health() {
            throw new Error('db unreachable');
          },
        }),
      );

      await reef.load(
        definePlugin({
          id: 'hanging-plugin',
          activate() {},
          health() {
            return new Promise(() => {
              // never resolves
            });
          },
        }),
      );

      const report = await reef.health();

      expect(report['no-hook']).toEqual({ status: 'healthy' });
      expect(report['degraded-plugin']).toEqual({
        status: 'degraded',
        message: 'high latency',
      });
      expect(report['throwing-plugin']?.status).toBe('unhealthy');
      expect(report['throwing-plugin']?.message).toContain('db unreachable');
      expect(report['hanging-plugin']?.status).toBe('unhealthy');
      expect(report['hanging-plugin']?.message).toMatch(/timed out/i);
    });
  });

  describe('teardown error isolation', () => {
    it('isolates errors in deactivate() and onDispose() and continues tearing down remaining resources', async () => {
      const logger = createSpyLogger();
      const reef = createReef({ logger });
      const slot = defineSlot<string>('items');
      let ranFinalDisposer = false;

      await reef.load(
        definePlugin({
          id: 'flaky-teardown',
          activate(ctx) {
            ctx.onDispose(() => {
              ranFinalDisposer = true;
            });
            ctx.inject(slot, 'x');
            ctx.onDispose(() => {
              throw new Error('disposer failed');
            });
          },
          deactivate() {
            throw new Error('deactivate failed');
          },
        }),
      );

      await expect(reef.unload('flaky-teardown')).resolves.toBeUndefined();
      expect(ranFinalDisposer).toBe(true);
      expect(reef.slot(slot).entries()).toHaveLength(0);
      expect(reef.has('flaky-teardown')).toBe(false);
      expect(logger.error).toHaveBeenCalledTimes(2);
    });

    it('isolates errors thrown by slot subscribers without blocking other subscribers', async () => {
      const logger = createSpyLogger();
      const reef = createReef({ logger });
      const slot = defineSlot<string>('notify');
      const received: string[] = [];

      reef.slot(slot).subscribe(() => {
        throw new Error('bad subscriber');
      });
      reef.slot(slot).subscribe((entries) => {
        received.push(entries.map((e) => e.value).join(','));
      });

      await reef.load(
        definePlugin({
          id: 'sender',
          activate(ctx) {
            ctx.inject(slot, 'hello');
          },
        }),
      );

      expect(received).toEqual(['hello']);
      expect(logger.error).toHaveBeenCalledTimes(1);
    });
  });
});
