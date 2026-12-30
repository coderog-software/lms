import {
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  Param,
  ParseUUIDPipe,
  Post,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  cardPageSchema,
  cardQuerySchema,
  cardStateSchema,
  checkoutInputSchema,
  checkoutSchema,
  couponCodeSchema,
  courseFeeListSchema,
  fileUploadSchema,
  invoiceDetailSchema,
  invoiceListQuerySchema,
  invoiceListSchema,
  newCardSchema,
  newFileSchema,
  newSlipSchema,
  paymentDetailSchema,
  paymentOptionsSchema,
  type CardPage,
  type CardQuery,
  type CardState,
  type Checkout,
  type CheckoutInput,
  type CouponCode,
  type CourseFeeList,
  type FileUpload,
  type InvoiceDetail,
  type InvoiceList,
  type InvoiceListQuery,
  type NewCard,
  type NewFile,
  type PaymentDetail,
  type PaymentOptions,
} from '@coderog/contracts';
import type { z } from 'zod';
import { Client, type ClientInfo } from '../../http/client-info.js';
import { ApiInput, ApiProblems, ApiResult } from '../../http/openapi.js';
import { ValidBody, ValidQuery } from '../../http/validation.js';
import { type Auth, CurrentAuth, SignedIn } from '../access/index.js';
import { FileService } from '../files/index.js';
import { Cards } from './cards.service.js';
import { FeesService } from './fees.service.js';
import { InvoicesService } from './invoices.service.js';
import { OnlinePayments } from './online.service.js';
import { PaymentsService } from './payments.service.js';

/** For students and guardians. FinanceAccess finds only what is theirs. */
@ApiTags('Learning')
@SignedIn()
@Controller('api/v1/learning')
export class LearningFinanceController {
  constructor(
    @Inject(InvoicesService) private readonly invoices: InvoicesService,
    @Inject(PaymentsService) private readonly payments: PaymentsService,
    @Inject(Cards) private readonly cards: Cards,
    @Inject(OnlinePayments) private readonly online: OnlinePayments,
    @Inject(FeesService) private readonly fees: FeesService,
    @Inject(FileService) private readonly files: FileService,
  ) {}

  @Get('course-fees')
  @ApiOperation({ summary: 'What it costs to join the open courses' })
  @ApiResult(courseFeeListSchema)
  @ApiProblems(401)
  courseFees(): Promise<CourseFeeList> {
    return this.fees.ofOpenCourses();
  }

  @Get('invoices')
  @ApiOperation({ summary: 'My invoices, or those of a student whose guardian I am' })
  @ApiInput(invoiceListQuerySchema, 'query')
  @ApiResult(invoiceListSchema)
  @ApiProblems(400, 401, 404)
  list(
    @CurrentAuth() auth: Auth,
    @ValidQuery(invoiceListQuerySchema) query: InvoiceListQuery,
  ): Promise<InvoiceList> {
    return this.invoices.mine(auth, query);
  }

  @Get('invoices/:id')
  @ApiOperation({ summary: 'One of these invoices' })
  @ApiResult(invoiceDetailSchema)
  @ApiProblems(401, 404)
  get(@CurrentAuth() auth: Auth, @Param('id', ParseUUIDPipe) id: string): Promise<InvoiceDetail> {
    return this.invoices.getMine(auth, id);
  }

  @Post('invoices/:id/coupon')
  @HttpCode(200)
  @ApiOperation({ summary: 'Use a coupon' })
  @ApiInput(couponCodeSchema)
  @ApiResult(invoiceDetailSchema)
  @ApiProblems(400, 401, 404, 409, 422, 429)
  applyCoupon(
    @CurrentAuth() auth: Auth,
    @Param('id', ParseUUIDPipe) id: string,
    @ValidBody(couponCodeSchema) input: CouponCode,
  ): Promise<InvoiceDetail> {
    return this.invoices.applyMyCoupon(auth, id, input.code);
  }

  @Get('payment-options')
  @ApiOperation({ summary: 'How I can pay' })
  @ApiResult(paymentOptionsSchema)
  @ApiProblems(401)
  options(): Promise<PaymentOptions> {
    return this.online.options();
  }

  @Post('payments/checkout')
  @ApiOperation({
    summary: 'Begin an online payment. Send the returned form to the payment service',
  })
  @ApiInput(checkoutInputSchema)
  @ApiResult(checkoutSchema, 201)
  @ApiProblems(400, 401, 404, 409, 422, 429)
  checkout(
    @CurrentAuth() auth: Auth,
    @ValidBody(checkoutInputSchema) input: CheckoutInput,
    @Client() client: ClientInfo,
  ): Promise<Checkout> {
    return this.online.checkout(auth, input, client);
  }

  @Get('cards')
  @ApiOperation({ summary: 'The card that pays my monthly fees, or those of my child' })
  @ApiInput(cardQuerySchema, 'query')
  @ApiResult(cardStateSchema)
  @ApiProblems(400, 401, 404)
  card(
    @CurrentAuth() auth: Auth,
    @ValidQuery(cardQuerySchema) { studentId }: CardQuery,
  ): Promise<CardState> {
    return this.cards.mine(auth, studentId);
  }

  @Post('cards')
  @ApiOperation({ summary: 'Begin to save a card. Send the returned form to the payment service' })
  @ApiInput(newCardSchema)
  @ApiResult(cardPageSchema, 201)
  @ApiProblems(400, 401, 404, 409, 429)
  addCard(
    @CurrentAuth() auth: Auth,
    @ValidBody(newCardSchema) input: NewCard,
    @Client() client: ClientInfo,
  ): Promise<CardPage> {
    return this.cards.start(auth, input, client);
  }

  @Delete('cards/:id')
  @HttpCode(204)
  @ApiOperation({ summary: 'Stop charging this card' })
  @ApiProblems(401, 404)
  async removeCard(
    @CurrentAuth() auth: Auth,
    @Param('id', ParseUUIDPipe) id: string,
    @Client() client: ClientInfo,
  ): Promise<void> {
    await this.cards.removeMine(auth, id, client);
  }

  @Post('payments/slips')
  @ApiOperation({ summary: 'Report a bank transfer. The slip follows as a file' })
  @ApiInput(newSlipSchema)
  @ApiResult(paymentDetailSchema, 201)
  @ApiProblems(400, 401, 404, 409, 422)
  sendSlip(
    @CurrentAuth() auth: Auth,
    @ValidBody(newSlipSchema) input: z.output<typeof newSlipSchema>,
  ): Promise<PaymentDetail> {
    return this.payments.sendSlip(auth, input);
  }

  @Get('payments/:id')
  @ApiOperation({ summary: 'A payment of mine, or of a student whose guardian I am' })
  @ApiResult(paymentDetailSchema)
  @ApiProblems(401, 404)
  payment(
    @CurrentAuth() auth: Auth,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<PaymentDetail> {
    return this.payments.getMine(auth, id);
  }

  @Post('payments/:id/files')
  @ApiOperation({ summary: 'Start an upload of a bank slip' })
  @ApiInput(newFileSchema)
  @ApiResult(fileUploadSchema, 201)
  @ApiProblems(400, 401, 404, 409, 413)
  addFile(
    @CurrentAuth() auth: Auth,
    @Param('id', ParseUUIDPipe) id: string,
    @ValidBody(newFileSchema) input: NewFile,
  ): Promise<FileUpload> {
    return this.files.start(auth, 'payment', id, input);
  }
}
