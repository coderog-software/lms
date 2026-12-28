import { Global, Module } from '@nestjs/common';
import { PublicAddress } from './public-address.js';
import { TenantDb } from './tenant-db.js';
import { TenantResolver } from './tenant-resolver.js';
import { TlsCheckController } from './tls-check.controller.js';

@Global()
@Module({
  controllers: [TlsCheckController],
  providers: [PublicAddress, TenantDb, TenantResolver],
  exports: [PublicAddress, TenantDb, TenantResolver],
})
export class TenancyModule {}
