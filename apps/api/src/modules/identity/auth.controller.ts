import { Controller, Get, HttpCode, Inject, Post, Req, Res } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  loginResultSchema,
  loginSchema,
  passwordResetRequestSchema,
  passwordSetSchema,
  sessionInfoSchema,
  twoFactorLoginSchema,
  type LoginInput,
  type LoginResult,
  type SessionInfo,
  type TwoFactorLoginInput,
} from '@coderog/contracts';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { z } from 'zod';
import { Client, type ClientInfo } from '../../http/client-info.js';
import { ApiInput, ApiProblems, ApiResult } from '../../http/openapi.js';
import { ValidBody } from '../../http/validation.js';
import { type Auth, CurrentAuth, Public, SignedIn } from '../access/index.js';
import { AuthService, type LoginOutcome } from './auth.service.js';
import { clearSessionCookie, setSessionCookie } from './session-cookie.js';

@ApiTags('Signing in')
@Controller('api/v1/auth')
export class AuthController {
  constructor(@Inject(AuthService) private readonly auth: AuthService) {}

  @Post('login')
  @HttpCode(200)
  @Public()
  @ApiOperation({ summary: 'Sign in and receive a session cookie, or a two-factor challenge' })
  @ApiInput(loginSchema)
  @ApiResult(loginResultSchema)
  @ApiProblems(400, 401, 429)
  async login(
    @ValidBody(loginSchema) input: LoginInput,
    @Client() client: ClientInfo,
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<LoginResult> {
    return finish(await this.auth.login(input, client), request, reply);
  }

  @Post('two-factor')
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
    return finish(await this.auth.finishTwoFactor(input, client), request, reply);
  }

  @Get('session')
  @SignedIn({ duringSetup: true })
  @ApiOperation({ summary: 'The signed-in person and what they may do' })
  @ApiResult(sessionInfoSchema)
  @ApiProblems(401)
  session(@CurrentAuth() auth: Auth): SessionInfo {
    return auth.info;
  }

  @Post('logout')
  @HttpCode(204)
  @SignedIn({ duringSetup: true })
  @ApiOperation({ summary: 'Sign out of this device' })
  @ApiProblems(401)
  async logout(
    @CurrentAuth() auth: Auth,
    @Client() client: ClientInfo,
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<void> {
    await this.auth.logout(auth, client);
    clearSessionCookie(request, reply);
  }

  @Post('password-reset')
  @HttpCode(202)
  @Public()
  @ApiOperation({ summary: 'Email a link for a new password, if the address has an account' })
  @ApiInput(passwordResetRequestSchema)
  @ApiProblems(400, 409, 429)
  async requestReset(
    @ValidBody(passwordResetRequestSchema) input: z.infer<typeof passwordResetRequestSchema>,
    @Client() client: ClientInfo,
  ): Promise<void> {
    await this.auth.requestReset(input.email, client);
  }

  @Post('password')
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
}

function finish(outcome: LoginOutcome, request: FastifyRequest, reply: FastifyReply): LoginResult {
  if (outcome.status === 'two_factor_required') return outcome;
  setSessionCookie(request, reply, outcome.token);
  return { status: 'signed_in' };
}
