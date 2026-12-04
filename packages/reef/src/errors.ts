import type { StandardSchemaV1Issue } from './types.js';

export class ReefError extends Error {
  readonly code: string;

  constructor(message: string, code = 'REEF_ERROR', options?: ErrorOptions) {
    super(message, options);
    this.name = 'ReefError';
    this.code = code;
  }
}

export class PluginAlreadyLoadedError extends ReefError {
  readonly pluginId: string;

  constructor(pluginId: string) {
    super(`Plugin "${pluginId}" is already loaded.`, 'PLUGIN_ALREADY_LOADED');
    this.name = 'PluginAlreadyLoadedError';
    this.pluginId = pluginId;
  }
}

export class PluginNotFoundError extends ReefError {
  readonly pluginId: string;

  constructor(pluginId: string) {
    super(`Plugin "${pluginId}" is not loaded.`, 'PLUGIN_NOT_FOUND');
    this.name = 'PluginNotFoundError';
    this.pluginId = pluginId;
  }
}

export class PluginProtectedError extends ReefError {
  readonly pluginId: string;

  constructor(pluginId: string) {
    super(
      `Plugin "${pluginId}" is protected and cannot be unloaded.`,
      'PLUGIN_PROTECTED',
    );
    this.name = 'PluginProtectedError';
    this.pluginId = pluginId;
  }
}

export class MissingDependencyError extends ReefError {
  readonly pluginId: string;
  readonly serviceId: string;

  constructor(pluginId: string, serviceId: string) {
    super(
      `Plugin "${pluginId}" requires missing service "${serviceId}".`,
      'MISSING_DEPENDENCY',
    );
    this.name = 'MissingDependencyError';
    this.pluginId = pluginId;
    this.serviceId = serviceId;
  }
}

export class DuplicateServiceError extends ReefError {
  readonly serviceId: string;
  readonly existingPluginId: string;
  readonly pluginId: string;

  constructor(serviceId: string, existingPluginId: string, pluginId: string) {
    super(
      `Service "${serviceId}" is already provided by plugin "${existingPluginId}" (attempted by "${pluginId}").`,
      'DUPLICATE_SERVICE',
    );
    this.name = 'DuplicateServiceError';
    this.serviceId = serviceId;
    this.existingPluginId = existingPluginId;
    this.pluginId = pluginId;
  }
}

export class CyclicDependencyError extends ReefError {
  readonly cycle: readonly string[];

  constructor(cycle: readonly string[]) {
    super(
      `Cyclic plugin dependency detected: ${cycle.join(' -> ')}.`,
      'CYCLIC_DEPENDENCY',
    );
    this.name = 'CyclicDependencyError';
    this.cycle = Object.freeze([...cycle]);
  }
}

export class DependentPluginsActiveError extends ReefError {
  readonly pluginId: string;
  readonly dependents: readonly string[];

  constructor(pluginId: string, dependents: readonly string[]) {
    super(
      `Cannot unload plugin "${pluginId}" while dependent plugins are active: ${dependents.join(', ')}.`,
      'DEPENDENT_PLUGINS_ACTIVE',
    );
    this.name = 'DependentPluginsActiveError';
    this.pluginId = pluginId;
    this.dependents = Object.freeze([...dependents]);
  }
}

export class PluginConfigError extends ReefError {
  readonly pluginId: string;
  readonly issues: readonly StandardSchemaV1Issue[];

  constructor(pluginId: string, issues: readonly StandardSchemaV1Issue[]) {
    const summary = issues.map((issue) => issue.message).join('; ');
    super(
      `Invalid configuration for plugin "${pluginId}": ${summary}`,
      'PLUGIN_CONFIG_INVALID',
    );
    this.name = 'PluginConfigError';
    this.pluginId = pluginId;
    this.issues = Object.freeze([...issues]);
  }
}
