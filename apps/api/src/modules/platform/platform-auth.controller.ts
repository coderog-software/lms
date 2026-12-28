import { Controller, Get, HttpCode, Inject, Post, Req, Res } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  loginResultSchema,
  loginSchema,
  passwordChangeSchema,
  passwordConfirmSchema,
  passwordSetSchema,
  platformSessionSchema,
  recoveryCodesSchema,
  twoFactorCodeSchema,
  twoFactorLoginSchema,
  twoFactorSetupSchema,
  type LoginInput,
  type LoginResult,
  type PlatformSession,
  type RecoveryCodes,
  type TwoFactorLoginInput,
  type TwoFactorSetup,
} from '@coderog/contracts';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { z } from 'zod';
import { Client, type ClientInfo } from '../../http/client-info.js';
import { ApiInput, ApiProblems, ApiResult } from '../../http/openapi.js';
import { ValidBody } from '../../http/validation.js';
import { PlatformOnly, Public } from '../access/index.js';
import { clearSessionCookie, setSessionCookie } from '../identity/index.js';
import { CurrentAdmin, type PlatformAuth } from './platform-auth.js';
import { PlatformAuthService } from './platform-auth.service.js';

@ApiTags('Platform: signing in')
@Controller('api/v1/platform')
export class PlatformAuthController {
  constructor(@Inject(PlatformAuthService) private readonly auth: PlatformAuthService) {}

  @Post('auth/login')
  @HttpCode(200)
  @Public()
  @ApiOperation({ summary: 'Sign in as a platform administrator' })
  @ApiInput(loginSchema)
  @ApiResult(loginResultSchema)
  @ApiProblems(400, 401, 429)
  async login(
    @ValidBody(loginSchema) input: LoginInput,
    @Client() client: ClientInfo,
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<LoginResult> {
    const outcome = await this.auth.login(input, client);
    if (outcome.status === 'two_factor_required') return outcome;
    setSessionCookie(request, reply, outcome.token);
    return { status: 'signed_in' };
  }

  @Post('auth/two-factor')
  @HttpCode(200)
  @Public()
  @ApiOperation({ summary: 'Finish signing in with a code' })
  @ApiInput(twoFactorLoginSchema)
  @ApiResult(loginResultSchema)
  @ApiProblems(400, 401, 429)
  async twoFactor(
    @ValidBody(twoFactorLoginSchema) input: TwoFactorLoginInput,
    @Client() client: ClientInfo,
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<LoginResult> {
    setSessionCookie(request, reply, await this.auth.finishTwoFactor(input, client));
    return { status: 'signed_in' };
  }

  @Post('auth/password')
  @HttpCode(204)
  @Public()
  @ApiOperation({ summary: 'Choose a password with a one-time link' })
  @ApiInput(passwordSetSchema)
  @ApiProblems(400, 410, 422)
  async setPassword(
    @ValidBody(passwordSetSchema) input: z.infer<typeof passwordSetSchema>,
    @Client() client: ClientInfo,
  ): Promise<void> {
    await this.auth.setPassword(input.token, input.password, client);
  }

  @Get('auth/session')
  @PlatformOnly({ duringSetup: true })
  @ApiOperation({ summary: 'The signed-in administrator' })
  @ApiResult(platformSessionSchema)
  @ApiProblems(401)
  session(@CurrentAdmin() auth: PlatformAuth): PlatformSession {
    return {
      user: {
        id: auth.adminId,
        displayName: auth.displayName,
        email: auth.email,
        twoFactorEnabled: auth.twoFactorEnabled,
      },
      role: auth.role,
      twoFactorSetupRequired: !auth.twoFactorEnabled,
    };
  }

  @Post('auth/logout')
  @HttpCode(204)
  @PlatformOnly({ duringSetup: true })
  @ApiOperation({ summary: 'Sign out' })
  @ApiProblems(401)
  async logout(
    @CurrentAdmin() auth: PlatformAuth,
    @Client() client: ClientInfo,
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<void> {
    await this.auth.logout(auth, client);
    clearSessionCookie(request, reply);
  }

  @Post('me/password')
  @HttpCode(204)
  @PlatformOnly()
  @ApiOperation({ summary: 'Change my password and sign out my other devices' })
  @ApiInput(passwordChangeSchema)
  @ApiProblems(400, 401, 403, 422, 429)
  async changePassword(
    @CurrentAdmin() auth: PlatformAuth,
    @ValidBody(passwordChangeSchema) input: z.infer<typeof passwordChangeSchema>,
    @Client() client: ClientInfo,
  ): Promise<void> {
    await this.auth.changePassword(auth, input.currentPassword, input.newPassword, client);
  }

  @Post('me/two-factor/setup')
  @HttpCode(200)
  @PlatformOnly({ duringSetup: true })
  @ApiOperation({ summary: 'Get a new secret for my authenticator app' })
  @ApiInput(passwordConfirmSchema)
  @ApiResult(twoFactorSetupSchema)
  @ApiProblems(401, 409, 422, 429)
  setUp(
    @CurrentAdmin() auth: PlatformAuth,
    @ValidBody(passwordConfirmSchema) input: z.infer<typeof passwordConfirmSchema>,
  ): Promise<TwoFactorSetup> {
    return this.auth.setUpTwoFactor(auth, input.password);
  }

  @Post('me/two-factor/enable')
  @HttpCode(200)
  @PlatformOnly({ duringSetup: true })
  @ApiOperation({ summary: 'Turn two-factor login on. The recovery codes are shown only once' })
  @ApiInput(twoFactorCodeSchema)
  @ApiResult(recoveryCodesSchema)
  @ApiProblems(401, 409, 422, 429)
  enable(
    @CurrentAdmin() auth: PlatformAuth,
    @ValidBody(twoFactorCodeSchema) input: z.infer<typeof twoFactorCodeSchema>,
    @Client() client: ClientInfo,
  ): Promise<RecoveryCodes> {
    return this.auth.enableTwoFactor(auth, input.code, client);
  }
}
