import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { AuditModule } from '../audit/index.js';
import { OrganizationModule } from '../organization/index.js';
import { AccessLinksService } from './access-links.service.js';
import { AccountController } from './account.controller.js';
import { AccountService } from './account.service.js';
import { AuthController } from './auth.controller.js';
import { AuthGuard } from './auth.guard.js';
import { AuthService } from './auth.service.js';
import { People } from './people.js';
import { RateLimiter } from './rate-limiter.js';
import { RolesController } from './roles.controller.js';
import { RolesService } from './roles.service.js';
import { SessionsService } from './sessions.service.js';
import { UsersController } from './users.controller.js';
import { UsersService } from './users.service.js';

@Module({
  imports: [AuditModule, OrganizationModule],
  controllers: [AuthController, AccountController, UsersController, RolesController],
  providers: [
    { provide: APP_GUARD, useClass: AuthGuard },
    AccessLinksService,
    AccountService,
    AuthService,
    People,
    RateLimiter,
    RolesService,
    SessionsService,
    UsersService,
  ],
})
export class IdentityModule {}

export { hashPassword } from './passwords.js';
export { hashToken, newToken } from './tokens.js';
