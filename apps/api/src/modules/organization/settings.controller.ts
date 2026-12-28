import {
  Body,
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
import { ApiConsumes, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  organizationSettingsSchema,
  orgUnitInputSchema,
  orgUnitListSchema,
  orgUnitSchema,
  overviewSchema,
  type OrganizationSettings,
  type OrgUnit,
  type OrgUnitInput,
  type OrgUnitList,
  type Overview,
} from '@coderog/contracts';
import { Client, type ClientInfo } from '../../http/client-info.js';
import { ApiInput, ApiProblems, ApiResult } from '../../http/openapi.js';
import { ValidBody } from '../../http/validation.js';
import { type Auth, CurrentAuth, RequirePermission } from '../access/index.js';
import { SettingsService } from './settings.service.js';

@ApiTags('Organization')
@Controller('api/v1/organization')
export class SettingsController {
  constructor(@Inject(SettingsService) private readonly settings: SettingsService) {}

  @Get('overview')
  @RequirePermission('organization.manage')
  @ApiOperation({ summary: 'Totals for the start page' })
  @ApiResult(overviewSchema)
  @ApiProblems(401, 403)
  overview(): Promise<Overview> {
    return this.settings.overview();
  }

  @Get('settings')
  @RequirePermission('organization.manage')
  @ApiOperation({ summary: 'Name, branding, languages, time zone and currency' })
  @ApiResult(organizationSettingsSchema)
  @ApiProblems(401, 403)
  get(): Promise<OrganizationSettings> {
    return this.settings.get();
  }

  @Put('settings')
  @RequirePermission('organization.manage')
  @ApiOperation({ summary: 'Change the organization settings' })
  @ApiInput(organizationSettingsSchema)
  @ApiResult(organizationSettingsSchema)
  @ApiProblems(400, 401, 403)
  update(
    @CurrentAuth() auth: Auth,
    @ValidBody(organizationSettingsSchema) input: OrganizationSettings,
    @Client() client: ClientInfo,
  ): Promise<OrganizationSettings> {
    return this.settings.update(auth, input, client);
  }

  @Put('logo')
  @HttpCode(204)
  @RequirePermission('organization.manage')
  @ApiOperation({ summary: 'Upload a logo: PNG, JPEG or WebP, up to 256 KB, as the request body' })
  @ApiConsumes('image/png', 'image/jpeg', 'image/webp')
  @ApiProblems(401, 403, 413, 422)
  async setLogo(
    @CurrentAuth() auth: Auth,
    @Body() content: unknown,
    @Client() client: ClientInfo,
  ): Promise<void> {
    await this.settings.setLogo(auth, content, client);
  }

  @Delete('logo')
  @HttpCode(204)
  @RequirePermission('organization.manage')
  @ApiOperation({ summary: 'Remove the logo' })
  @ApiProblems(401, 403)
  async removeLogo(@CurrentAuth() auth: Auth, @Client() client: ClientInfo): Promise<void> {
    await this.settings.removeLogo(auth, client);
  }

  @Get('units')
  @RequirePermission('branches.manage')
  @ApiOperation({ summary: 'Countries, regions and branches' })
  @ApiResult(orgUnitListSchema)
  @ApiProblems(401, 403)
  units(): Promise<OrgUnitList> {
    return this.settings.units();
  }

  @Post('units')
  @RequirePermission('branches.manage')
  @ApiOperation({ summary: 'Add a country, region or branch' })
  @ApiInput(orgUnitInputSchema)
  @ApiResult(orgUnitSchema, 201)
  @ApiProblems(400, 401, 403, 422)
  createUnit(
    @CurrentAuth() auth: Auth,
    @ValidBody(orgUnitInputSchema) input: OrgUnitInput,
    @Client() client: ClientInfo,
  ): Promise<OrgUnit> {
    return this.settings.createUnit(auth, input, client);
  }

  @Put('units/:id')
  @RequirePermission('branches.manage')
  @ApiOperation({ summary: 'Change or move a country, region or branch' })
  @ApiInput(orgUnitInputSchema)
  @ApiResult(orgUnitSchema)
  @ApiProblems(400, 401, 403, 404, 409, 422)
  updateUnit(
    @CurrentAuth() auth: Auth,
    @Param('id', ParseUUIDPipe) id: string,
    @ValidBody(orgUnitInputSchema) input: OrgUnitInput,
    @Client() client: ClientInfo,
  ): Promise<OrgUnit> {
    return this.settings.updateUnit(auth, id, input, client);
  }

  @Delete('units/:id')
  @HttpCode(204)
  @RequirePermission('branches.manage')
  @ApiOperation({ summary: 'Delete a country, region or branch that nothing uses' })
  @ApiProblems(401, 403, 404, 409)
  async deleteUnit(
    @CurrentAuth() auth: Auth,
    @Param('id', ParseUUIDPipe) id: string,
    @Client() client: ClientInfo,
  ): Promise<void> {
    await this.settings.deleteUnit(auth, id, client);
  }
}
