import {
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  Param,
  ParseUUIDPipe,
  Put,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  guardianListSchema,
  profileSchema,
  type GuardianList,
  type Profile,
} from '@coderog/contracts';
import { Client, type ClientInfo } from '../../http/client-info.js';
import { ApiInput, ApiProblems, ApiResult } from '../../http/openapi.js';
import { ValidBody } from '../../http/validation.js';
import { type Auth, CurrentAuth, RequirePermission } from '../access/index.js';
import { ProfilesService } from './profiles.service.js';

@ApiTags('People')
@RequirePermission('users.manage')
@Controller('api/v1/users/:id')
export class ProfilesController {
  constructor(@Inject(ProfilesService) private readonly profiles: ProfilesService) {}

  @Get('profile')
  @ApiOperation({ summary: 'Personal details, such as a phone number and school' })
  @ApiResult(profileSchema)
  @ApiProblems(401, 403, 404)
  get(@CurrentAuth() auth: Auth, @Param('id', ParseUUIDPipe) id: string): Promise<Profile> {
    return this.profiles.get(auth, id);
  }

  @Put('profile')
  @ApiOperation({ summary: 'Change personal details' })
  @ApiInput(profileSchema)
  @ApiResult(profileSchema)
  @ApiProblems(400, 401, 403, 404)
  update(
    @CurrentAuth() auth: Auth,
    @Param('id', ParseUUIDPipe) id: string,
    @ValidBody(profileSchema) input: Profile,
    @Client() client: ClientInfo,
  ): Promise<Profile> {
    return this.profiles.update(auth, id, input, client);
  }

  @Get('guardians')
  @ApiOperation({ summary: "Parents who can follow this student's progress" })
  @ApiResult(guardianListSchema)
  @ApiProblems(401, 403, 404)
  guardians(
    @CurrentAuth() auth: Auth,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<GuardianList> {
    return this.profiles.guardians(auth, id);
  }

  @Put('guardians/:guardianId')
  @HttpCode(204)
  @ApiOperation({ summary: "Let a parent's account follow this student" })
  @ApiProblems(401, 403, 404, 422)
  async addGuardian(
    @CurrentAuth() auth: Auth,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('guardianId', ParseUUIDPipe) guardianId: string,
    @Client() client: ClientInfo,
  ): Promise<void> {
    await this.profiles.addGuardian(auth, id, guardianId, client);
  }

  @Delete('guardians/:guardianId')
  @HttpCode(204)
  @ApiOperation({ summary: 'Stop a parent from following this student' })
  @ApiProblems(401, 403, 404)
  async removeGuardian(
    @CurrentAuth() auth: Auth,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('guardianId', ParseUUIDPipe) guardianId: string,
    @Client() client: ClientInfo,
  ): Promise<void> {
    await this.profiles.removeGuardian(auth, id, guardianId, client);
  }
}
