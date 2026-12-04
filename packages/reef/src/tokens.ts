import { ReefError } from './errors.js';
import type { ReefPlugin, ServiceToken, SlotToken } from './types.js';

export function defineSlot<T>(id: string): SlotToken<T> {
  if (!id || typeof id !== 'string') {
    throw new ReefError('Slot id must be a non-empty string.', 'INVALID_SLOT');
  }
  return Object.freeze({ id }) as SlotToken<T>;
}

export function defineService<T>(id: string): ServiceToken<T> {
  if (!id || typeof id !== 'string') {
    throw new ReefError(
      'Service id must be a non-empty string.',
      'INVALID_SERVICE',
    );
  }
  return Object.freeze({ id }) as ServiceToken<T>;
}

export function definePlugin<
  TConfig = unknown,
  TProvides extends readonly ServiceToken<unknown>[] =
    readonly ServiceToken<unknown>[],
  TRequires extends readonly ServiceToken<unknown>[] =
    readonly ServiceToken<unknown>[],
  TOptional extends readonly ServiceToken<unknown>[] =
    readonly ServiceToken<unknown>[],
>(
  def: ReefPlugin<TConfig, TProvides, TRequires, TOptional>,
): ReefPlugin<TConfig, TProvides, TRequires, TOptional> {
  return def;
}
