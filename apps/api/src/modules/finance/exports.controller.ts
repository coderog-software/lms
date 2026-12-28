import { Controller, Get, Inject, Injectable, type StreamableFile } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  type ExportPeriod,
  exportPeriodSchema,
  MAX_EXPORT_ROWS,
  toDecimal,
} from '@coderog/contracts';
import { and, asc, between, eq, isNotNull } from 'drizzle-orm';
import { invoices, payments, users } from '../../database/schema.js';
import { Client, type ClientInfo } from '../../http/client-info.js';
import { csvFile, type CsvRow } from '../../http/csv.js';
import { ApiInput, ApiProblems } from '../../http/openapi.js';
import { ValidQuery } from '../../http/validation.js';
import { type Auth, CurrentAuth, RequirePermission } from '../access/index.js';
import { AuditService } from '../audit/index.js';
import { TenantDb } from '../tenancy/index.js';
import { FinanceAccess, invoiceNumber, receiptNumber } from './finance-access.js';
import { invoiceTitle } from './invoices.service.js';

/** Files for the bookkeeping of the organization. */
@Injectable()
export class FinanceExports {
  constructor(
    @Inject(TenantDb) private readonly db: TenantDb,
    @Inject(FinanceAccess) private readonly access: FinanceAccess,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  invoices(auth: Auth, { from, to }: ExportPeriod, client: ClientInfo): Promise<CsvRow[]> {
    return this.db.run(async (tx) => {
      const rows = await tx
        .select({ row: invoices, student: users.displayName, title: invoiceTitle })
        .from(invoices)
        .innerJoin(users, eq(users.id, invoices.studentId))
        .where(
          and(
            between(invoices.issuedOn, from, to),
            this.access.inPlaces(auth, invoices.orgUnitId, 'finance.read'),
          ),
        )
        .orderBy(asc(invoices.number))
        .limit(MAX_EXPORT_ROWS + 1);
      await this.audit.recordExport(tx, client, auth, 'invoices', null, rows.length);
      return [
        [
          'Invoice',
          'Date',
          'Last day to pay',
          'Student',
          'For',
          'Currency',
          'Before tax',
          'Discount',
          'Tax',
          'Total',
          'Credited',
          'Paid',
          'State',
        ],
        ...rows.map(({ row, student, title }) => {
          const amount = (value: number) => toDecimal(value, row.currency);
          return [
            invoiceNumber(row),
            row.issuedOn,
            row.dueOn,
            student,
            title,
            row.currency,
            amount(row.subtotal),
            amount(row.discount),
            amount(row.tax),
            amount(row.total),
            amount(row.credited),
            amount(row.paid),
            row.state,
          ];
        }),
      ];
    });
  }

  /** Money that has arrived. */
  payments(auth: Auth, { from, to }: ExportPeriod, client: ClientInfo): Promise<CsvRow[]> {
    return this.db.run(async (tx) => {
      const rows = await tx
        .select({ row: payments, student: users.displayName })
        .from(payments)
        .innerJoin(users, eq(users.id, payments.studentId))
        .where(
          and(
            isNotNull(payments.number),
            between(payments.paidOn, from, to),
            this.access.inPlaces(auth, payments.orgUnitId, 'finance.read'),
          ),
        )
        .orderBy(asc(payments.number))
        .limit(MAX_EXPORT_ROWS + 1);
      await this.audit.recordExport(tx, client, auth, 'payments', null, rows.length);
      return [
        ['Receipt', 'Date', 'Student', 'Method', 'Reference', 'Currency', 'Amount', 'Refunded'],
        ...rows.map(({ row, student }) => [
          receiptNumber(row.number!),
          row.paidOn,
          student,
          row.gateway ?? row.method,
          row.reference || row.gatewayRef,
          row.currency,
          toDecimal(row.amount, row.currency),
          toDecimal(row.refunded, row.currency),
        ]),
      ];
    });
  }
}

@ApiTags('Finance: exports')
@RequirePermission('finance.read')
@Controller('api/v1/exports')
export class FinanceExportsController {
  constructor(@Inject(FinanceExports) private readonly exports: FinanceExports) {}

  @Get('invoices')
  @ApiOperation({ summary: 'Invoices of a period as a file for spreadsheets' })
  @ApiInput(exportPeriodSchema, 'query')
  @ApiProblems(400, 401, 403, 422)
  async invoices(
    @CurrentAuth() auth: Auth,
    @ValidQuery(exportPeriodSchema) query: ExportPeriod,
    @Client() client: ClientInfo,
  ): Promise<StreamableFile> {
    return csvFile('invoices', await this.exports.invoices(auth, query, client));
  }

  @Get('payments')
  @ApiOperation({ summary: 'Payments of a period as a file for spreadsheets' })
  @ApiInput(exportPeriodSchema, 'query')
  @ApiProblems(400, 401, 403, 422)
  async payments(
    @CurrentAuth() auth: Auth,
    @ValidQuery(exportPeriodSchema) query: ExportPeriod,
    @Client() client: ClientInfo,
  ): Promise<StreamableFile> {
    return csvFile('payments', await this.exports.payments(auth, query, client));
  }
}
