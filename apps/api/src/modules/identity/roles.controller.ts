import {
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  customRoleSchema,
  roleInputSchema,
  roleListSchema,
  securitySettingsSchema,
  type CustomRole,
  type RoleInput,
  type RoleList,
  type SecuritySettings,
} from '@coderog/contracts';
import { Client, type ClientInfo } from '../../http/client-info.js';
import { ApiInput, ApiProblems, ApiResult } from '../../http/openapi.js';
import { ValidBody } from '../../http/validation.js';
import { type Auth, CurrentAuth, RequirePermission } from '../access/index.js';
import { RolesService } from './roles.service.js';

@ApiTags('Roles')
@Controller('api/v1')
export class RolesController {
  constructor(@Inject(RolesService) private readonly roles: RolesService) {}

  @Get('roles')
  @RequirePermission('roles.read')
  @ApiOperation({ summary: 'Preset and custom roles' })
  @ApiResult(roleListSchema)
  @ApiProblems(401, 403)
  list(): Promise<RoleList> {
    return this.roles.list();
  }

  @Post('roles')
  @RequirePermission('roles.manage')
  @ApiOperation({ summary: 'Create a custom role from permissions I hold' })
  @ApiInput(roleInputSchema)
  @ApiResult(customRoleSchema, 201)
  @ApiProblems(400, 401, 403, 409)
  create(
    @CurrentAuth() auth: Auth,
    @ValidBody(roleInputSchema) input: RoleInput,
    @Client() client: ClientInfo,
  ): Promise<CustomRole> {
    return this.roles.create(auth, input, client);
  }

  @Put('roles/:id')
  @RequirePermission('roles.manage')
  @ApiOperation({ summary: 'Change a custom role for everyone who has it' })
  @ApiInput(roleInputSchema)
  @ApiResult(customRoleSchema)
  @ApiProblems(400, 401, 403, 404, 409)
  update(
    @CurrentAuth() auth: Auth,
    @Param('id', ParseUUIDPipe) id: string,
    @ValidBody(roleInputSchema) input: RoleInput,
    @Client() client: ClientInfo,
  ): Promise<CustomRole> {
    return this.roles.update(auth, id, input, client);
  }

  @Delete('roles/:id')
  @HttpCode(204)
  @RequirePermission('roles.manage')
  @ApiOperation({ summary: 'Delete a custom role that nobody has' })
  @ApiProblems(401, 403, 404, 409)
  async delete(
    @CurrentAuth() auth: Auth,
    @Param('id', ParseUUIDPipe) id: string,
    @Client() client: ClientInfo,
  ): Promise<void> {
    await this.roles.delete(auth, id, client);
  }

  @Get('security-settings')
  @RequirePermission('security.manage')
  @ApiOperation({ summary: 'Sign-in rules of the organization' })
  @ApiResult(securitySettingsSchema)
  @ApiProblems(401, 403)
  security(): Promise<SecuritySettings> {
    return this.roles.security();
  }

  @Put('security-settings')
  @RequirePermission('security.manage')
  @ApiOperation({ summary: 'Change the sign-in rules' })
  @ApiInput(securitySettingsSchema)
  @ApiResult(securitySettingsSchema)
  @ApiProblems(400, 401, 403)
  updateSecurity(
    @CurrentAuth() auth: Auth,
    @ValidBody(securitySettingsSchema) input: SecuritySettings,
    @Client() client: ClientInfo,
  ): Promise<SecuritySettings> {
    return this.roles.updateSecurity(auth, input, client);
  }
}
