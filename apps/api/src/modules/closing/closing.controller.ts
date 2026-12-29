import { Controller, Delete, Get, HttpCode, Inject, Post, StreamableFile } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  type Closing,
  closingSchema,
  type DataExportKey,
  dataExportKeySchema,
  type DataExportLink,
  dataExportLinkSchema,
  type DeletionRequest,
  deletionRequestSchema,
  type PasswordConfirmation,
  passwordConfirmationSchema,
} from '@coderog/contracts';
import { Client, type ClientInfo } from '../../http/client-info.js';
import { ApiInput, ApiProblems, ApiResult } from '../../http/openapi.js';
import { ValidBody, ValidQuery } from '../../http/validation.js';
import { type Auth, CurrentAuth, RequirePermission } from '../access/index.js';
import { DeletionService } from './deletion.service.js';
import { ExportService } from './export.service.js';

@ApiTags('Organization: export and deletion')
@RequirePermission('organization.own')
@Controller('api/v1/organization')
export class ClosingController {
  constructor(
    @Inject(ExportService) private readonly exports: ExportService,
    @Inject(DeletionService) private readonly deletion: DeletionService,
  ) {}

  @Post('export')
  @HttpCode(200)
  @ApiOperation({ summary: 'Get a link to download everything, after asking for the password' })
  @ApiInput(passwordConfirmationSchema)
  @ApiResult(dataExportLinkSchema)
  @ApiProblems(400, 401, 403, 422, 429)
  link(
    @CurrentAuth() auth: Auth,
    @ValidBody(passwordConfirmationSchema) { password }: PasswordConfirmation,
  ): Promise<DataExportLink> {
    return this.exports.link(auth, password);
  }

  @Get('export')
  @ApiOperation({ summary: 'All data and uploaded files as a ZIP file' })
  @ApiInput(dataExportKeySchema, 'query')
  @ApiProblems(400, 401, 403, 410)
  async download(
    @CurrentAuth() auth: Auth,
    @ValidQuery(dataExportKeySchema) { key }: DataExportKey,
    @Client() client: ClientInfo,
  ): Promise<StreamableFile> {
    const { name, zip } = await this.exports.start(auth, key, client);
    return new StreamableFile(zip, {
      type: 'application/zip',
      disposition: `attachment; filename="${name}"`,
    });
  }

  @Get('deletion')
  @ApiOperation({ summary: 'Whether the organization will be deleted, and when' })
  @ApiResult(closingSchema)
  @ApiProblems(401, 403)
  get(): Promise<Closing> {
    return this.deletion.get();
  }

  @Post('deletion')
  @HttpCode(200)
  @ApiOperation({ summary: 'Delete the organization with everything in it, after 30 days' })
  @ApiInput(deletionRequestSchema)
  @ApiResult(closingSchema)
  @ApiProblems(400, 401, 403, 409, 422, 429)
  plan(
    @CurrentAuth() auth: Auth,
    @ValidBody(deletionRequestSchema) input: DeletionRequest,
    @Client() client: ClientInfo,
  ): Promise<Closing> {
    return this.deletion.plan(auth, input, client);
  }

  @Delete('deletion')
  @ApiOperation({ summary: 'Keep the organization after all' })
  @ApiResult(closingSchema)
  @ApiProblems(401, 403)
  cancel(@CurrentAuth() auth: Auth, @Client() client: ClientInfo): Promise<Closing> {
    return this.deletion.cancel(auth, client);
  }
}
