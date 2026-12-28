import { Global, Module } from '@nestjs/common';
import { TenantDb } from './tenant-db.js';
import { TenantResolver } from './tenant-resolver.js';
import { TlsCheckController } from './tls-check.controller.js';

@Global()
@Module({
  controllers: [TlsCheckController],
  providers: [TenantDb, TenantResolver],
  exports: [TenantDb, TenantResolver],
})
export class TenancyModule {}
