import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import {
  MAX_SLIP_FILES,
  type NewRefund,
  type newPaymentSchema,
  type newSlipSchema,
  type Payment,
  type PaymentDetail,
  type PaymentList,
  type PaymentListQuery,
  type Reason,
  type RefundDecision,
} from '@coderog/contracts';
import { and, asc, desc, eq, gt, inArray, lt, sql } from 'drizzle-orm';
import type { z } from 'zod';
import {
  gatewayRefunds,
  invoices,
  paymentAllocations,
  payments,
  refunds,
  users,
} from '../../database/schema.js';
import type { ClientInfo } from '../../http/client-info.js';
import { addDays } from '../../dates.js';
import { ProblemException } from '../../http/problem.js';
import type { Auth } from '../access/index.js';
import { AuditService } from '../audit/index.js';
import { forbidden, reaches } from '../courses/index.js';
import { Events } from '../events/index.js';
import { type FileRules, FileService } from '../files/index.js';
import { currentTenant, TenantDb, type TenantTransaction } from '../tenancy/index.js';
import {
  actor,
  FinanceAccess,
  invoiceNotFound,
  invoiceNumber,
  type InvoiceRow,
  type PaymentRow,
  receiptNumber,
} from './finance-access.js';
import { GatewayDirectory } from './gateway-directory.js';
import { hasCredit, invoiceTitle } from './invoices.service.js';
import { amountTooHigh, availableOf, invoiceNotOpen, Ledger } from './ledger.js';
import { FinanceSettingsService } from './settings.service.js';

const MAX_WAITING_SLIPS = 5;
/** Longer than any request to a payment service takes. */
const REFUND_ANSWER_MS = 2 * 60 * 1000;
type RefundFacts = Omit<NewRefund, 'online'>;

/** Money that arrives at the office or at the bank, and money that goes back. */
@Injectable()
export class PaymentsService implements OnModuleInit, FileRules {
  readonly max = MAX_SLIP_FILES;

  constructor(
    @Inject(TenantDb) private readonly db: TenantDb,
    @Inject(FinanceAccess) private readonly access: FinanceAccess,
    @Inject(Ledger) private readonly ledger: Ledger,
    @Inject(FinanceSettingsService) private readonly settings: FinanceSettingsService,
    @Inject(GatewayDirectory) private readonly gateways: GatewayDirectory,
    @Inject(FileService) private readonly files: FileService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(Events) private readonly events: Events,
  ) {}

  onModuleInit(): void {
    this.files.register('payment', this);
  }

  /** The bank slip: for the office, the student and the guardians. */
  async read(tx: TenantTransaction, auth: Auth, id: string): Promise<void> {
    if (auth.access.hasAnywhere('finance.read')) {
      try {
        await this.access.payment(tx, auth, id, 'finance.read');
        return;
      } catch (error) {
        if (!(error instanceof ProblemException)) throw error;
      }
    }
    await this.access.myPayment(tx, auth, id);
  }

  /** Whoever sent it can add the slip until someone has checked it. */
  async write(tx: TenantTransaction, auth: Auth, id: string): Promise<void> {
    await this.access.myPayment(tx, auth, id);
    const [row] = await tx.select().from(payments).where(eq(payments.id, id)).for('share');
    if (row!.status !== 'review') throw notInReview();
  }

  async list(
    auth: Auth,
    { studentId, show, cursor, limit }: PaymentListQuery,
  ): Promise<PaymentList> {
    const rows = await this.db.run((tx) =>
      this.query(tx)
        .where(
          and(
            this.access.inPlaces(auth, payments.orgUnitId, 'finance.read'),
            studentId ? eq(payments.studentId, studentId) : undefined,
            {
              all: undefined,
              credit: hasCredit,
              received: eq(payments.status, 'succeeded'),
              review: eq(payments.status, 'review'),
            }[show],
            cursor ? lt(payments.id, cursor) : undefined,
          ),
        )
        .orderBy(desc(payments.id))
        .limit(limit + 1),
    );
    const page = rows.slice(0, limit);
    return {
      items: page.map(toPayment),
      nextCursor: rows.length > limit ? (page.at(-1)?.row.id ?? null) : null,
    };
  }

  async get(auth: Auth, id: string): Promise<PaymentDetail> {
    return this.db.run(async (tx) => {
      const row = await this.access.payment(tx, auth, id, 'finance.read');
      return this.detail(tx, id, reaches(auth, 'finance.manage', row.orgUnitId));
    });
  }

  async getMine(auth: Auth, id: string): Promise<PaymentDetail> {
    return this.db.run(async (tx) => {
      await this.access.myPayment(tx, auth, id);
      return this.detail(tx, id, false);
    });
  }

  /** Money that the office received. */
  async record(
    auth: Auth,
    input: z.output<typeof newPaymentSchema>,
    client: ClientInfo,
  ): Promise<PaymentDetail> {
    return this.db.run(async (tx) => {
      const { due, first } = await this.ledger.payable(tx, input.invoiceIds, (invoice) => {
        if (!reaches(auth, 'finance.read', invoice.orgUnitId)) throw invoiceNotFound();
        if (!reaches(auth, 'finance.manage', invoice.orgUnitId)) throw forbidden();
      });
      if (input.amount > due) throw amountTooHigh();
      await this.requirePastDay(tx, input.paidOn);
      const row = await this.ledger.receive(tx, await this.add(tx, auth, first, input, 'review'));
      await this.log(tx, auth, client, 'payment.recorded', row, {
        amount: row.amount,
        currency: row.currency,
        method: row.method,
      });
      return this.detail(tx, row.id, true);
    });
  }

  /** The student or a guardian has sent money to the bank. Nothing is paid until someone checks it. */
  async sendSlip(auth: Auth, input: z.output<typeof newSlipSchema>): Promise<PaymentDetail> {
    return this.db.run(async (tx) => {
      const { bankDetails } = await this.settings.read(tx);
      if (!bankDetails) {
        throw new ProblemException(409, 'slips_off', 'This organization takes no bank transfers');
      }
      const { first } = await this.payableByMe(tx, auth, input.invoiceIds);
      await this.requirePastDay(tx, input.paidOn);
      const [waiting] = await tx
        .select({ total: sql<number>`count(*)::int` })
        .from(payments)
        .where(and(eq(payments.studentId, first.studentId), eq(payments.status, 'review')));
      if (waiting!.total >= MAX_WAITING_SLIPS) {
        throw new ProblemException(409, 'too_many_slips', 'Wait until the last slips are checked');
      }
      const row = await this.add(tx, auth, first, { ...input, method: 'bank' }, 'review');
      return this.detail(tx, row.id, false);
    });
  }

  /** Invoices that I may pay: my own or those of a child. */
  async payableByMe(tx: TenantTransaction, auth: Auth, ids: string[]) {
    const wanted = [...new Set(ids)];
    const found = await tx
      .select({ id: invoices.id })
      .from(invoices)
      .where(and(inArray(invoices.id, wanted), this.access.mine(auth, invoices.studentId)));
    if (found.length !== wanted.length) throw invoiceNotFound();
    return this.ledger.payable(tx, wanted, () => undefined);
  }

  /** The bank account shows the money. Its amount counts, not the one on the slip. */
  async approve(
    auth: Auth,
    id: string,
    amount: number,
    client: ClientInfo,
  ): Promise<PaymentDetail> {
    return this.db.run(async (tx) => {
      const before = await this.access.payment(tx, auth, id, 'finance.manage', true);
      if (before.status !== 'review') throw notInReview();
      const row = await this.ledger.receive(tx, before, { amount });
      await this.log(tx, auth, client, 'payment.approved', row, {
        amount,
        currency: row.currency,
        ...(amount !== before.amount && { claimed: before.amount }),
      });
      return this.detail(tx, id, true);
    });
  }

  async reject(
    auth: Auth,
    id: string,
    { reason }: Reason,
    client: ClientInfo,
  ): Promise<PaymentDetail> {
    return this.db.run(async (tx) => {
      const row = await this.access.payment(tx, auth, id, 'finance.manage', true);
      if (row.status !== 'review') throw notInReview();
      await tx
        .update(payments)
        .set({ status: 'rejected', note: reason })
        .where(eq(payments.id, id));
      await this.log(tx, auth, client, 'payment.rejected', row, { reason });
      return this.detail(tx, id, true);
    });
  }

  /** Money goes back: someone has given it back already, or the payment service does it now. */
  async refund(
    auth: Auth,
    id: string,
    { online, ...input }: NewRefund,
    client: ClientInfo,
  ): Promise<PaymentDetail> {
    if (online) return this.refundOnline(auth, id, input, client);
    return this.db.run(async (tx) => {
      const row = await this.refundable(tx, auth, id, input.amount);
      await this.giveBack(tx, auth, client, row, input);
      return this.detail(tx, id, true);
    });
  }

  /**
   * The service cannot recognize a repeated request. So the refund is stored first, and while its end
   * is not known, no other refund of this payment is possible.
   */
  private async refundOnline(
    auth: Auth,
    id: string,
    input: RefundFacts,
    client: ClientInfo,
  ): Promise<PaymentDetail> {
    const { automatic, row, refundId } = await this.db.run(async (tx) => {
      const row = await this.refundable(tx, auth, id, input.amount);
      const service = await this.refunder(tx, row);
      if (!service) {
        throw new ProblemException(
          409,
          'refund_by_hand',
          'The payment service cannot pay this back from here',
        );
      }
      const [open] = await tx
        .insert(gatewayRefunds)
        .values({ tenantId: currentTenant().id, paymentId: id, ...input })
        .returning();
      return { automatic: service.automatic, row, refundId: open!.id };
    });
    const answer = await automatic.refund({
      reference: row.gatewayRef!,
      amount: input.amount === row.amount ? null : input.amount,
      currency: row.currency,
      reason: input.reason,
    });
    const detail = await this.db.run(async (tx) => {
      // Unknown: a person has to look at the service and decide.
      if (answer.state !== 'unknown') {
        const reference = answer.state === 'done' ? answer.reference : '';
        await this.closeRefund(tx, auth, client, id, refundId, answer.state === 'done', reference);
        const problem = answer.state === 'account' ? answer.reason : '';
        await this.gateways.report(tx, row.gateway!, problem);
      }
      return this.detail(tx, id, true);
    });
    if (answer.state === 'refused' || answer.state === 'account') {
      throw new ProblemException(409, 'refund_refused', answer.reason || 'It was refused');
    }
    return detail;
  }

  /** Someone looked at the payment service, because its answer was lost. */
  async decideRefund(
    auth: Auth,
    id: string,
    { paidBack }: RefundDecision,
    client: ClientInfo,
  ): Promise<PaymentDetail> {
    return this.db.run(async (tx) => {
      await this.access.payment(tx, auth, id, 'finance.manage', true);
      const open = await this.openRefund(tx, id);
      if (!open) throw new ProblemException(409, 'no_open_refund', 'There is no open refund');
      if (open.createdAt.getTime() > Date.now() - REFUND_ANSWER_MS) {
        throw new ProblemException(409, 'refund_running', 'Wait two minutes for the answer');
      }
      await this.closeRefund(tx, auth, client, id, open.id, paidBack, '');
      return this.detail(tx, id, true);
    });
  }

  /** Locks the payment first. Only the first one who closes a refund changes anything. */
  private async closeRefund(
    tx: TenantTransaction,
    auth: Auth,
    client: ClientInfo,
    paymentId: string,
    refundId: string,
    done: boolean,
    gatewayRef: string,
  ): Promise<void> {
    const [row] = await tx.select().from(payments).where(eq(payments.id, paymentId)).for('update');
    const [closed] = await tx
      .update(gatewayRefunds)
      .set({ status: done ? 'done' : 'refused', gatewayRef: gatewayRef.slice(0, 100) })
      .where(and(eq(gatewayRefunds.id, refundId), eq(gatewayRefunds.status, 'open')))
      .returning();
    if (!closed || !done) return;
    // The bank can have taken the money back meanwhile. It never goes back twice in the books.
    const amount = Math.min(closed.amount, row!.amount - row!.refunded);
    if (amount > 0) await this.giveBack(tx, auth, client, row!, { ...closed, amount }, true);
  }

  private async openRefund(tx: TenantTransaction, paymentId: string) {
    const [open] = await tx
      .select()
      .from(gatewayRefunds)
      .where(and(eq(gatewayRefunds.paymentId, paymentId), eq(gatewayRefunds.status, 'open')));
    return open;
  }

  /** A payment that can still be paid back, locked. */
  private async refundable(
    tx: TenantTransaction,
    auth: Auth,
    id: string,
    amount: number,
  ): Promise<PaymentRow> {
    const row = await this.access.payment(tx, auth, id, 'finance.manage', true);
    if (row.status !== 'succeeded') throw notReceived();
    if (amount > row.amount - row.refunded) throw amountTooHigh();
    if (await this.openRefund(tx, id)) {
      throw new ProblemException(409, 'refund_open', 'Another refund of this payment is not clear');
    }
    return row;
  }

  /** The service that took this money, if it can also pay it back by itself. */
  private async refunder(tx: TenantTransaction, row: PaymentRow) {
    if (row.method !== 'online' || !row.gateway || !row.gatewayRef) return null;
    const gateway = await this.gateways.find(tx, row.gateway);
    return gateway?.automatic ? { name: gateway.name, automatic: gateway.automatic } : null;
  }

  private async giveBack(
    tx: TenantTransaction,
    auth: Auth,
    client: ClientInfo,
    row: PaymentRow,
    { amount, reason, owesAgain }: RefundFacts,
    online = false,
  ): Promise<void> {
    const released = await this.ledger.release(tx, row, amount);
    if (!owesAgain) {
      for (const part of released) {
        await tx
          .update(invoices)
          .set({ credited: sql`${invoices.credited} + ${part.amount}` })
          .where(eq(invoices.id, part.invoiceId));
      }
    }
    await tx
      .insert(refunds)
      .values({ tenantId: currentTenant().id, paymentId: row.id, kind: 'refund', amount, reason });
    await this.log(tx, auth, client, 'payment.refunded', row, {
      amount,
      currency: row.currency,
      reason,
      owesAgain,
      ...(online && { online }),
    });
    await this.events.emit(tx, 'payment.refunded', [
      { paymentId: row.id, studentId: row.studentId, kind: 'refund' },
    ]);
  }

  /** Uses money that is left of a payment for another invoice of the same student. */
  async allocate(
    auth: Auth,
    id: string,
    invoiceId: string,
    client: ClientInfo,
  ): Promise<PaymentDetail> {
    return this.db.run(async (tx) => {
      const row = await this.access.payment(tx, auth, id, 'finance.manage', true);
      if (row.status !== 'succeeded') throw notReceived();
      const invoice = await this.access.invoice(tx, auth, invoiceId, 'finance.manage', true);
      if (invoice.studentId !== row.studentId || invoice.currency !== row.currency) {
        throw new ProblemException(
          422,
          'invoices_differ',
          'Pay invoices of one student, one currency and one place together',
        );
      }
      if (invoice.state !== 'open') throw invoiceNotOpen();
      if (availableOf(row) === 0) {
        throw new ProblemException(409, 'no_money_left', 'All of this payment is used');
      }
      const after = await this.ledger.allocate(tx, row, [invoice]);
      await this.log(tx, auth, client, 'payment.allocated', row, {
        amount: after.allocated - row.allocated,
        currency: row.currency,
        invoice: invoiceNumber(invoice),
      });
      return this.detail(tx, id, true);
    });
  }

  private async add(
    tx: TenantTransaction,
    auth: Auth,
    first: InvoiceRow,
    input: {
      invoiceIds: string[];
      method: PaymentRow['method'];
      amount: number;
      paidOn: string;
      reference: string;
    },
    status: PaymentRow['status'],
  ): Promise<PaymentRow> {
    const [row] = await tx
      .insert(payments)
      .values({
        tenantId: currentTenant().id,
        studentId: first.studentId,
        orgUnitId: first.orgUnitId,
        currency: first.currency,
        createdBy: auth.userId,
        ...input,
        invoiceIds: [...new Set(input.invoiceIds)],
        status,
      })
      .returning();
    return row!;
  }

  private async requirePastDay(tx: TenantTransaction, day: string): Promise<void> {
    // Whoever pays from further east can already have the next day.
    if (day > addDays(await this.access.today(tx), 1)) {
      throw new ProblemException(422, 'date_in_future', 'The day of the payment is in the future');
    }
  }

  private query(tx: TenantTransaction) {
    return tx
      .select({ row: payments, studentName: users.displayName })
      .from(payments)
      .innerJoin(users, eq(users.id, payments.studentId));
  }

  private async detail(
    tx: TenantTransaction,
    id: string,
    canManage: boolean,
  ): Promise<PaymentDetail> {
    const [found] = await this.query(tx).where(eq(payments.id, id));
    const { row } = found!;
    const paid = await tx
      .select({ row: invoices, title: invoiceTitle, amount: paymentAllocations.amount })
      .from(paymentAllocations)
      .innerJoin(invoices, eq(invoices.id, paymentAllocations.invoiceId))
      .where(and(eq(paymentAllocations.paymentId, id), gt(paymentAllocations.amount, 0)))
      .orderBy(asc(invoices.number));
    // Before the money is there: what it is meant for.
    const wanted =
      row.status === 'succeeded' || row.invoiceIds.length === 0
        ? []
        : await tx
            .select({ row: invoices, title: invoiceTitle })
            .from(invoices)
            .where(inArray(invoices.id, row.invoiceIds))
            .orderBy(asc(invoices.number));
    const back = await tx
      .select()
      .from(refunds)
      .where(eq(refunds.paymentId, id))
      .orderBy(asc(refunds.id));
    const open = canManage ? await this.openRefund(tx, id) : undefined;
    const service =
      canManage && row.status === 'succeeded' && row.refunded < row.amount
        ? await this.refunder(tx, row)
        : null;
    return {
      ...toPayment(found!),
      reference: row.reference,
      note: row.note,
      gatewayRef: row.gatewayRef,
      invoices: [...paid, ...wanted.map((item) => ({ ...item, amount: 0 }))].map((item) => ({
        id: item.row.id,
        number: invoiceNumber(item.row),
        title: item.title,
        amount: item.amount,
      })),
      refunds: back.map(({ id, kind, amount, reason, createdAt }) => ({
        id,
        kind,
        amount,
        reason,
        createdAt: createdAt.toISOString(),
      })),
      files: await this.files.list(tx, 'payment', id),
      canManage,
      refundService: service?.name ?? null,
      openRefund: open
        ? { amount: open.amount, reason: open.reason, createdAt: open.createdAt.toISOString() }
        : null,
    };
  }

  private log(
    tx: TenantTransaction,
    auth: Auth,
    client: ClientInfo,
    action:
      | 'payment.recorded'
      | 'payment.approved'
      | 'payment.rejected'
      | 'payment.refunded'
      | 'payment.allocated',
    row: PaymentRow,
    details: Record<string, unknown>,
  ): Promise<void> {
    return this.audit.record(tx, client, {
      action,
      actor: actor(auth),
      target: { id: row.id, name: row.number ? receiptNumber(row.number) : row.reference },
      details,
    });
  }
}

function toPayment({ row, studentName }: { row: PaymentRow; studentName: string }): Payment {
  return {
    id: row.id,
    number: row.number ? receiptNumber(row.number) : null,
    studentId: row.studentId,
    studentName,
    method: row.method,
    status: row.status,
    currency: row.currency,
    amount: row.amount,
    refunded: row.refunded,
    available: availableOf(row),
    paidOn: row.paidOn,
    createdAt: row.createdAt.toISOString(),
  };
}

const notInReview = () =>
  new ProblemException(409, 'payment_decided', 'This payment has been checked already');
const notReceived = () =>
  new ProblemException(409, 'payment_not_received', 'This payment has not arrived');
