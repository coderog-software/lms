import { type DynamicModule, Module } from '@nestjs/common';
import { LoggerModule } from 'nestjs-pino';
import { APP_CONFIG, type AppConfig } from './config/config.js';
import { DatabaseModule } from './database/database.module.js';
import { AuditModule } from './modules/audit/index.js';
import { AnnouncementsModule } from './modules/announcements/index.js';
import { AssessmentsModule } from './modules/assessments/index.js';
import { ClassesModule } from './modules/classes/index.js';
import { CoursesModule } from './modules/courses/index.js';
import { FilesModule } from './modules/files/index.js';
import { FinanceModule } from './modules/finance/index.js';
import { HealthModule } from './modules/health/index.js';
import { IdentityModule } from './modules/identity/index.js';
import { JobsModule } from './modules/jobs/index.js';
import { MailModule } from './modules/mail/index.js';
import { MessagesModule } from './modules/messages/index.js';
import { OrganizationModule } from './modules/organization/index.js';
import { PlansModule } from './modules/plans/index.js';
import { PlatformModule } from './modules/platform/index.js';
import { ReportsModule } from './modules/reports/index.js';
import { TenancyModule } from './modules/tenancy/index.js';

@Module({})
export class AppModule {
  static register(config: AppConfig): DynamicModule {
    return {
      module: AppModule,
      imports: [
        {
          module: ConfigModule,
          global: true,
          providers: [{ provide: APP_CONFIG, useValue: config }],
          exports: [APP_CONFIG],
        },
        LoggerModule.forRoot({ pinoHttp: { level: config.LOG_LEVEL, autoLogging: false } }),
        DatabaseModule,
        TenancyModule,
        JobsModule,
        PlansModule,
        MailModule,
        OrganizationModule,
        AuditModule,
        IdentityModule,
        FilesModule,
        CoursesModule,
        ClassesModule,
        AssessmentsModule,
        AnnouncementsModule,
        FinanceModule,
        MessagesModule,
        ReportsModule,
        HealthModule,
        ...(config.TENANCY_MODE === 'multi' ? [PlatformModule] : []),
      ],
    };
  }
}

@Module({})
class ConfigModule {}
