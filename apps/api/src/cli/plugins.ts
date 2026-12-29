import path from 'node:path';
import { partsOf } from '@coderog/plugin-sdk';
import { loadPlugins } from '../modules/integrations/index.js';

const list = (names = '') =>
  names
    .split(',')
    .map((name) => name.trim())
    .filter(Boolean);

/** For authors and operators: the same check as when the server starts. */
export async function checkPlugins(names: string[]): Promise<void> {
  // A folder on the command line is seen from where the person is.
  const given = names.map((name) => (/^\.{0,2}\//.test(name) ? path.resolve(name) : name));
  const plugins = await loadPlugins({
    PLUGINS: given.length > 0 ? given : list(process.env.PLUGINS),
    PLUGINS_PATH: process.env.PLUGINS_PATH ?? 'plugins',
  });
  if (plugins.length === 0) console.log('No plugins to check');
  for (const plugin of plugins) {
    console.log(`${plugin.key}: ${plugin.name} can be used for ${partsOf(plugin).join(', ')}`);
  }
}
