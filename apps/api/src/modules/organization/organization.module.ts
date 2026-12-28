import { Module } from '@nestjs/common';
import { OrganizationReader } from './organization-reader.js';
import { SiteController } from './site.controller.js';
import { SiteService } from './site.service.js';

@Module({
  controllers: [SiteController],
  providers: [OrganizationReader, SiteService],
  exports: [OrganizationReader, SiteService],
})
export class OrganizationModule {}
