import {
  Controller,
  HttpCode,
  Inject,
  Param,
  Post,
  type RawBodyRequest,
  Req,
} from '@nestjs/common';
import { ApiConsumes, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { FastifyRequest } from 'fastify';
import { Client, type ClientInfo } from '../../http/client-info.js';
import { ApiProblems } from '../../http/openapi.js';
import { Public } from '../access/index.js';
import { Cards } from './cards.service.js';
import { OnlinePayments } from './online.service.js';

@ApiTags('Finance: payments')
@Public()
@Controller('api/v1/payments/notify')
export class PaymentNotificationsController {
  constructor(
    @Inject(OnlinePayments) private readonly online: OnlinePayments,
    @Inject(Cards) private readonly cards: Cards,
  ) {}

  @Post(':gateway')
  @HttpCode(200)
  @ApiConsumes('application/x-www-form-urlencoded', 'application/json')
  @ApiOperation({ summary: 'For payment services: a signed message about a payment' })
  @ApiProblems(400, 404)
  async receive(
    @Param('gateway') gateway: string,
    @Req() request: RawBodyRequest<FastifyRequest>,
  ): Promise<void> {
    await this.online.receive(gateway, noticeOf(request));
  }

  @Post(':gateway/cards')
  @HttpCode(200)
  @ApiConsumes('application/x-www-form-urlencoded', 'application/json')
  @ApiOperation({ summary: 'For payment services: a signed message about a saved card' })
  @ApiProblems(400, 404)
  async receiveCard(
    @Param('gateway') gateway: string,
    @Req() request: RawBodyRequest<FastifyRequest>,
    @Client() client: ClientInfo,
  ): Promise<void> {
    await this.cards.receive(gateway, noticeOf(request), client);
  }
}

const noticeOf = (request: RawBodyRequest<FastifyRequest>) => ({
  headers: Object.fromEntries(
    Object.entries(request.headers).map(([name, value]) => [name, String(value)]),
  ),
  rawBody: request.rawBody?.toString('utf8') ?? '',
  body: { ...(request.body as Record<string, unknown> | undefined) },
});
