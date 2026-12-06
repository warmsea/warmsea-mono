import type { SlotEntry } from '@warmsea/reef';
import {
  RouteValidationError,
  type HttpMethod,
  type HttpRouteMount,
  type PluginRoute,
} from './contracts.js';

const BASE_PATH_RE = /^\/api\/[a-z][a-z0-9-]*(?:\/[a-z0-9-]+)*$/;
const RESERVED_PREFIXES = ['/api/health', '/api/plugins'] as const;

type SegmentKind = 'static' | 'param' | 'wildcard';

interface RouteSegment {
  readonly kind: SegmentKind;
  readonly value: string;
}

export interface CompiledRoute {
  readonly entryId: string;
  readonly pluginId: string;
  readonly basePath: string;
  readonly method: HttpMethod;
  readonly normalizedPattern: string;
  readonly segments: readonly RouteSegment[];
  readonly hasWildcard: boolean;
  readonly route: PluginRoute;
}

export interface RouteMatch {
  readonly pluginId: string;
  readonly route: PluginRoute;
  readonly params: Record<string, string>;
}

export interface CompileRoutesResult {
  readonly routes: readonly CompiledRoute[];
  readonly rejected: ReadonlyMap<string, RouteValidationError>;
  readonly pluginBasePaths: ReadonlyMap<string, readonly string[]>;
}

const SEGMENT_RANK: Record<SegmentKind, number> = {
  static: 3,
  param: 2,
  wildcard: 1,
};

function splitPath(path: string): string[] {
  return path.split('/').filter(Boolean);
}

function basePathsOverlap(a: string, b: string): boolean {
  return a === b || a.startsWith(`${b}/`) || b.startsWith(`${a}/`);
}

function validateBasePath(pluginId: string, basePath: string): void {
  if (!BASE_PATH_RE.test(basePath)) {
    throw new RouteValidationError(
      pluginId,
      `Invalid basePath "${basePath}". Must match /api/<slug> with lowercase alphanumeric/hyphen segments and no trailing slash.`,
    );
  }
  for (const reserved of RESERVED_PREFIXES) {
    if (basePath === reserved || basePath.startsWith(`${reserved}/`)) {
      throw new RouteValidationError(
        pluginId,
        `basePath "${basePath}" conflicts with reserved prefix "${reserved}".`,
      );
    }
  }
}

function parsePatternSegments(
  pluginId: string,
  basePath: string,
  pattern: string,
): {
  segments: RouteSegment[];
  normalizedPattern: string;
  hasWildcard: boolean;
} {
  if (pattern !== '' && !pattern.startsWith('/')) {
    throw new RouteValidationError(
      pluginId,
      `Invalid route pattern "${pattern}" under "${basePath}". Pattern must be empty or start with "/".`,
    );
  }

  const rawSegments = [...splitPath(basePath), ...splitPath(pattern)];
  const segments: RouteSegment[] = [];
  const paramNames = new Set<string>();
  let hasWildcard = false;

  for (let i = 0; i < rawSegments.length; i += 1) {
    const raw = rawSegments[i]!;
    if (raw.startsWith('*')) {
      if (i !== rawSegments.length - 1) {
        throw new RouteValidationError(
          pluginId,
          `Wildcard segment "${raw}" in pattern "${pattern}" must be the final segment.`,
        );
      }
      const name = raw.slice(1) || 'wildcard';
      if (paramNames.has(name)) {
        throw new RouteValidationError(
          pluginId,
          `Duplicate route parameter "${name}" in pattern "${pattern}".`,
        );
      }
      paramNames.add(name);
      hasWildcard = true;
      segments.push({ kind: 'wildcard', value: name });
    } else if (raw.startsWith(':')) {
      const name = raw.slice(1);
      if (!name) {
        throw new RouteValidationError(
          pluginId,
          `Empty parameter name in pattern "${pattern}".`,
        );
      }
      if (paramNames.has(name)) {
        throw new RouteValidationError(
          pluginId,
          `Duplicate route parameter "${name}" in pattern "${pattern}".`,
        );
      }
      paramNames.add(name);
      segments.push({ kind: 'param', value: name });
    } else {
      segments.push({ kind: 'static', value: raw });
    }
  }

  const normalizedPattern =
    '/' +
    segments
      .map((seg) => {
        if (seg.kind === 'static') return seg.value;
        if (seg.kind === 'param') return ':';
        return '*';
      })
      .join('/');

  return { segments, normalizedPattern, hasWildcard };
}

function compareCompiledRoutes(a: CompiledRoute, b: CompiledRoute): number {
  const minLen = Math.min(a.segments.length, b.segments.length);
  for (let i = 0; i < minLen; i += 1) {
    const rankDiff =
      SEGMENT_RANK[b.segments[i]!.kind] - SEGMENT_RANK[a.segments[i]!.kind];
    if (rankDiff !== 0) {
      return rankDiff;
    }
  }
  if (a.hasWildcard !== b.hasWildcard) {
    return a.hasWildcard ? 1 : -1;
  }
  return b.segments.length - a.segments.length;
}

export function compileRouteTable(
  entries: readonly SlotEntry<HttpRouteMount>[],
): CompileRoutesResult {
  const acceptedBasePaths: { basePath: string; pluginId: string }[] = [];
  const seenKeys = new Map<string, string>();
  const compiled: CompiledRoute[] = [];
  const rejected = new Map<string, RouteValidationError>();
  const pluginBasePaths = new Map<string, string[]>();

  for (const entry of entries) {
    const { pluginId, value: mount } = entry;
    try {
      validateBasePath(pluginId, mount.basePath);

      for (const existing of acceptedBasePaths) {
        if (basePathsOverlap(existing.basePath, mount.basePath)) {
          throw new RouteValidationError(
            pluginId,
            `basePath "${mount.basePath}" overlaps with existing basePath "${existing.basePath}" owned by plugin "${existing.pluginId}".`,
          );
        }
      }

      const mountCompiled: CompiledRoute[] = [];
      const mountKeys = new Set<string>();

      for (const route of mount.routes) {
        const { segments, normalizedPattern, hasWildcard } =
          parsePatternSegments(pluginId, mount.basePath, route.pattern);
        const key = `${route.method} ${normalizedPattern}`;
        if (mountKeys.has(key) || seenKeys.has(key)) {
          throw new RouteValidationError(
            pluginId,
            `Duplicate route collision for "${key}".`,
          );
        }
        mountKeys.add(key);
        mountCompiled.push({
          entryId: entry.id,
          pluginId,
          basePath: mount.basePath,
          method: route.method,
          normalizedPattern,
          segments,
          hasWildcard,
          route,
        });
      }

      acceptedBasePaths.push({ basePath: mount.basePath, pluginId });
      for (const key of mountKeys) {
        seenKeys.set(key, pluginId);
      }
      compiled.push(...mountCompiled);

      let list = pluginBasePaths.get(pluginId);
      if (!list) {
        list = [];
        pluginBasePaths.set(pluginId, list);
      }
      list.push(mount.basePath);
    } catch (error) {
      const validationError =
        error instanceof RouteValidationError
          ? error
          : new RouteValidationError(
              pluginId,
              error instanceof Error ? error.message : String(error),
            );
      if (!rejected.has(pluginId)) {
        rejected.set(pluginId, validationError);
      }
    }
  }

  compiled.sort(compareCompiledRoutes);

  return {
    routes: compiled,
    rejected,
    pluginBasePaths,
  };
}

export function matchCompiledRoute(
  routes: readonly CompiledRoute[],
  method: string,
  pathname: string,
): RouteMatch | undefined {
  const parts = splitPath(pathname);

  for (const entry of routes) {
    if (entry.method !== method) continue;

    if (!entry.hasWildcard && entry.segments.length !== parts.length) {
      continue;
    }
    if (entry.hasWildcard && parts.length < entry.segments.length - 1) {
      continue;
    }

    const params: Record<string, string> = {};
    let matched = true;

    for (let i = 0; i < entry.segments.length; i += 1) {
      const seg = entry.segments[i]!;
      if (seg.kind === 'wildcard') {
        params[seg.value] = parts
          .slice(i)
          .map((part) => decodeURIComponent(part))
          .join('/');
        break;
      }
      const actual = parts[i]!;
      if (seg.kind === 'static') {
        if (actual !== seg.value) {
          matched = false;
          break;
        }
      } else {
        params[seg.value] = decodeURIComponent(actual);
      }
    }

    if (matched) {
      return {
        pluginId: entry.pluginId,
        route: entry.route,
        params,
      };
    }
  }

  return undefined;
}
