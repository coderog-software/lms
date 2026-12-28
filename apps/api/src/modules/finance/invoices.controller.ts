import { Controller, Get, HttpCode, Inject, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  billableQuerySchema,
  billedStudentListSchema,
  couponCodeSchema,
  creditSchema,
  financeOverviewSchema,
  invoiceDetailSchema,
  invoiceListQuerySchema,
  invoiceListSchema,
  newInvoiceSchema,
  reasonSchema,
  studentAccountSchema,
  type BillableQuery,
  type BilledStudentList,
  type CouponCode,
  type Credit,
  type FinanceOverview,
  type InvoiceDetail,
  type InvoiceList,
  type InvoiceListQuery,
  type Reason,
  type StudentAccount,
} from '@coderog/contracts';
import type { z } from 'zod';
import { Client, type ClientInfo } from '../../http/client-info.js';
import { ApiInput, ApiProblems, ApiResult } from '../../http/openapi.js';
import { ValidBody, ValidQuery } from '../../http/validation.js';
import { type Auth, CurrentAuth, RequirePermission } from '../access/index.js';
import { InvoicesService } from './invoices.service.js';

@ApiTags('Finance: invoices')
@Controller('api/v1')
export class InvoicesController {
  constructor(@Inject(InvoicesService) private readonly invoices: InvoicesService) {}

  @Get('finance/overview')
  @RequirePermission('finance.read')
  @ApiOperation({ summary: 'Totals of my places' })
  @ApiResult(financeOverviewSchema)
  @ApiProblems(401, 403)
  overview(@CurrentAuth() auth: Auth): Promise<FinanceOverview> {
    return this.invoices.overview(auth);
  }

  @Get('finance/students')
  @RequirePermission('finance.read')
  @ApiOperation({ summary: 'Students of my places, at most 20' })
  @ApiInput(billableQuerySchema, 'query')
  @ApiResult(billedStudentListSchema)
  @ApiProblems(400, 401, 403)
  students(
    @CurrentAuth() auth: Auth,
    @ValidQuery(billableQuerySchema) query: BillableQuery,
  ): Promise<BilledStudentList> {
    return this.invoices.students(auth, query.search);
  }

  @Get('finance/students/:id')
  @RequirePermission('finance.read')
  @ApiOperation({ summary: 'What a student owes and has left' })
  @ApiResult(studentAccountSchema)
  @ApiProblems(401, 403, 404)
  student(
    @CurrentAuth() auth: Auth,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<StudentAccount> {
    return this.invoices.student(auth, id);
  }

  @Get('invoices')
  @RequirePermission('finance.read')
  @ApiOperation({ summary: 'Invoices of my places, newest first' })
  @ApiInput(invoiceListQuerySchema, 'query')
  @ApiResult(invoiceListSchema)
  @ApiProblems(400, 401, 403)
  list(
    @CurrentAuth() auth: Auth,
    @ValidQuery(invoiceListQuerySchema) query: InvoiceListQuery,
  ): Promise<InvoiceList> {
    return this.invoices.list(auth, query);
  }

  @Post('invoices')
  @RequirePermission('finance.manage')
  @ApiOperation({ summary: 'Write an invoice for anything that no fee covers' })
  @ApiInput(newInvoiceSchema)
  @ApiResult(invoiceDetailSchema, 201)
  @ApiProblems(400, 401, 403, 404, 422)
  create(
    @CurrentAuth() auth: Auth,
    @ValidBody(newInvoiceSchema) input: z.output<typeof newInvoiceSchema>,
    @Client() client: ClientInfo,
  ): Promise<InvoiceDetail> {
    return this.invoices.create(auth, input, client);
  }

  @Get('invoices/:id')
  @RequirePermission('finance.read')
  @ApiOperation({ summary: 'One invoice with its payments' })
  @ApiResult(invoiceDetailSchema)
  @ApiProblems(401, 403, 404)
  get(@CurrentAuth() auth: Auth, @Param('id', ParseUUIDPipe) id: string): Promise<InvoiceDetail> {
    return this.invoices.get(auth, id);
  }

  @Post('invoices/:id/coupon')
  @RequirePermission('finance.manage')
  @HttpCode(200)
  @ApiOperation({ summary: 'Use a coupon for a student' })
  @ApiInput(couponCodeSchema)
  @ApiResult(invoiceDetailSchema)
  @ApiProblems(400, 401, 403, 404, 409, 422)
  applyCoupon(
    @CurrentAuth() auth: Auth,
    @Param('id', ParseUUIDPipe) id: string,
    @ValidBody(couponCodeSchema) input: CouponCode,
  ): Promise<InvoiceDetail> {
    return this.invoices.applyCoupon(auth, id, input.code);
  }

  @Post('invoices/:id/credit')
  @RequirePermission('finance.manage')
  @HttpCode(200)
  @ApiOperation({ summary: 'Take a part off that the student does not have to pay' })
  @ApiInput(creditSchema)
  @ApiResult(invoiceDetailSchema)
  @ApiProblems(400, 401, 403, 404, 409, 422)
  credit(
    @CurrentAuth() auth: Auth,
    @Param('id', ParseUUIDPipe) id: string,
    @ValidBody(creditSchema) input: Credit,
    @Client() client: ClientInfo,
  ): Promise<InvoiceDetail> {
    return this.invoices.credit(auth, id, input, client);
  }

  @Post('invoices/:id/void')
  @RequirePermission('finance.manage')
  @HttpCode(200)
  @ApiOperation({ summary: 'Cancel an invoice without payments. Its number stays used' })
  @ApiInput(reasonSchema)
  @ApiResult(invoiceDetailSchema)
  @ApiProblems(400, 401, 403, 404, 409)
  cancel(
    @CurrentAuth() auth: Auth,
    @Param('id', ParseUUIDPipe) id: string,
    @ValidBody(reasonSchema) input: Reason,
    @Client() client: ClientInfo,
  ): Promise<InvoiceDetail> {
    return this.invoices.void(auth, id, input, client);
  }
}
