import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { AdminsService } from './admins.service.js';
import { OrganizationsService } from './organizations.service.js';
import { PlatformAuditService } from './platform-audit.service.js';
import { PlatformAuthController } from './platform-auth.controller.js';
import { PlatformAuthService } from './platform-auth.service.js';
import {
  AdministrationController,
  OrganizationsController,
  SignupController,
} from './platform.controller.js';
import { PlatformDb } from './platform-db.js';
import { PlatformGuard } from './platform.guard.js';
import { SignupService } from './signup.service.js';
import { SubscriptionsController } from './subscriptions.controller.js';
import { SubscriptionsService } from './subscriptions.service.js';

/** Only loaded in multi mode. A server for one organization has no platform to administer. */
@Module({
  controllers: [
    PlatformAuthController,
    SignupController,
    OrganizationsController,
    AdministrationController,
    SubscriptionsController,
  ],
  providers: [
    { provide: APP_GUARD, useClass: PlatformGuard },
    AdminsService,
    OrganizationsService,
    PlatformAuditService,
    PlatformAuthService,
    PlatformDb,
    SignupService,
    SubscriptionsService,
  ],
})
export class PlatformModule {}

export { provisionTenant, type NewTenant } from './provision.js';
export { SignupService };
