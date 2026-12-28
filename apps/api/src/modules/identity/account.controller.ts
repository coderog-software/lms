import {
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  Param,
  ParseUUIDPipe,
  Post,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  deviceListSchema,
  passwordChangeSchema,
  passwordConfirmSchema,
  recoveryCodesSchema,
  twoFactorCodeSchema,
  twoFactorSetupSchema,
  type DeviceList,
  type RecoveryCodes,
  type TwoFactorSetup,
} from '@coderog/contracts';
import type { z } from 'zod';
import { Client, type ClientInfo } from '../../http/client-info.js';
import { ApiInput, ApiProblems, ApiResult } from '../../http/openapi.js';
import { ValidBody } from '../../http/validation.js';
import { type Auth, CurrentAuth, SignedIn } from '../access/index.js';
import { AccountService } from './account.service.js';
import { SessionsService } from './sessions.service.js';

@ApiTags('My account')
@Controller('api/v1/me')
export class AccountController {
  constructor(
    @Inject(AccountService) private readonly account: AccountService,
    @Inject(SessionsService) private readonly sessions: SessionsService,
  ) {}

  @Post('password')
  @HttpCode(204)
  @SignedIn()
  @ApiOperation({ summary: 'Change my password and sign out my other devices' })
  @ApiInput(passwordChangeSchema)
  @ApiProblems(400, 401, 422, 429)
  async changePassword(
    @CurrentAuth() auth: Auth,
    @ValidBody(passwordChangeSchema) input: z.infer<typeof passwordChangeSchema>,
    @Client() client: ClientInfo,
  ): Promise<void> {
    await this.account.changePassword(auth, input.currentPassword, input.newPassword, client);
  }

  @Get('sessions')
  @SignedIn()
  @ApiOperation({ summary: 'Devices where I am signed in' })
  @ApiResult(deviceListSchema)
  @ApiProblems(401)
  listSessions(@CurrentAuth() auth: Auth): Promise<DeviceList> {
    return this.sessions.list(auth);
  }

  @Delete('sessions/:id')
  @HttpCode(204)
  @SignedIn()
  @ApiOperation({ summary: 'Sign one of my devices out' })
  @ApiProblems(401, 404)
  async revokeSession(
    @CurrentAuth() auth: Auth,
    @Param('id', ParseUUIDPipe) id: string,
    @Client() client: ClientInfo,
  ): Promise<void> {
    await this.account.revokeSession(auth, id, client);
  }

  @Post('two-factor/setup')
  @HttpCode(200)
  @SignedIn({ duringSetup: true })
  @ApiOperation({ summary: 'Get a new secret for my authenticator app' })
  @ApiInput(passwordConfirmSchema)
  @ApiResult(twoFactorSetupSchema)
  @ApiProblems(401, 409, 422, 429)
  setUp(
    @CurrentAuth() auth: Auth,
    @ValidBody(passwordConfirmSchema) input: z.infer<typeof passwordConfirmSchema>,
  ): Promise<TwoFactorSetup> {
    return this.account.setUpTwoFactor(auth, input.password);
  }

  @Post('two-factor/enable')
  @HttpCode(200)
  @SignedIn({ duringSetup: true })
  @ApiOperation({ summary: 'Turn two-factor login on. The recovery codes are shown only once' })
  @ApiInput(twoFactorCodeSchema)
  @ApiResult(recoveryCodesSchema)
  @ApiProblems(401, 409, 422, 429)
  enable(
    @CurrentAuth() auth: Auth,
    @ValidBody(twoFactorCodeSchema) input: z.infer<typeof twoFactorCodeSchema>,
    @Client() client: ClientInfo,
  ): Promise<RecoveryCodes> {
    return this.account.enableTwoFactor(auth, input.code, client);
  }

  @Post('two-factor/disable')
  @HttpCode(204)
  @SignedIn()
  @ApiOperation({ summary: 'Turn two-factor login off' })
  @ApiInput(passwordConfirmSchema)
  @ApiProblems(401, 409, 422, 429)
  async disable(
    @CurrentAuth() auth: Auth,
    @ValidBody(passwordConfirmSchema) input: z.infer<typeof passwordConfirmSchema>,
    @Client() client: ClientInfo,
  ): Promise<void> {
    await this.account.disableTwoFactor(auth, input.password, client);
  }
}
