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
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  type CreatedWebhook,
  createdWebhookSchema,
  type DeliveryList,
  type DeliveryListQuery,
  deliveryListQuerySchema,
  deliveryListSchema,
  type NewWebhook,
  newWebhookSchema,
  type Webhook,
  type WebhookList,
  webhookListSchema,
  webhookSchema,
  type WebhookUpdate,
  webhookUpdateSchema,
} from '@coderog/contracts';
import { Client, type ClientInfo } from '../../http/client-info.js';
import { ApiInput, ApiProblems, ApiResult } from '../../http/openapi.js';
import { ValidBody, ValidQuery } from '../../http/validation.js';
import { type Auth, CurrentAuth, RequirePermission } from '../access/index.js';
import { WebhooksService } from './webhooks.service.js';

/** Only for people, because a webhook hears about the whole organization. */
@ApiTags('Webhooks')
@RequirePermission('integrations.manage', { apiKeys: false })
@Controller('api/v1/webhooks')
export class WebhooksController {
  constructor(@Inject(WebhooksService) private readonly webhooks: WebhooksService) {}

  @Get()
  @ApiOperation({ summary: 'Addresses that hear what happens here' })
  @ApiResult(webhookListSchema)
  @ApiProblems(401, 403)
  list(): Promise<WebhookList> {
    return this.webhooks.list();
  }

  @Post()
  @ApiOperation({ summary: 'Add an address. Only this answer contains its secret' })
  @ApiInput(newWebhookSchema)
  @ApiResult(createdWebhookSchema, 201)
  @ApiProblems(400, 401, 403, 409, 422)
  create(
    @CurrentAuth() auth: Auth,
    @ValidBody(newWebhookSchema) input: NewWebhook,
    @Client() client: ClientInfo,
  ): Promise<CreatedWebhook> {
    return this.webhooks.create(auth, input, client);
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Change the address or its events, or turn it off or on' })
  @ApiInput(webhookUpdateSchema)
  @ApiResult(webhookSchema)
  @ApiProblems(400, 401, 403, 404, 422)
  update(
    @CurrentAuth() auth: Auth,
    @Param('id', ParseUUIDPipe) id: string,
    @ValidBody(webhookUpdateSchema) input: WebhookUpdate,
    @Client() client: ClientInfo,
  ): Promise<Webhook> {
    return this.webhooks.update(auth, id, input, client);
  }

  @Delete(':id')
  @HttpCode(204)
  @ApiOperation({ summary: 'Delete it with the list of what went out' })
  @ApiProblems(401, 403, 404)
  async remove(
    @CurrentAuth() auth: Auth,
    @Param('id', ParseUUIDPipe) id: string,
    @Client() client: ClientInfo,
  ): Promise<void> {
    await this.webhooks.delete(auth, id, client);
  }

  @Post(':id/secret')
  @ApiOperation({ summary: 'Replace the secret. The old one stops at once' })
  @ApiResult(createdWebhookSchema, 201)
  @ApiProblems(401, 403, 404)
  newSecret(
    @CurrentAuth() auth: Auth,
    @Param('id', ParseUUIDPipe) id: string,
    @Client() client: ClientInfo,
  ): Promise<CreatedWebhook> {
    return this.webhooks.newSecret(auth, id, client);
  }

  @Post(':id/test')
  @HttpCode(204)
  @ApiOperation({ summary: 'Send an event of the type `test`' })
  @ApiProblems(401, 403, 404, 409)
  async test(@Param('id', ParseUUIDPipe) id: string): Promise<void> {
    await this.webhooks.test(id);
  }

  @Get(':id/deliveries')
  @ApiOperation({ summary: 'What went out in the last 30 days, newest first' })
  @ApiInput(deliveryListQuerySchema, 'query')
  @ApiResult(deliveryListSchema)
  @ApiProblems(401, 403, 404)
  deliveries(
    @Param('id', ParseUUIDPipe) id: string,
    @ValidQuery(deliveryListQuerySchema) query: DeliveryListQuery,
  ): Promise<DeliveryList> {
    return this.webhooks.deliveries(id, query);
  }

  @Post(':id/deliveries/:deliveryId/retry')
  @HttpCode(204)
  @ApiOperation({ summary: 'Send one again' })
  @ApiProblems(401, 403, 404, 409)
  async retry(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('deliveryId', ParseUUIDPipe) deliveryId: string,
  ): Promise<void> {
    await this.webhooks.sendAgain(id, deliveryId);
  }
}
