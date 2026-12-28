import { Controller, Get, HttpCode, Inject, Query } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { ProblemException } from '../../http/problem.js';
import { Public } from '../access/index.js';
import { TenantResolver } from './tenant-resolver.js';

/** Caddy asks here before it requests a certificate. Caddy blocks this path from outside. */
@ApiExcludeController()
@Public()
@Controller('internal/tls-check')
export class TlsCheckController {
  constructor(@Inject(TenantResolver) private readonly resolver: TenantResolver) {}

  @Get()
  @HttpCode(204)
  async check(@Query('domain') domain: unknown): Promise<void> {
    if (typeof domain !== 'string' || !(await this.resolver.mayIssueCertificate(domain))) {
      throw new ProblemException(404, 'unknown_domain', 'No site uses this domain');
    }
  }
}
