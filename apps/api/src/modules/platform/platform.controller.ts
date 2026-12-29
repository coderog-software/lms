import {
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  accessLinkSchema,
  auditListQuerySchema,
  newOrganizationResultSchema,
  newOrganizationSchema,
  newPlatformAdminResultSchema,
  newPlatformAdminSchema,
  organizationDeletionSchema,
  organizationDetailSchema,
  organizationListQuerySchema,
  organizationListSchema,
  organizationStatusChangeSchema,
  platformAdminListSchema,
  platformAdminSchema,
  platformAdminUpdateSchema,
  platformAuditListSchema,
  platformOverviewSchema,
  platformSettingsSchema,
  platformSettingsViewSchema,
  signupConfirmSchema,
  signupResultSchema,
  type AccessLink,
  type AuditListQuery,
  type NewOrganization,
  type NewOrganizationResult,
  type NewPlatformAdmin,
  type NewPlatformAdminResult,
  type OrganizationDeletion,
  type OrganizationDetail,
  type OrganizationList,
  type OrganizationListQuery,
  type OrganizationStatusChange,
  type PlatformAdmin,
  type PlatformAdminList,
  type PlatformAdminUpdate,
  type PlatformAuditList,
  type PlatformOverview,
  type PlatformSettings,
  type PlatformSettingsView,
  type SignupConfirm,
  type SignupResult,
} from '@coderog/contracts';
import { Client, type ClientInfo } from '../../http/client-info.js';
import { ApiInput, ApiProblems, ApiResult } from '../../http/openapi.js';
import { ValidBody, ValidQuery } from '../../http/validation.js';
import { PlatformOnly, Public } from '../access/index.js';
import { AdminsService } from './admins.service.js';
import { OrganizationsService } from './organizations.service.js';
import { PlatformAuditService } from './platform-audit.service.js';
import { CurrentAdmin, type PlatformAuth } from './platform-auth.js';
import { SignupService } from './signup.service.js';

@ApiTags('Platform: sign-up')
@Public()
@Controller('api/v1/platform/signup')
export class SignupController {
  constructor(@Inject(SignupService) private readonly signup: SignupService) {}

  @Post()
  @HttpCode(202)
  @ApiOperation({ summary: 'Ask to open an organization. Sends a link to confirm the address' })
  @ApiInput(newOrganizationSchema)
  @ApiProblems(400, 403, 409, 429)
  async request(
    @ValidBody(newOrganizationSchema) input: NewOrganization,
    @Client() client: ClientInfo,
  ): Promise<void> {
    await this.signup.request(input, client);
  }

  @Post('confirm')
  @HttpCode(200)
  @ApiOperation({ summary: 'Open the organization with the emailed link' })
  @ApiInput(signupConfirmSchema)
  @ApiResult(signupResultSchema)
  @ApiProblems(400, 403, 409, 410, 422)
  confirm(
    @ValidBody(signupConfirmSchema) input: SignupConfirm,
    @Client() client: ClientInfo,
  ): Promise<SignupResult> {
    return this.signup.confirm(input, client);
  }
}

@ApiTags('Platform: organizations')
@PlatformOnly()
@Controller('api/v1/platform')
export class OrganizationsController {
  constructor(@Inject(OrganizationsService) private readonly organizations: OrganizationsService) {}

  @Get('overview')
  @ApiOperation({ summary: 'Totals for the start page' })
  @ApiResult(platformOverviewSchema)
  @ApiProblems(401, 403)
  overview(): Promise<PlatformOverview> {
    return this.organizations.overview();
  }

  @Get('organizations')
  @ApiOperation({ summary: 'Organizations, newest first' })
  @ApiInput(organizationListQuerySchema, 'query')
  @ApiResult(organizationListSchema)
  @ApiProblems(401, 403)
  list(
    @ValidQuery(organizationListQuerySchema) query: OrganizationListQuery,
  ): Promise<OrganizationList> {
    return this.organizations.list(query);
  }

  @Post('organizations')
  @ApiOperation({ summary: 'Open an organization and invite its owner' })
  @ApiInput(newOrganizationSchema)
  @ApiResult(newOrganizationResultSchema, 201)
  @ApiProblems(400, 401, 403, 409)
  create(
    @CurrentAdmin() auth: PlatformAuth,
    @ValidBody(newOrganizationSchema) input: NewOrganization,
    @Client() client: ClientInfo,
  ): Promise<NewOrganizationResult> {
    return this.organizations.create(auth, input, client);
  }

  @Get('organizations/:id')
  @ApiOperation({ summary: 'One organization with its usage totals' })
  @ApiResult(organizationDetailSchema)
  @ApiProblems(401, 403, 404)
  get(@Param('id', ParseUUIDPipe) id: string): Promise<OrganizationDetail> {
    return this.organizations.get(id);
  }

  @Put('organizations/:id/status')
  @ApiOperation({ summary: 'Suspend or reopen an organization' })
  @ApiInput(organizationStatusChangeSchema)
  @ApiResult(organizationDetailSchema)
  @ApiProblems(400, 401, 403, 404)
  changeStatus(
    @CurrentAdmin() auth: PlatformAuth,
    @Param('id', ParseUUIDPipe) id: string,
    @ValidBody(organizationStatusChangeSchema) input: OrganizationStatusChange,
    @Client() client: ClientInfo,
  ): Promise<OrganizationDetail> {
    return this.organizations.changeStatus(auth, id, input, client);
  }

  @Post('organizations/:id/deletion')
  @HttpCode(200)
  @PlatformOnly({ superOnly: true })
  @ApiOperation({ summary: 'Delete a suspended organization with everything in it, after 30 days' })
  @ApiInput(organizationDeletionSchema)
  @ApiResult(organizationDetailSchema)
  @ApiProblems(400, 401, 403, 404, 409, 422)
  planDeletion(
    @CurrentAdmin() auth: PlatformAuth,
    @Param('id', ParseUUIDPipe) id: string,
    @ValidBody(organizationDeletionSchema) input: OrganizationDeletion,
    @Client() client: ClientInfo,
  ): Promise<OrganizationDetail> {
    return this.organizations.planDeletion(auth, id, input, client);
  }

  @Delete('organizations/:id/deletion')
  @PlatformOnly({ superOnly: true })
  @ApiOperation({ summary: 'Keep an organization that was to be deleted' })
  @ApiResult(organizationDetailSchema)
  @ApiProblems(401, 403, 404)
  cancelDeletion(
    @CurrentAdmin() auth: PlatformAuth,
    @Param('id', ParseUUIDPipe) id: string,
    @Client() client: ClientInfo,
  ): Promise<OrganizationDetail> {
    return this.organizations.cancelDeletion(auth, id, client);
  }
}

@ApiTags('Platform: administration')
@PlatformOnly({ superOnly: true })
@Controller('api/v1/platform')
export class AdministrationController {
  constructor(
    @Inject(AdminsService) private readonly admins: AdminsService,
    @Inject(SignupService) private readonly signup: SignupService,
    @Inject(PlatformAuditService) private readonly audit: PlatformAuditService,
  ) {}

  @Get('admins')
  @ApiOperation({ summary: 'Platform administrators' })
  @ApiResult(platformAdminListSchema)
  @ApiProblems(401, 403)
  list(): Promise<PlatformAdminList> {
    return this.admins.list();
  }

  @Post('admins')
  @ApiOperation({ summary: 'Add an administrator. Returns a one-time link to hand over' })
  @ApiInput(newPlatformAdminSchema)
  @ApiResult(newPlatformAdminResultSchema, 201)
  @ApiProblems(400, 401, 403, 409)
  create(
    @CurrentAdmin() auth: PlatformAuth,
    @ValidBody(newPlatformAdminSchema) input: NewPlatformAdmin,
    @Client() client: ClientInfo,
  ): Promise<NewPlatformAdminResult> {
    return this.admins.create(auth, input, client);
  }

  @Patch('admins/:id')
  @ApiOperation({ summary: "Change another administrator's role, or turn the account off or on" })
  @ApiInput(platformAdminUpdateSchema)
  @ApiResult(platformAdminSchema)
  @ApiProblems(400, 401, 403, 404)
  update(
    @CurrentAdmin() auth: PlatformAuth,
    @Param('id', ParseUUIDPipe) id: string,
    @ValidBody(platformAdminUpdateSchema) input: PlatformAdminUpdate,
    @Client() client: ClientInfo,
  ): Promise<PlatformAdmin> {
    return this.admins.update(auth, id, input, client);
  }

  @Post('admins/:id/access-link')
  @ApiOperation({ summary: 'Create a one-time link for choosing a password' })
  @ApiResult(accessLinkSchema, 201)
  @ApiProblems(401, 403, 404, 409)
  accessLink(
    @CurrentAdmin() auth: PlatformAuth,
    @Param('id', ParseUUIDPipe) id: string,
    @Client() client: ClientInfo,
  ): Promise<AccessLink> {
    return this.admins.createAccessLink(auth, id, client);
  }

  @Delete('admins/:id/two-factor')
  @HttpCode(204)
  @ApiOperation({
    summary: 'Let an administrator who lost their phone set up two-factor login again',
  })
  @ApiProblems(401, 403, 404)
  async resetTwoFactor(
    @CurrentAdmin() auth: PlatformAuth,
    @Param('id', ParseUUIDPipe) id: string,
    @Client() client: ClientInfo,
  ): Promise<void> {
    await this.admins.resetTwoFactor(auth, id, client);
  }

  @Get('settings')
  @ApiOperation({ summary: 'Platform settings' })
  @ApiResult(platformSettingsViewSchema)
  @ApiProblems(401, 403)
  settings(): Promise<PlatformSettingsView> {
    return this.signup.settings();
  }

  @Put('settings')
  @ApiOperation({ summary: 'Change platform settings' })
  @ApiInput(platformSettingsSchema)
  @ApiResult(platformSettingsViewSchema)
  @ApiProblems(400, 401, 403)
  updateSettings(
    @CurrentAdmin() auth: PlatformAuth,
    @ValidBody(platformSettingsSchema) input: PlatformSettings,
    @Client() client: ClientInfo,
  ): Promise<PlatformSettingsView> {
    return this.signup.updateSettings(auth, input, client);
  }

  @Get('audit-logs')
  @ApiOperation({ summary: 'What administrators did, newest first' })
  @ApiInput(auditListQuerySchema, 'query')
  @ApiResult(platformAuditListSchema)
  @ApiProblems(401, 403)
  log(@ValidQuery(auditListQuerySchema) query: AuditListQuery): Promise<PlatformAuditList> {
    return this.audit.list(query);
  }
}
