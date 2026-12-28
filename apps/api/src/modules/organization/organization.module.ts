import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/index.js';
import { OrganizationReader } from './organization-reader.js';
import { SettingsController } from './settings.controller.js';
import { SettingsService } from './settings.service.js';
import { SiteController } from './site.controller.js';
import { SiteService } from './site.service.js';

@Module({
  imports: [AuditModule],
  controllers: [SiteController, SettingsController],
  providers: [OrganizationReader, SettingsService, SiteService],
  exports: [OrganizationReader, SiteService],
})
export class OrganizationModule {}
