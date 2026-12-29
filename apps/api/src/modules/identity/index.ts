import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { AuditModule } from '../audit/index.js';
import { OrganizationModule } from '../organization/index.js';
import { AccessLinksService } from './access-links.service.js';
import { AccountController } from './account.controller.js';
import { AccountService } from './account.service.js';
import { ApiKeysController } from './api-keys.controller.js';
import { ApiKeysService } from './api-keys.service.js';
import { AuthController } from './auth.controller.js';
import { AuthGuard } from './auth.guard.js';
import { AuthService } from './auth.service.js';
import { People } from './people.js';
import { ProfilesController } from './profiles.controller.js';
import { ProfilesService } from './profiles.service.js';
import { RateLimiter } from './rate-limiter.js';
import { RolesController } from './roles.controller.js';
import { RolesService } from './roles.service.js';
import { SessionsService } from './sessions.service.js';
import { UsersController } from './users.controller.js';
import { UsersService } from './users.service.js';

@Module({
  imports: [AuditModule, OrganizationModule],
  controllers: [
    AuthController,
    AccountController,
    UsersController,
    ProfilesController,
    RolesController,
    ApiKeysController,
  ],
  providers: [
    { provide: APP_GUARD, useClass: AuthGuard },
    AccessLinksService,
    AccountService,
    ApiKeysService,
    AuthService,
    People,
    RateLimiter,
    RolesService,
    SessionsService,
    UsersService,
    ProfilesService,
  ],
  exports: [AccountService, ProfilesService],
})
export class IdentityModule {}

export { AccountService, ProfilesService };
export { hashPassword, isWeakPassword, verifyPassword } from './passwords.js';
export { hashToken, newToken } from './tokens.js';

// For platform administrators, who sign in the same way but live in other tables.
export { translateConflicts } from './database-errors.js';
export { countAttempts, giveAttemptsBack, type Limit } from './rate-limiter.js';
export { open, seal } from './secret-box.js';
export { clearSessionCookie, readSessionCookie, setSessionCookie } from './session-cookie.js';
export {
  base32,
  matchTotp,
  newRecoveryCodes,
  newTotpSecret,
  normalizeRecoveryCode,
  totpUri,
} from './totp.js';
