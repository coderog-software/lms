import { Module } from '@nestjs/common';
import { AssessmentsModule } from '../assessments/index.js';
import { AuditModule } from '../audit/index.js';
import { ClassesModule } from '../classes/index.js';
import { CoursesModule } from '../courses/index.js';
import { MessagesModule } from '../messages/index.js';
import { OrganizationModule } from '../organization/index.js';
import { AnalyticsService } from './analytics.service.js';
import { Calculator } from './calculator.js';
import { CertificatesService } from './certificates.service.js';
import {
  CertificatesController,
  LearningReportsController,
  ReportsController,
} from './reports.controller.js';
import { ReportSettingsService } from './settings.service.js';
import { TermsService } from './terms.service.js';

@Module({
  imports: [
    AssessmentsModule,
    AuditModule,
    ClassesModule,
    CoursesModule,
    MessagesModule,
    OrganizationModule,
  ],
  controllers: [ReportsController, LearningReportsController, CertificatesController],
  providers: [
    AnalyticsService,
    Calculator,
    CertificatesService,
    ReportSettingsService,
    TermsService,
  ],
})
export class ReportsModule {}
