import { type DynamicModule, Module } from '@nestjs/common';
import type { Plugin } from '@coderog/plugin-sdk';
import { AuditModule } from '../audit/index.js';
import { IdentityModule } from '../identity/index.js';
import { IntegrationsController } from './integrations.controller.js';
import { Integrations } from './integrations.service.js';
import { LOADED_PLUGINS, PluginRegistry } from './plugin-registry.js';

@Module({})
export class IntegrationsModule {
  static register(plugins: Plugin[]): DynamicModule {
    return {
      module: IntegrationsModule,
      global: true,
      imports: [AuditModule, IdentityModule],
      controllers: [IntegrationsController],
      providers: [{ provide: LOADED_PLUGINS, useValue: plugins }, Integrations, PluginRegistry],
      exports: [Integrations, PluginRegistry],
    };
  }
}

export { Integrations, PluginRegistry };
export { loadPlugins } from './load-plugins.js';
