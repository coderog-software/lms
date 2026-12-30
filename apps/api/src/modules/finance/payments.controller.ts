import {
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  allocationSchema,
  financeSettingsSchema,
  gatewayCheckSchema,
  newPaymentSchema,
  newRefundSchema,
  payhereInputSchema,
  payhereSettingsSchema,
  paymentDetailSchema,
  paymentListQuerySchema,
  paymentListSchema,
  reasonSchema,
  refundDecisionSchema,
  slipApprovalSchema,
  type Allocation,
  type FinanceSettings,
  type GatewayCheck,
  type NewRefund,
  type PayhereInput,
  type PayhereSettings,
  type PaymentDetail,
  type PaymentList,
  type PaymentListQuery,
  type Reason,
  type RefundDecision,
  type SlipApproval,
} from '@coderog/contracts';
import type { z } from 'zod';
import { Client, type ClientInfo } from '../../http/client-info.js';
import { ApiInput, ApiProblems, ApiResult } from '../../http/openapi.js';
import { ValidBody, ValidQuery } from '../../http/validation.js';
import { type Auth, CurrentAuth, RequirePermission } from '../access/index.js';
import { Cards } from './cards.service.js';
import { PaymentsService } from './payments.service.js';
import { FinanceSettingsService } from './settings.service.js';

@ApiTags('Finance: payments')
@Controller('api/v1')
export class PaymentsController {
  constructor(
    @Inject(PaymentsService) private readonly payments: PaymentsService,
    @Inject(Cards) private readonly cards: Cards,
    @Inject(FinanceSettingsService) private readonly settings: FinanceSettingsService,
  ) {}

  @Get('payments')
  @RequirePermission('finance.read')
  @ApiOperation({ summary: 'Payments of my places, newest first' })
  @ApiInput(paymentListQuerySchema, 'query')
  @ApiResult(paymentListSchema)
  @ApiProblems(400, 401, 403)
  list(
    @CurrentAuth() auth: Auth,
    @ValidQuery(paymentListQuerySchema) query: PaymentListQuery,
  ): Promise<PaymentList> {
    return this.payments.list(auth, query);
  }

  @Post('payments')
  @RequirePermission('finance.manage')
  @ApiOperation({ summary: 'Record money that the office received' })
  @ApiInput(newPaymentSchema)
  @ApiResult(paymentDetailSchema, 201)
  @ApiProblems(400, 401, 403, 404, 409, 422)
  create(
    @CurrentAuth() auth: Auth,
    @ValidBody(newPaymentSchema) input: z.output<typeof newPaymentSchema>,
    @Client() client: ClientInfo,
  ): Promise<PaymentDetail> {
    return this.payments.record(auth, input, client);
  }

  @Get('payments/:id')
  @RequirePermission('finance.read')
  @ApiOperation({ summary: 'One payment with its invoices and refunds' })
  @ApiResult(paymentDetailSchema)
  @ApiProblems(401, 403, 404)
  get(@CurrentAuth() auth: Auth, @Param('id', ParseUUIDPipe) id: string): Promise<PaymentDetail> {
    return this.payments.get(auth, id);
  }

  @Post('payments/:id/approve')
  @RequirePermission('finance.manage')
  @HttpCode(200)
  @ApiOperation({ summary: 'The money of a bank slip has arrived' })
  @ApiInput(slipApprovalSchema)
  @ApiResult(paymentDetailSchema)
  @ApiProblems(400, 401, 403, 404, 409)
  approve(
    @CurrentAuth() auth: Auth,
    @Param('id', ParseUUIDPipe) id: string,
    @ValidBody(slipApprovalSchema) input: SlipApproval,
    @Client() client: ClientInfo,
  ): Promise<PaymentDetail> {
    return this.payments.approve(auth, id, input.amount, client);
  }

  @Post('payments/:id/reject')
  @RequirePermission('finance.manage')
  @HttpCode(200)
  @ApiOperation({ summary: 'The money of a bank slip has not arrived' })
  @ApiInput(reasonSchema)
  @ApiResult(paymentDetailSchema)
  @ApiProblems(400, 401, 403, 404, 409)
  reject(
    @CurrentAuth() auth: Auth,
    @Param('id', ParseUUIDPipe) id: string,
    @ValidBody(reasonSchema) input: Reason,
    @Client() client: ClientInfo,
  ): Promise<PaymentDetail> {
    return this.payments.reject(auth, id, input, client);
  }

  @Post('payments/:id/refunds')
  @RequirePermission('finance.manage')
  @ApiOperation({
    summary: 'Pay money back through the payment service, or write down that it went back',
  })
  @ApiInput(newRefundSchema)
  @ApiResult(paymentDetailSchema, 201)
  @ApiProblems(400, 401, 403, 404, 409, 422)
  refund(
    @CurrentAuth() auth: Auth,
    @Param('id', ParseUUIDPipe) id: string,
    @ValidBody(newRefundSchema) input: NewRefund,
    @Client() client: ClientInfo,
  ): Promise<PaymentDetail> {
    return this.payments.refund(auth, id, input, client);
  }

  @Post('payments/:id/refund-decision')
  @RequirePermission('finance.manage')
  @HttpCode(200)
  @ApiOperation({ summary: 'Say whether the payment service made a refund whose answer was lost' })
  @ApiInput(refundDecisionSchema)
  @ApiResult(paymentDetailSchema)
  @ApiProblems(400, 401, 403, 404, 409)
  decideRefund(
    @CurrentAuth() auth: Auth,
    @Param('id', ParseUUIDPipe) id: string,
    @ValidBody(refundDecisionSchema) input: RefundDecision,
    @Client() client: ClientInfo,
  ): Promise<PaymentDetail> {
    return this.payments.decideRefund(auth, id, input, client);
  }

  @Delete('finance/students/:id/card')
  @RequirePermission('finance.manage')
  @HttpCode(204)
  @ApiOperation({ summary: 'Stop charging the saved card of a student' })
  @ApiProblems(401, 403, 404)
  async removeCard(
    @CurrentAuth() auth: Auth,
    @Param('id', ParseUUIDPipe) id: string,
    @Client() client: ClientInfo,
  ): Promise<void> {
    await this.cards.removeOf(auth, id, client);
  }

  @Post('payments/:id/allocations')
  @RequirePermission('finance.manage')
  @ApiOperation({ summary: 'Use what is left of a payment for another invoice of the student' })
  @ApiInput(allocationSchema)
  @ApiResult(paymentDetailSchema, 201)
  @ApiProblems(400, 401, 403, 404, 409, 422)
  allocate(
    @CurrentAuth() auth: Auth,
    @Param('id', ParseUUIDPipe) id: string,
    @ValidBody(allocationSchema) input: Allocation,
    @Client() client: ClientInfo,
  ): Promise<PaymentDetail> {
    return this.payments.allocate(auth, id, input.invoiceId, client);
  }

  @Get('finance/settings')
  @RequirePermission('finance.settings')
  @ApiOperation({ summary: 'What invoices show, and the bank account' })
  @ApiResult(financeSettingsSchema)
  @ApiProblems(401, 403)
  getSettings(): Promise<FinanceSettings> {
    return this.settings.get();
  }

  @Put('finance/settings')
  @RequirePermission('finance.settings', { apiKeys: false })
  @ApiOperation({ summary: 'Change what invoices show, and the bank account' })
  @ApiInput(financeSettingsSchema)
  @ApiResult(financeSettingsSchema)
  @ApiProblems(400, 401, 403)
  updateSettings(
    @CurrentAuth() auth: Auth,
    @ValidBody(financeSettingsSchema) input: FinanceSettings,
    @Client() client: ClientInfo,
  ): Promise<FinanceSettings> {
    return this.settings.update(auth, input, client);
  }

  @Get('finance/gateways/payhere')
  @RequirePermission('finance.settings')
  @ApiOperation({ summary: 'The PayHere account. The secret is never shown' })
  @ApiResult(payhereSettingsSchema)
  @ApiProblems(401, 403)
  payhere(@Client() client: ClientInfo): Promise<PayhereSettings> {
    return this.settings.payhere(client);
  }

  @Post('finance/gateways/payhere/check')
  @RequirePermission('finance.settings', { apiKeys: false })
  @HttpCode(200)
  @ApiOperation({ summary: 'Try the API key of the PayHere account' })
  @ApiResult(gatewayCheckSchema)
  @ApiProblems(401, 403, 422)
  checkPayhere(): Promise<GatewayCheck> {
    return this.settings.checkPayhere();
  }

  @Put('finance/gateways/payhere')
  @RequirePermission('finance.settings', { apiKeys: false })
  @ApiOperation({ summary: 'Change the PayHere account, or turn it on or off' })
  @ApiInput(payhereInputSchema)
  @ApiResult(payhereSettingsSchema)
  @ApiProblems(400, 401, 403, 422)
  updatePayhere(
    @CurrentAuth() auth: Auth,
    @ValidBody(payhereInputSchema) input: PayhereInput,
    @Client() client: ClientInfo,
  ): Promise<PayhereSettings> {
    return this.settings.updatePayhere(auth, input, client);
  }
}
