import { Controller, Get, Inject, Param, ParseUUIDPipe, Res, StreamableFile } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  branchListSchema,
  branchSchema,
  siteSchema,
  type Branch,
  type BranchList,
  type Site,
} from '@coderog/contracts';
import type { FastifyReply } from 'fastify';
import { ApiProblems, ApiResult } from '../../http/openapi.js';
import { Public } from '../access/index.js';
import { SettingsService } from './settings.service.js';
import { SiteService } from './site.service.js';

@ApiTags('Site')
@Public()
@Controller('api/v1/site')
export class SiteController {
  constructor(
    @Inject(SiteService) private readonly sites: SiteService,
    @Inject(SettingsService) private readonly settings: SettingsService,
  ) {}

  @Get()
  @ApiOperation({ summary: "Public details of this address's site" })
  @ApiResult(siteSchema)
  @ApiProblems(404)
  getSite(): Promise<Site> {
    return this.sites.getSite();
  }

  @Get('logo')
  @ApiOperation({ summary: "The organization's logo" })
  @ApiProblems(404)
  async logo(@Res({ passthrough: true }) reply: FastifyReply): Promise<StreamableFile> {
    const { mimeType, content } = await this.settings.logo();
    // Its address changes with the picture. `private`: another tenant's cache must not hold it.
    void reply.header('cache-control', 'private, max-age=31536000, immutable');
    return new StreamableFile(content, { type: mimeType, disposition: 'inline' });
  }

  @Get('branches')
  @ApiOperation({ summary: 'Public list of branches' })
  @ApiResult(branchListSchema)
  async listBranches(): Promise<BranchList> {
    return { items: await this.sites.listBranches() };
  }

  @Get('branches/:id')
  @ApiOperation({ summary: 'One branch' })
  @ApiResult(branchSchema)
  @ApiProblems(400, 404)
  getBranch(@Param('id', ParseUUIDPipe) id: string): Promise<Branch> {
    return this.sites.getBranch(id);
  }
}
