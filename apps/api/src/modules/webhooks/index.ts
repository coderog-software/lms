import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/index.js';
import { IdentityModule } from '../identity/index.js';
import { Deliverer } from './deliverer.js';
import { WebhooksController } from './webhooks.controller.js';
import { WebhooksService } from './webhooks.service.js';

@Module({
  imports: [AuditModule, IdentityModule],
  controllers: [WebhooksController],
  providers: [Deliverer, WebhooksService],
})
export class WebhooksModule {}
