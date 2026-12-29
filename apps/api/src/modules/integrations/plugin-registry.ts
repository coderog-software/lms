import { Inject, Injectable } from '@nestjs/common';
import type { Plugin } from '@coderog/plugin-sdk';
import { Events } from '../events/index.js';
import { googleMeet } from './builtin/google-meet.js';
import { zoom } from './builtin/zoom.js';

export const LOADED_PLUGINS = Symbol('LOADED_PLUGINS');
const BUILT_IN = [zoom, googleMeet];
/** PayHere is not a plugin, but its messages arrive at the same kind of address. */
export const TAKEN_KEYS: readonly string[] = [...BUILT_IN.map(({ key }) => key), 'payhere'];

/** Everything that this server can connect to. */
@Injectable()
export class PluginRegistry {
  private readonly plugins = new Map<string, Plugin>();

  constructor(@Inject(LOADED_PLUGINS) loaded: Plugin[], @Inject(Events) events: Events) {
    for (const plugin of [...BUILT_IN, ...loaded]) {
      this.plugins.set(plugin.key, plugin);
      if (plugin.events) events.listen(plugin.key, plugin.events.types);
    }
  }

  all(): Plugin[] {
    return [...this.plugins.values()];
  }

  get(key: string): Plugin | undefined {
    return this.plugins.get(key);
  }

  isBuiltIn(key: string): boolean {
    return BUILT_IN.some((plugin) => plugin.key === key);
  }

  /** Pages that the browser may send a payment form to. */
  paymentOrigins(): string[] {
    return this.all().flatMap(({ payments }) => payments?.origins ?? []);
  }
}
