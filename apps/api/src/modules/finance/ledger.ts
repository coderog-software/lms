import { Inject, Injectable } from '@nestjs/common';
import { and, asc, desc, eq, gt, inArray, sql } from 'drizzle-orm';
import { financeSettings, invoices, paymentAllocations, payments } from '../../database/schema.js';
import { ProblemException } from '../../http/problem.js';
import { Events } from '../events/index.js';
import { Messages } from '../messages/index.js';
import { currentTenant, type TenantTransaction } from '../tenancy/index.js';
import { type InvoiceRow, invoiceNotFound, type PaymentRow } from './finance-access.js';

export const dueOf = (invoice: InvoiceRow): number =>
  invoice.state === 'open' ? invoice.total - invoice.paid - invoice.credited : 0;
export const availableOf = (payment: PaymentRow): number =>
  payment.status === 'succeeded' ? payment.amount - payment.allocated - payment.refunded : 0;

/**
 * Moves money between payments and invoices. The database keeps the sums and refuses wrong ones.
 *
 * Everything takes its locks in one order, so nothing waits for each other in a circle: the payment,
 * then invoices by id, then the coupon, then the counters of the organization.
 */
@Injectable()
export class Ledger {
  constructor(
    @Inject(Messages) private readonly messages: Messages,
    @Inject(Events) private readonly events: Events,
  ) {}

  /** The next number of an invoice or a receipt. No other work gets one until this commits. */
  async nextNumber(
    tx: TenantTransaction,
    kind: 'lastInvoice' | 'lastReceipt',
    count = 1,
  ): Promise<{ first: number; settings: typeof financeSettings.$inferSelect }> {
    const [settings] = await tx
      .insert(financeSettings)
      .values({ tenantId: currentTenant().id, [kind]: count })
      .onConflictDoUpdate({
        target: financeSettings.tenantId,
        set: { [kind]: sql`${financeSettings[kind]} + ${count}` },
      })
      .returning();
    return { first: settings![kind] - count + 1, settings: settings! };
  }

  async lockInvoices(tx: TenantTransaction, ids: string[]): Promise<InvoiceRow[]> {
    if (ids.length === 0) return [];
    return tx
      .select()
      .from(invoices)
      .where(inArray(invoices.id, ids))
      .orderBy(asc(invoices.id))
      .for('update');
  }

  /** Invoices that one payment can pay together. `check` decides whether I may use each of them. */
  async payable(
    tx: TenantTransaction,
    ids: string[],
    check: (invoice: InvoiceRow) => void,
  ): Promise<{ invoices: InvoiceRow[]; due: number; first: InvoiceRow }> {
    const wanted = [...new Set(ids)];
    const rows = await this.lockInvoices(tx, wanted);
    if (rows.length !== wanted.length) throw invoiceNotFound();
    rows.forEach(check);
    const first = rows[0]!;
    if (
      rows.some(
        (row) =>
          row.studentId !== first.studentId ||
          row.currency !== first.currency ||
          row.orgUnitId !== first.orgUnitId,
      )
    ) {
      throw new ProblemException(
        422,
        'invoices_differ',
        'Pay invoices of one student, one currency and one place together',
      );
    }
    if (rows.some((row) => row.state !== 'open')) throw invoiceNotOpen();
    return { invoices: rows, due: rows.reduce((sum, row) => sum + dueOf(row), 0), first };
  }

  /** The money has arrived: gives the payment its number and pays the invoices, oldest first. */
  async receive(
    tx: TenantTransaction,
    payment: PaymentRow,
    changes: Partial<Pick<PaymentRow, 'amount' | 'currency' | 'gatewayRef' | 'paidOn'>> = {},
  ): Promise<PaymentRow> {
    const wanted = await this.lockInvoices(tx, payment.invoiceIds);
    const { first } = await this.nextNumber(tx, 'lastReceipt');
    const [received] = await tx
      .update(payments)
      .set({ ...changes, status: 'succeeded', number: first, note: '' })
      .where(eq(payments.id, payment.id))
      .returning();
    await this.messages.notify(tx, 'payment', [payment.id]);
    await this.events.emit(tx, 'payment.received', [
      { paymentId: payment.id, studentId: payment.studentId },
    ]);
    return this.allocate(tx, received!, wanted);
  }

  /** Uses what is left of a payment for these invoices. Both are locked already. */
  async allocate(
    tx: TenantTransaction,
    payment: PaymentRow,
    targets: InvoiceRow[],
  ): Promise<PaymentRow> {
    const oldestFirst = targets
      .filter((invoice) => invoice.currency === payment.currency)
      .sort((a, b) => a.dueOn.localeCompare(b.dueOn) || a.number - b.number);
    let left = availableOf(payment);
    for (const invoice of oldestFirst) {
      const amount = Math.min(left, dueOf(invoice));
      if (amount <= 0) continue;
      left -= amount;
      await tx
        .insert(paymentAllocations)
        .values({
          tenantId: currentTenant().id,
          paymentId: payment.id,
          invoiceId: invoice.id,
          amount,
        })
        .onConflictDoUpdate({
          target: [
            paymentAllocations.tenantId,
            paymentAllocations.paymentId,
            paymentAllocations.invoiceId,
          ],
          set: { amount: sql`${paymentAllocations.amount} + excluded.amount` },
        });
    }
    return { ...payment, allocated: payment.amount - payment.refunded - left };
  }

  /**
   * Makes room for a refund: first from money that no invoice uses, then from the newest invoices.
   * Returns how much was taken from which invoice.
   */
  async release(
    tx: TenantTransaction,
    payment: PaymentRow,
    amount: number,
  ): Promise<{ invoiceId: string; amount: number }[]> {
    let missing = amount - availableOf(payment);
    if (missing <= 0) return [];
    const used = and(
      eq(paymentAllocations.paymentId, payment.id),
      gt(paymentAllocations.amount, 0),
    );
    const ids = await tx
      .select({ id: paymentAllocations.invoiceId })
      .from(paymentAllocations)
      .where(used);
    await this.lockInvoices(
      tx,
      ids.map(({ id }) => id),
    );
    const parts = await tx
      .select({ invoiceId: paymentAllocations.invoiceId, amount: paymentAllocations.amount })
      .from(paymentAllocations)
      .innerJoin(invoices, eq(invoices.id, paymentAllocations.invoiceId))
      .where(used)
      .orderBy(desc(invoices.dueOn), desc(invoices.number));
    const released: { invoiceId: string; amount: number }[] = [];
    for (const part of parts) {
      const taken = Math.min(missing, part.amount);
      if (taken <= 0) break;
      missing -= taken;
      await tx
        .update(paymentAllocations)
        .set({ amount: part.amount - taken })
        .where(
          and(
            eq(paymentAllocations.paymentId, payment.id),
            eq(paymentAllocations.invoiceId, part.invoiceId),
          ),
        );
      released.push({ invoiceId: part.invoiceId, amount: taken });
    }
    return released;
  }
}

export const invoiceNotOpen = () =>
  new ProblemException(409, 'invoice_not_open', 'This invoice is not open any more');
export const amountTooHigh = () =>
  new ProblemException(422, 'amount_too_high', 'The amount is higher than what is left');
