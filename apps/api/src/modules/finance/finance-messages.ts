import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import { and, eq, gt, inArray, lt, sql } from 'drizzle-orm';
import { addDays, dayIn } from '../../dates.js';
import { invoices, paymentCards, payments, users } from '../../database/schema.js';
import { type Composer, Messages } from '../messages/index.js';
import { OrganizationReader } from '../organization/index.js';
import { TenantDb } from '../tenancy/index.js';
import { FinanceAccess, invoiceNumber, receiptNumber } from './finance-access.js';

const BATCH = 500;
const DAYS_BEFORE = 3;
const DAYS_LATE = 7;
/** After this long, a letter from the office does more than another reminder. */
const GIVE_UP_DAYS = 45;

/** Tells students and guardians about invoices, payments, and what is not paid yet. */
@Injectable()
export class FinanceMessages implements OnModuleInit {
  constructor(
    @Inject(TenantDb) private readonly db: TenantDb,
    @Inject(Messages) private readonly messages: Messages,
    @Inject(OrganizationReader) private readonly organization: OrganizationReader,
    @Inject(FinanceAccess) private readonly access: FinanceAccess,
  ) {}

  onModuleInit(): void {
    this.messages.register('invoice', this.aboutInvoices(false));
    this.messages.register('reminder', this.aboutInvoices(true));
    this.messages.register('payment', this.aboutPayments);
    this.messages.register('card_failed', this.aboutRefusedCards);
  }

  /**
   * Marks the invoices that need a reminder: once before the last day, once after it, and once a
   * week later. Called every hour, and it does not matter if one hour is missed.
   */
  async remind(): Promise<void> {
    for (;;) {
      const found = await this.db.run(async (tx) => {
        const timeZone = await this.organization.timeZone(tx, null);
        if (!(await this.access.isDaytime(tx))) return 0;
        if ((await this.messages.channelsFor(tx, 'reminder')).length === 0) return 0;
        const today = dayIn(timeZone);
        const stage = sql<number>`CASE
          WHEN ${invoices.dueOn} <= ${addDays(today, -DAYS_LATE)}::date THEN 3
          WHEN ${invoices.dueOn} < ${today}::date THEN 2 ELSE 1 END`;
        const due = await tx
          .select({ id: invoices.id })
          .from(invoices)
          .where(
            and(
              eq(invoices.state, 'open'),
              sql`${invoices.dueOn} <= ${addDays(today, DAYS_BEFORE)}::date`,
              gt(invoices.dueOn, addDays(today, -GIVE_UP_DAYS)),
              // Who got the invoice a moment ago does not need a reminder too.
              lt(invoices.issuedOn, today),
              lt(invoices.reminded, stage),
            ),
          )
          .limit(BATCH)
          .for('update', { skipLocked: true });
        const ids = due.map(({ id }) => id);
        if (ids.length > 0) {
          await tx.update(invoices).set({ reminded: stage }).where(inArray(invoices.id, ids));
          await this.messages.notify(tx, 'reminder', ids);
        }
        return ids.length;
      });
      if (found < BATCH) return;
    }
  }

  private readonly aboutInvoices =
    (reminder: boolean): Composer =>
    async (tx, ids) => {
      const rows = await tx
        .select({ row: invoices, student: users.displayName })
        .from(invoices)
        .innerJoin(users, eq(users.id, invoices.studentId))
        // Paid or cancelled in the meantime: nothing to say.
        .where(and(inArray(invoices.id, ids), eq(invoices.state, 'open')));
      const family = await this.messages.families(
        tx,
        rows.map(({ row }) => row.studentId),
      );
      return {
        notes: rows.flatMap(({ row, student }) =>
          family(row.studentId).map((userId) => ({
            about: reminder ? `${row.id}:${row.reminded}` : row.id,
            userId,
            path: `/fees/${row.id}`,
            values: (format) => ({
              student,
              number: invoiceNumber(row),
              amount: format.money(row.total - row.paid - row.credited, row.currency),
              date: format.day(row.dueOn),
            }),
          })),
        ),
      };
    };

  private readonly aboutRefusedCards: Composer = async (tx, ids) => {
    const rows = await tx
      .select({ row: payments, student: users.displayName, card: paymentCards.last4 })
      .from(payments)
      .innerJoin(users, eq(users.id, payments.studentId))
      .innerJoin(paymentCards, eq(paymentCards.id, payments.cardId))
      .where(and(inArray(payments.id, ids), eq(payments.status, 'failed')));
    const family = await this.messages.families(
      tx,
      rows.map(({ row }) => row.studentId),
    );
    return {
      notes: rows.flatMap(({ row, student, card }) =>
        family(row.studentId).map((userId) => ({
          about: row.id,
          userId,
          path: '/fees',
          values: (format) => ({ student, card, amount: format.money(row.amount, row.currency) }),
        })),
      ),
    };
  };

  private readonly aboutPayments: Composer = async (tx, ids) => {
    const rows = await tx
      .select({ row: payments, student: users.displayName })
      .from(payments)
      .innerJoin(users, eq(users.id, payments.studentId))
      .where(and(inArray(payments.id, ids), eq(payments.status, 'succeeded')));
    const family = await this.messages.families(
      tx,
      rows.map(({ row }) => row.studentId),
    );
    return {
      notes: rows.flatMap(({ row, student }) =>
        family(row.studentId).map((userId) => ({
          about: row.id,
          userId,
          path: `/fees/payments/${row.id}`,
          values: (format) => ({
            student,
            number: receiptNumber(row.number!),
            amount: format.money(row.amount, row.currency),
          }),
        })),
      ),
    };
  };
}
