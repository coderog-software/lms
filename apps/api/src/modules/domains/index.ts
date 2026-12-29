import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/index.js';
import { Dns } from './dns.js';
import { DomainsController } from './domains.controller.js';
import { DomainsService } from './domains.service.js';

/** Only where many organizations share a server. A single one simply sets PUBLIC_URL. */
@Module({
  imports: [AuditModule],
  controllers: [DomainsController],
  providers: [Dns, DomainsService],
})
export class DomainsModule {}
