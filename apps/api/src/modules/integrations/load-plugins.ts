import { createRequire } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { checkPlugin, type Plugin } from '@coderog/plugin-sdk';
import type { AppConfig } from '../../config/config.js';
import { TAKEN_KEYS } from './plugin-registry.js';

/**
 * Loads the plugins that the operator listed. Their code runs with everything that this server may
 * do, so nobody else can add one. The server does not start with a broken plugin: that would be
 * noticed only when a class needs it.
 */
export async function loadPlugins(
  config: Pick<AppConfig, 'PLUGINS' | 'PLUGINS_PATH'>,
): Promise<Plugin[]> {
  const plugins: Plugin[] = [];
  for (const name of config.PLUGINS) {
    let loaded: unknown;
    try {
      const file = locate(name, path.resolve(config.PLUGINS_PATH));
      loaded = ((await import(pathToFileURL(file).href)) as { default?: unknown }).default;
    } catch (error) {
      throw new Error(`The plugin ${name} cannot be loaded: ${(error as Error).message}`, {
        cause: error,
      });
    }
    const wrong = checkPlugin(loaded);
    if (wrong.length > 0) {
      throw new Error(`The plugin ${name} cannot be used:\n- ${wrong.join('\n- ')}`);
    }
    const plugin = loaded as Plugin;
    if ([...TAKEN_KEYS, ...plugins.map(({ key }) => key)].includes(plugin.key)) {
      throw new Error(`The plugin ${name} needs another key. "${plugin.key}" is already used`);
    }
    plugins.push(plugin);
  }
  return plugins;
}

/** A path as it is. A package from the operator's folder first, then one that came with the server. */
function locate(name: string, folder: string): string {
  if (/^\.{0,2}\//.test(name))
    return createRequire(`${folder}/`).resolve(path.resolve(folder, name));
  try {
    return createRequire(`${folder}/`).resolve(name);
  } catch (error) {
    if ((error as { code?: string }).code !== 'MODULE_NOT_FOUND') throw error;
    return createRequire(import.meta.url).resolve(name);
  }
}
