import { Inject, Injectable } from '@nestjs/common';
import {
  type BilledStudentList,
  type Credit,
  type FinanceOverview,
  type Invoice,
  type InvoiceDetail,
  type InvoiceList,
  type InvoiceListQuery,
  type newInvoiceSchema,
  type Reason,
  share,
  type StudentAccount,
  type Sums,
} from '@coderog/contracts';
import { and, asc, desc, eq, gt, gte, ilike, lt, or, type SQL, sql } from 'drizzle-orm';
import type { z } from 'zod';
import {
  coupons,
  invoiceLines,
  invoices,
  paymentAllocations,
  paymentExtensions,
  payments,
  scholarships,
  users,
} from '../../database/schema.js';
import type { ClientInfo } from '../../http/client-info.js';
import { ProblemException } from '../../http/problem.js';
import type { Auth } from '../access/index.js';
import { AuditService } from '../audit/index.js';
import { ClassAccess } from '../classes/index.js';
import { matchesPerson, reaches } from '../courses/index.js';
import { Events } from '../events/index.js';
import { countAttempts } from '../identity/index.js';
import { Messages } from '../messages/index.js';
import { PlanReader } from '../plans/index.js';
import { currentTenant, TenantDb, type TenantTransaction } from '../tenancy/index.js';
import { Cards } from './cards.service.js';
import { canUseCoupon, DiscountsService } from './discounts.service.js';
import { FeesService } from './fees.service.js';
import {
  actor,
  FinanceAccess,
  invoiceNumber,
  type InvoiceRow,
  receiptNumber,
} from './finance-access.js';
import { amountTooHigh, dueOf, invoiceNotOpen, Ledger } from './ledger.js';
import { FinanceSettingsService } from './settings.service.js';

/** What an invoice is for. */
export const invoiceTitle = sql<string>`(SELECT ${invoiceLines.text} FROM ${invoiceLines}
  WHERE ${invoiceLines.invoiceId} = ${invoices}.id ORDER BY ${invoiceLines.position} LIMIT 1)`;

@Injectable()
export class InvoicesService {
  constructor(
    @Inject(TenantDb) private readonly db: TenantDb,
    @Inject(FinanceAccess) private readonly access: FinanceAccess,
    @Inject(ClassAccess) private readonly classAccess: ClassAccess,
    @Inject(Ledger) private readonly ledger: Ledger,
    @Inject(DiscountsService) private readonly discounts: DiscountsService,
    @Inject(FeesService) private readonly fees: FeesService,
    @Inject(FinanceSettingsService) private readonly settings: FinanceSettingsService,
    @Inject(Cards) private readonly cards: Cards,
    @Inject(Messages) private readonly messages: Messages,
    @Inject(PlanReader) private readonly plans: PlanReader,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(Events) private readonly events: Events,
  ) {}

  async overview(auth: Auth): Promise<FinanceOverview> {
    return this.db.run(async (tx) => {
      const today = await this.access.today(tx);
      const mine = this.access.inPlaces(auth, invoices.orgUnitId, 'finance.read');
      const myPayments = this.access.inPlaces(auth, payments.orgUnitId, 'finance.read');
      const open = await tx
        .select({
          currency: invoices.currency,
          amount: dueSum,
          overdue: sql<string>`coalesce(sum(${due}) FILTER (WHERE ${invoices.dueOn} < ${today}), 0)`,
          count: sql<number>`(count(*) FILTER (WHERE ${invoices.dueOn} < ${today}))::int`,
        })
        .from(invoices)
        .where(and(eq(invoices.state, 'open'), mine))
        .groupBy(invoices.currency)
        .orderBy(invoices.currency);
      const received = await tx
        .select({
          currency: payments.currency,
          amount: sql<string>`sum(${payments.amount} - ${payments.refunded})`,
        })
        .from(payments)
        .where(
          and(
            eq(payments.status, 'succeeded'),
            gte(payments.paidOn, `${today.slice(0, 7)}-01`),
            myPayments,
          ),
        )
        .groupBy(payments.currency)
        .orderBy(payments.currency);
      const [slips] = await tx
        .select({ total: sql<number>`count(*)::int` })
        .from(payments)
        .where(and(eq(payments.status, 'review'), myPayments));
      const [credit] = await tx
        .select({ total: sql<number>`count(*)::int` })
        .from(payments)
        .where(and(hasCredit, myPayments));
      return {
        receivedThisMonth: toSums(received),
        due: toSums(open),
        overdue: toSums(
          open.map(({ currency, overdue }) => ({ currency, amount: overdue })),
        ).filter(({ amount }) => amount > 0),
        overdueInvoices: open.reduce((sum, { count }) => sum + count, 0),
        slipsToCheck: slips!.total,
        creditPayments: credit!.total,
        gatewayProblem: await this.settings.hasProblem(tx),
      };
    });
  }

  async students(auth: Auth, search: string): Promise<BilledStudentList> {
    const items = await this.db.run((tx) =>
      tx
        .select({
          id: users.id,
          displayName: users.displayName,
          contact: sql<string>`coalesce(${users.email}, ${users.username}, '')`,
        })
        .from(users)
        .where(and(this.access.students(auth, 'finance.read'), matchesPerson(search)))
        .orderBy(asc(users.displayName), asc(users.id))
        .limit(20),
    );
    return { items };
  }

  async student(auth: Auth, id: string): Promise<StudentAccount> {
    return this.db.run(async (tx) => {
      const student = await this.access.student(tx, auth, id, 'finance.read');
      const [scholarship] = await tx
        .select()
        .from(scholarships)
        .where(eq(scholarships.studentId, id));
      const [extension] = await tx
        .select({ endsOn: paymentExtensions.endsOn, reason: paymentExtensions.reason })
        .from(paymentExtensions)
        .where(
          and(
            eq(paymentExtensions.studentId, id),
            gte(paymentExtensions.endsOn, await this.access.today(tx)),
          ),
        );
      const open = await tx
        .select({ currency: invoices.currency, amount: dueSum })
        .from(invoices)
        .where(
          and(
            eq(invoices.studentId, id),
            eq(invoices.state, 'open'),
            this.access.inPlaces(auth, invoices.orgUnitId, 'finance.read'),
          ),
        )
        .groupBy(invoices.currency)
        .orderBy(invoices.currency);
      const credit = await tx
        .select({ currency: payments.currency, amount: sql<string>`sum(${left})` })
        .from(payments)
        .where(
          and(
            eq(payments.studentId, id),
            hasCredit,
            this.access.inPlaces(auth, payments.orgUnitId, 'finance.read'),
          ),
        )
        .groupBy(payments.currency)
        .orderBy(payments.currency);
      return {
        id,
        displayName: student.displayName,
        currency: (await this.fees.currencies(tx))(student.orgUnitId),
        scholarship: scholarship
          ? {
              percent: scholarship.percent,
              reason: scholarship.reason,
              endsOn: scholarship.endsOn,
            }
          : null,
        extension: extension ?? null,
        due: toSums(open),
        credit: toSums(credit),
        card: await this.cards.of(tx, id),
      };
    });
  }

  list(auth: Auth, query: InvoiceListQuery): Promise<InvoiceList> {
    return this.page(query, [
      this.access.inPlaces(auth, invoices.orgUnitId, 'finance.read'),
      query.studentId ? eq(invoices.studentId, query.studentId) : undefined,
    ]);
  }

  /** My own, or those of a child of mine. */
  async mine(auth: Auth, query: InvoiceListQuery): Promise<InvoiceList> {
    return this.db.run(async (tx) => {
      const studentId = await this.classAccess.student(tx, auth, query.studentId);
      return this.page(query, [eq(invoices.studentId, studentId)]);
    });
  }

  private async page(
    { show, search, cursor, limit }: InvoiceListQuery,
    conditions: (SQL | undefined)[],
  ): Promise<InvoiceList> {
    return this.db.run(async (tx) => {
      const today = await this.access.today(tx);
      const digits = /^\d{1,9}$/.test(search);
      const rows = await this.query(tx)
        .where(
          and(
            ...conditions,
            show === 'all' ? undefined : eq(invoices.state, show === 'overdue' ? 'open' : show),
            show === 'overdue' ? lt(invoices.dueOn, today) : undefined,
            search
              ? or(
                  ilike(users.displayName, `%${search.replace(/[\\%_]/g, '\\$&')}%`),
                  digits
                    ? eq(invoices.number, Number(search))
                    : sql`lower(${invoices.prefix} || lpad(${invoices.number}::text,
                        greatest(5, length(${invoices.number}::text)), '0')) = lower(${search})`,
                )
              : undefined,
            cursor ? lt(invoices.id, cursor) : undefined,
          ),
        )
        .orderBy(desc(invoices.id))
        .limit(limit + 1);
      const page = rows.slice(0, limit);
      return {
        items: page.map((found) => toInvoice(found, today)),
        nextCursor: rows.length > limit ? (page.at(-1)?.row.id ?? null) : null,
      };
    });
  }

  async get(auth: Auth, id: string): Promise<InvoiceDetail> {
    return this.db.run(async (tx) => {
      const row = await this.access.invoice(tx, auth, id, 'finance.read');
      return this.read(tx, id, reaches(auth, 'finance.manage', row.orgUnitId));
    });
  }

  async getMine(auth: Auth, id: string): Promise<InvoiceDetail> {
    return this.db.run(async (tx) => {
      await this.access.myInvoice(tx, auth, id);
      return this.read(tx, id, false);
    });
  }

  /** For anything that no fee covers, such as books or a registration. */
  async create(
    auth: Auth,
    input: z.output<typeof newInvoiceSchema>,
    client: ClientInfo,
  ): Promise<InvoiceDetail> {
    return this.db.run(async (tx) => {
      const student = await this.access.student(tx, auth, input.studentId, 'finance.manage');
      await this.plans.requireFeature(tx, 'finance');
      const subtotal = input.lines.reduce((sum, line) => sum + line.quantity * line.unitAmount, 0);
      if (subtotal > MAX_TOTAL) throw amountTooHigh();
      if (subtotal === 0) {
        throw new ProblemException(422, 'amount_required', 'The invoice needs an amount');
      }
      const today = await this.access.today(tx);
      if (input.dueOn < today) {
        throw new ProblemException(422, 'date_in_past', 'The last day to pay is in the past');
      }
      const { first, settings } = await this.ledger.nextNumber(tx, 'lastInvoice');
      const tenantId = currentTenant().id;
      const [row] = await tx
        .insert(invoices)
        .values({
          tenantId,
          prefix: settings.invoicePrefix,
          number: first,
          studentId: student.id,
          orgUnitId: student.orgUnitId,
          currency: input.currency,
          subtotal,
          taxName: input.taxRate > 0 ? settings.taxName : '',
          taxRate: input.taxRate,
          tax: share(subtotal, input.taxRate),
          issuedOn: today,
          dueOn: input.dueOn,
          note: input.note,
        })
        .returning();
      await tx.insert(invoiceLines).values(
        input.lines.map((line, position) => ({
          tenantId,
          invoiceId: row!.id,
          position,
          ...line,
        })),
      );
      await this.record(tx, auth, client, 'invoice.created', row!, {
        student: student.displayName,
        amount: row!.total,
        currency: row!.currency,
      });
      await this.messages.notify(tx, 'invoice', [row!.id]);
      await this.events.emit(tx, 'invoice.created', [
        { invoiceId: row!.id, studentId: row!.studentId },
      ]);
      return this.read(tx, row!.id, true);
    });
  }

  async applyCoupon(auth: Auth, id: string, code: string): Promise<InvoiceDetail> {
    return this.db.run(async (tx) => {
      const row = await this.access.invoice(tx, auth, id, 'finance.manage', true);
      await this.discounts.apply(tx, row, code);
      return this.read(tx, id, true);
    });
  }

  async applyMyCoupon(auth: Auth, id: string, code: string): Promise<InvoiceDetail> {
    // Codes are short, so nobody may try many of them.
    const limit = { key: `coupon:${auth.userId}`, max: 20, minutes: 60 };
    const check = await this.db.run((tx) => countAttempts(tx, [limit], currentTenant().id));
    check();
    return this.db.run(async (tx) => {
      const row = await this.access.myInvoice(tx, auth, id, true);
      await this.discounts.apply(tx, row, code);
      return this.read(tx, id, false);
    });
  }

  /** The student does not have to pay this part. */
  async credit(
    auth: Auth,
    id: string,
    { amount, reason }: Credit,
    client: ClientInfo,
  ): Promise<InvoiceDetail> {
    return this.db.run(async (tx) => {
      const row = await this.access.invoice(tx, auth, id, 'finance.manage', true);
      if (row.state !== 'open') throw invoiceNotOpen();
      if (amount > dueOf(row)) throw amountTooHigh();
      await tx
        .update(invoices)
        .set({ credited: row.credited + amount })
        .where(eq(invoices.id, id));
      await this.record(tx, auth, client, 'invoice.credited', row, {
        amount,
        currency: row.currency,
        reason,
      });
      return this.read(tx, id, true);
    });
  }

  /** Cancels an invoice that nobody has paid anything of. Its number stays used. */
  async void(
    auth: Auth,
    id: string,
    { reason }: Reason,
    client: ClientInfo,
  ): Promise<InvoiceDetail> {
    return this.db.run(async (tx) => {
      const row = await this.access.invoice(tx, auth, id, 'finance.manage', true);
      if (row.state === 'void') throw invoiceNotOpen();
      if (row.paid > 0) {
        throw new ProblemException(409, 'invoice_has_payments', 'Refund its payments first');
      }
      await tx.update(invoices).set({ voidedAt: new Date() }).where(eq(invoices.id, id));
      if (row.couponId) await this.discounts.release(tx, row.couponId);
      await this.record(tx, auth, client, 'invoice.voided', row, { reason });
      return this.read(tx, id, true);
    });
  }

  private query(tx: TenantTransaction) {
    return tx
      .select({ row: invoices, studentName: users.displayName, title: invoiceTitle })
      .from(invoices)
      .innerJoin(users, eq(users.id, invoices.studentId));
  }

  private async read(
    tx: TenantTransaction,
    id: string,
    canManage: boolean,
  ): Promise<InvoiceDetail> {
    const [found] = await this.query(tx).where(eq(invoices.id, id));
    const { row } = found!;
    const lines = await tx
      .select()
      .from(invoiceLines)
      .where(eq(invoiceLines.invoiceId, id))
      .orderBy(asc(invoiceLines.position));
    const paid = await tx
      .select({
        id: payments.id,
        number: payments.number,
        method: payments.method,
        paidOn: payments.paidOn,
        amount: paymentAllocations.amount,
      })
      .from(paymentAllocations)
      .innerJoin(payments, eq(payments.id, paymentAllocations.paymentId))
      .where(and(eq(paymentAllocations.invoiceId, id), gt(paymentAllocations.amount, 0)))
      .orderBy(asc(payments.number));
    const [coupon] = row.couponId
      ? await tx.select({ code: coupons.code }).from(coupons).where(eq(coupons.id, row.couponId))
      : [];
    const settings = await this.settings.read(tx);
    return {
      ...toInvoice(found!, await this.access.today(tx)),
      lines: lines.map(({ text, quantity, unitAmount }) => ({
        text,
        quantity,
        unitAmount,
        amount: quantity * unitAmount,
      })),
      subtotal: row.subtotal,
      discount: row.discount,
      tax: row.tax,
      taxName: row.taxName,
      taxRate: row.taxRate,
      credited: row.credited,
      paid: row.paid,
      note: row.note,
      couponCode: coupon?.code ?? null,
      canUseCoupon: canUseCoupon(row),
      organization: currentTenant().name,
      details: settings.invoiceDetails,
      payments: paid.map((payment) => ({ ...payment, number: receiptNumber(payment.number!) })),
      canManage,
    };
  }

  private record(
    tx: TenantTransaction,
    auth: Auth,
    client: ClientInfo,
    action: 'invoice.created' | 'invoice.credited' | 'invoice.voided',
    row: InvoiceRow,
    details: Record<string, unknown>,
  ): Promise<void> {
    return this.audit.record(tx, client, {
      action,
      actor: actor(auth),
      target: { id: row.id, name: invoiceNumber(row) },
      details,
    });
  }
}

/** The largest amount that the web page and the database both keep exactly. */
const MAX_TOTAL = 100_000_000_000;

const due = sql`(${invoices.total} - ${invoices.paid} - ${invoices.credited})`;
const dueSum = sql<string>`sum(${due})`;
const left = sql`(${payments.amount} - ${payments.allocated} - ${payments.refunded})`;
/** Payments with money that no invoice uses. */
export const hasCredit = and(
  eq(payments.status, 'succeeded'),
  sql`${payments.allocated} + ${payments.refunded} < ${payments.amount}`,
)!;

const toSums = (rows: { currency: string; amount: string }[]): Sums =>
  rows.map(({ currency, amount }) => ({ currency, amount: Number(amount) }));

function toInvoice(
  { row, studentName, title }: { row: InvoiceRow; studentName: string; title: string },
  today: string,
): Invoice {
  return {
    id: row.id,
    number: invoiceNumber(row),
    studentId: row.studentId,
    studentName,
    title,
    state: row.state,
    overdue: row.state === 'open' && row.dueOn < today,
    currency: row.currency,
    total: row.total,
    due: dueOf(row),
    issuedOn: row.issuedOn,
    dueOn: row.dueOn,
  };
}
