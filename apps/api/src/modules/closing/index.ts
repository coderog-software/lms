import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/index.js';
import { IdentityModule } from '../identity/index.js';
import { OrganizationModule } from '../organization/index.js';
import { ClosingController } from './closing.controller.js';
import { DeletionService } from './deletion.service.js';
import { ExportService } from './export.service.js';

/** The way out: an organization can take everything with it, and have it deleted here. */
@Module({
  imports: [AuditModule, IdentityModule, OrganizationModule],
  controllers: [ClosingController],
  providers: [DeletionService, ExportService],
})
export class ClosingModule {}
