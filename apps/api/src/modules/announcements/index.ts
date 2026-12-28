import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/index.js';
import { ClassesModule } from '../classes/index.js';
import { OrganizationModule } from '../organization/index.js';
import { AnnouncementsController } from './announcements.controller.js';
import { AnnouncementsService } from './announcements.service.js';

@Module({
  imports: [AuditModule, ClassesModule, OrganizationModule],
  controllers: [AnnouncementsController],
  providers: [AnnouncementsService],
})
export class AnnouncementsModule {}
