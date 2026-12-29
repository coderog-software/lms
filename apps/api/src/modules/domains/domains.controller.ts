import { Controller, Delete, Get, HttpCode, Inject, Param, Post, Put } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  type Domain,
  type DomainCheck,
  domainCheckSchema,
  type DomainList,
  domainListSchema,
  domainSchema,
  type NewDomain,
  newDomainSchema,
  type PreferredDomain,
  preferredDomainSchema,
} from '@coderog/contracts';
import { Client, type ClientInfo } from '../../http/client-info.js';
import { ApiInput, ApiProblems, ApiResult } from '../../http/openapi.js';
import { ValidBody } from '../../http/validation.js';
import { type Auth, CurrentAuth, RequirePermission } from '../access/index.js';
import { DomainsService } from './domains.service.js';

@ApiTags('Custom domains')
@RequirePermission('organization.manage', { apiKeys: false })
@Controller('api/v1/domains')
export class DomainsController {
  constructor(@Inject(DomainsService) private readonly domains: DomainsService) {}

  @Get()
  @ApiOperation({ summary: 'My own web addresses, and what to enter in the DNS' })
  @ApiResult(domainListSchema)
  @ApiProblems(401, 403)
  list(): Promise<DomainList> {
    return this.domains.list();
  }

  @Post()
  @ApiOperation({ summary: 'Add a name. It counts after a proof in the DNS' })
  @ApiInput(newDomainSchema)
  @ApiResult(domainSchema, 201)
  @ApiProblems(400, 401, 403, 409, 422)
  add(
    @CurrentAuth() auth: Auth,
    @ValidBody(newDomainSchema) { hostname }: NewDomain,
    @Client() client: ClientInfo,
  ): Promise<Domain> {
    return this.domains.add(auth, hostname, client);
  }

  @Put('preferred')
  @ApiOperation({ summary: 'Choose the address for emails and messages' })
  @ApiInput(preferredDomainSchema)
  @ApiResult(domainListSchema)
  @ApiProblems(400, 401, 403, 404)
  prefer(
    @CurrentAuth() auth: Auth,
    @ValidBody(preferredDomainSchema) { hostname }: PreferredDomain,
    @Client() client: ClientInfo,
  ): Promise<DomainList> {
    return this.domains.prefer(auth, hostname, client);
  }

  @Post(':hostname/check')
  @HttpCode(200)
  @ApiOperation({ summary: 'Look for the proof in the DNS now' })
  @ApiResult(domainCheckSchema)
  @ApiProblems(401, 403, 404)
  check(
    @CurrentAuth() auth: Auth,
    @Param('hostname') hostname: string,
    @Client() client: ClientInfo,
  ): Promise<DomainCheck> {
    return this.domains.check(auth, hostname, client);
  }

  @Delete(':hostname')
  @HttpCode(204)
  @ApiOperation({ summary: 'Remove a name. It stops working here at once' })
  @ApiProblems(401, 403, 404)
  async remove(
    @CurrentAuth() auth: Auth,
    @Param('hostname') hostname: string,
    @Client() client: ClientInfo,
  ): Promise<void> {
    await this.domains.remove(auth, hostname, client);
  }
}
