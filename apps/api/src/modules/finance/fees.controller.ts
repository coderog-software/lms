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
  Put,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  billableListSchema,
  billableQuerySchema,
  couponListQuerySchema,
  couponListSchema,
  couponSchema,
  couponUpdateSchema,
  feeListQuerySchema,
  feeListSchema,
  feeSchema,
  feeUpdateSchema,
  newCouponSchema,
  newFeeSchema,
  paymentExtensionSchema,
  scholarshipInputSchema,
  type BillableList,
  type BillableQuery,
  type Coupon,
  type CouponList,
  type CouponListQuery,
  type CouponUpdate,
  type Fee,
  type FeeList,
  type FeeListQuery,
  type FeeUpdate,
  type NewCoupon,
  type PaymentExtension,
  type ScholarshipInput,
} from '@coderog/contracts';
import type { z } from 'zod';
import { Client, type ClientInfo } from '../../http/client-info.js';
import { ApiInput, ApiProblems, ApiResult } from '../../http/openapi.js';
import { ValidBody, ValidQuery } from '../../http/validation.js';
import { type Auth, CurrentAuth, RequirePermission } from '../access/index.js';
import { DiscountsService } from './discounts.service.js';
import { ExtensionsService } from './extensions.service.js';
import { FeesService } from './fees.service.js';

/** FinanceAccess decides for which places. finance.test.ts lists who may do what. */
@ApiTags('Finance: fees and discounts')
@Controller('api/v1')
export class FeesController {
  constructor(
    @Inject(FeesService) private readonly fees: FeesService,
    @Inject(DiscountsService) private readonly discounts: DiscountsService,
    @Inject(ExtensionsService) private readonly extensions: ExtensionsService,
  ) {}

  @Get('finance/billable')
  @RequirePermission('finance.manage')
  @ApiOperation({ summary: 'Courses and classes for which I may set a fee, at most 20' })
  @ApiInput(billableQuerySchema, 'query')
  @ApiResult(billableListSchema)
  @ApiProblems(400, 401, 403)
  billable(
    @CurrentAuth() auth: Auth,
    @ValidQuery(billableQuerySchema) query: BillableQuery,
  ): Promise<BillableList> {
    return this.fees.billable(auth, query);
  }

  @Get('fees')
  @RequirePermission('finance.read')
  @ApiOperation({ summary: 'Fees of my places, newest first' })
  @ApiInput(feeListQuerySchema, 'query')
  @ApiResult(feeListSchema)
  @ApiProblems(400, 401, 403)
  list(
    @CurrentAuth() auth: Auth,
    @ValidQuery(feeListQuerySchema) query: FeeListQuery,
  ): Promise<FeeList> {
    return this.fees.list(auth, query);
  }

  @Post('fees')
  @RequirePermission('finance.manage')
  @ApiOperation({ summary: 'Set a fee. Everyone it is for gets an invoice in the next moments' })
  @ApiInput(newFeeSchema)
  @ApiResult(feeSchema, 201)
  @ApiProblems(400, 401, 403, 404, 422)
  create(
    @CurrentAuth() auth: Auth,
    @ValidBody(newFeeSchema) input: z.output<typeof newFeeSchema>,
    @Client() client: ClientInfo,
  ): Promise<Fee> {
    return this.fees.create(auth, input, client);
  }

  @Patch('fees/:id')
  @RequirePermission('finance.manage')
  @ApiOperation({ summary: 'Change or stop a fee. Invoices that were sent stay as they are' })
  @ApiInput(feeUpdateSchema)
  @ApiResult(feeSchema)
  @ApiProblems(400, 401, 403, 404, 422)
  update(
    @CurrentAuth() auth: Auth,
    @Param('id', ParseUUIDPipe) id: string,
    @ValidBody(feeUpdateSchema) input: FeeUpdate,
    @Client() client: ClientInfo,
  ): Promise<Fee> {
    return this.fees.update(auth, id, input, client);
  }

  @Get('coupons')
  @RequirePermission('finance.read')
  @ApiOperation({ summary: 'Coupons, newest first' })
  @ApiInput(couponListQuerySchema, 'query')
  @ApiResult(couponListSchema)
  @ApiProblems(400, 401, 403)
  coupons(
    @CurrentAuth() auth: Auth,
    @ValidQuery(couponListQuerySchema) query: CouponListQuery,
  ): Promise<CouponList> {
    return this.discounts.list(auth, query);
  }

  @Post('coupons')
  @RequirePermission('finance.manage')
  @ApiOperation({ summary: 'Add a coupon' })
  @ApiInput(newCouponSchema)
  @ApiResult(couponSchema, 201)
  @ApiProblems(400, 401, 403, 404, 409, 422)
  addCoupon(
    @CurrentAuth() auth: Auth,
    @ValidBody(newCouponSchema) input: NewCoupon,
    @Client() client: ClientInfo,
  ): Promise<Coupon> {
    return this.discounts.create(auth, input, client);
  }

  @Patch('coupons/:id')
  @RequirePermission('finance.manage')
  @ApiOperation({ summary: 'Turn a coupon off or on' })
  @ApiInput(couponUpdateSchema)
  @ApiResult(couponSchema)
  @ApiProblems(400, 401, 403, 404)
  updateCoupon(
    @CurrentAuth() auth: Auth,
    @Param('id', ParseUUIDPipe) id: string,
    @ValidBody(couponUpdateSchema) input: CouponUpdate,
    @Client() client: ClientInfo,
  ): Promise<Coupon> {
    return this.discounts.update(auth, id, input, client);
  }

  @Put('finance/students/:id/scholarship')
  @RequirePermission('finance.manage')
  @HttpCode(204)
  @ApiOperation({ summary: 'Give a student a part of every new fee' })
  @ApiInput(scholarshipInputSchema)
  @ApiProblems(400, 401, 403, 404)
  async setScholarship(
    @CurrentAuth() auth: Auth,
    @Param('id', ParseUUIDPipe) id: string,
    @ValidBody(scholarshipInputSchema) input: ScholarshipInput,
    @Client() client: ClientInfo,
  ): Promise<void> {
    await this.discounts.setScholarship(auth, id, input, client);
  }

  @Delete('finance/students/:id/scholarship')
  @RequirePermission('finance.manage')
  @HttpCode(204)
  @ApiOperation({ summary: 'End a scholarship. New invoices are full again' })
  @ApiProblems(401, 403, 404)
  async endScholarship(
    @CurrentAuth() auth: Auth,
    @Param('id', ParseUUIDPipe) id: string,
    @Client() client: ClientInfo,
  ): Promise<void> {
    await this.discounts.endScholarship(auth, id, client);
  }

  @Put('finance/students/:id/extension')
  @RequirePermission('finance.manage')
  @HttpCode(204)
  @ApiOperation({ summary: 'Keep the lessons of a student open until a day, whatever is unpaid' })
  @ApiInput(paymentExtensionSchema)
  @ApiProblems(400, 401, 403, 404, 422)
  async giveExtension(
    @CurrentAuth() auth: Auth,
    @Param('id', ParseUUIDPipe) id: string,
    @ValidBody(paymentExtensionSchema) input: PaymentExtension,
    @Client() client: ClientInfo,
  ): Promise<void> {
    await this.extensions.give(auth, id, input, client);
  }

  @Delete('finance/students/:id/extension')
  @RequirePermission('finance.manage')
  @HttpCode(204)
  @ApiOperation({ summary: 'End the extra time. Unpaid fees can close the lessons again' })
  @ApiProblems(401, 403, 404)
  async endExtension(
    @CurrentAuth() auth: Auth,
    @Param('id', ParseUUIDPipe) id: string,
    @Client() client: ClientInfo,
  ): Promise<void> {
    await this.extensions.end(auth, id, client);
  }
}
