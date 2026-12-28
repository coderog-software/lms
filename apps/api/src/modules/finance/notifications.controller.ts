import { Body, Controller, HttpCode, Inject, Param, Post } from '@nestjs/common';
import { ApiConsumes, ApiOperation, ApiTags } from '@nestjs/swagger';
import { ApiProblems } from '../../http/openapi.js';
import { Public } from '../access/index.js';
import { OnlinePayments } from './online.service.js';

@ApiTags('Finance: payments')
@Public()
@Controller('api/v1/payments/notify')
export class PaymentNotificationsController {
  constructor(@Inject(OnlinePayments) private readonly online: OnlinePayments) {}

  @Post(':gateway')
  @HttpCode(200)
  @ApiConsumes('application/x-www-form-urlencoded')
  @ApiOperation({ summary: 'For payment services: a signed message about a payment' })
  @ApiProblems(400, 404)
  async receive(@Param('gateway') gateway: string, @Body() body: unknown): Promise<void> {
    await this.online.receive(gateway, { ...(body as Record<string, unknown> | undefined) });
  }
}
