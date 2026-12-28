import { Controller, Get, Inject, Param, ParseUUIDPipe } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  branchListSchema,
  branchSchema,
  siteSchema,
  type Branch,
  type BranchList,
  type Site,
} from '@coderog/contracts';
import { ApiProblems, ApiResult } from '../../http/openapi.js';
import { Public } from '../access/index.js';
import { SiteService } from './site.service.js';

@ApiTags('Site')
@Public()
@Controller('api/v1/site')
export class SiteController {
  constructor(@Inject(SiteService) private readonly sites: SiteService) {}

  @Get()
  @ApiOperation({ summary: "Public details of this address's site" })
  @ApiResult(siteSchema)
  @ApiProblems(404)
  getSite(): Promise<Site> {
    return this.sites.getSite();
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
