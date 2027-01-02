import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import {
  and,
  arrayOverlaps,
  asc,
  eq,
  exists,
  gte,
  inArray,
  isNull,
  lt,
  lte,
  ne,
  not,
  or,
  sql,
} from 'drizzle-orm';
import { invoices, paymentCards, payments } from '../../database/schema.js';
import { JobQueue, Worker } from '../jobs/index.js';
import {
  currentTenant,
  PublicAddress,
  TenantDb,
  type TenantTransaction,
} from '../tenancy/index.js';
import { type CardRow, Cards } from './cards.service.js';
import { FinanceAccess, invoiceNumber } from './finance-access.js';
import { GatewayDirectory } from './gateway-directory.js';
import { dueOf, Ledger } from './ledger.js';
import { OnlinePayments } from './online.service.js';

const CARDS_PER_RUN = 2000;
const INVOICES_PER_CHARGE = 20;
/** PayHere takes 20 requests in 10 seconds. */
const CHARGES_PER_SECOND = 1;
/** After this long without an answer we ask the service. */
const ASK_AFTER = sql`interval '10 minutes'`;
/** After this long, a payment that the service does not know was never made. */
const GIVE_UP_AFTER_MS = 60 * 60 * 1000;

/**
 * Charges saved cards for monthly fees. The payment service cannot recognize a repeated request, so
 * the payment is stored before the request goes out. While its end is not known, neither the card
 * nor its invoices are charged again.
 */
@Injectable()
export class Autopay implements OnModuleInit {
  private readonly logger = new Logger(Autopay.name);

  constructor(
    @Inject(TenantDb) private readonly db: TenantDb,
    @Inject(PublicAddress) private readonly address: PublicAddress,
    @Inject(FinanceAccess) private readonly access: FinanceAccess,
    @Inject(Ledger) private readonly ledger: Ledger,
    @Inject(Cards) private readonly cards: Cards,
    @Inject(OnlinePayments) private readonly online: OnlinePayments,
    @Inject(GatewayDirectory) private readonly gateways: GatewayDirectory,
    @Inject(JobQueue) private readonly jobs: JobQueue,
    @Inject(Worker) private readonly worker: Worker,
  ) {}

  onModuleInit(): void {
    this.worker.handle('finance.autopay', () => this.plan());
    this.worker.handle('finance.charge', ({ cardId }) => this.charge(cardId));
    this.worker.handle('finance.charge_check', ({ paymentId }) => this.check(paymentId));
  }

  /** Every hour, after the invoices were made. Queueing something twice does no harm, because each job looks again. */
  async plan(): Promise<void> {
    await this.db.run(async (tx) => {
      const lost = await tx
        .select({ id: payments.id })
        .from(payments)
        .where(
          and(
            sql`${payments.cardId} IS NOT NULL`,
            eq(payments.status, 'pending'),
            lt(payments.createdAt, sql`now() - ${ASK_AFTER}`),
          ),
        )
        .limit(CARDS_PER_RUN);
      for (const { id } of lost) await this.jobs.add(tx, 'finance.charge_check', { paymentId: id });

      if (!(await this.access.isDaytime(tx))) return;
      const due = await tx
        .select({ id: paymentCards.id })
        .from(paymentCards)
        .where(
          and(
            eq(paymentCards.status, 'active'),
            or(isNull(paymentCards.nextTryAt), lte(paymentCards.nextTryAt, sql`now()`)),
            exists(
              tx
                .select({ one: sql`1` })
                .from(invoices)
                .where(
                  and(
                    eq(invoices.studentId, paymentCards.studentId),
                    gte(invoices.createdAt, paymentCards.coversFrom),
                    this.chargeable(tx),
                  ),
                ),
            ),
          ),
        )
        .orderBy(asc(paymentCards.id))
        .limit(CARDS_PER_RUN);
      for (const [index, { id }] of due.entries()) {
        await this.jobs.add(
          tx,
          'finance.charge',
          { cardId: id },
          { delaySeconds: Math.floor(index / CHARGES_PER_SECOND) },
        );
      }
    });
  }

  /** Monthly fees that nobody is paying in another way at the moment. */
  private chargeable(tx: TenantTransaction) {
    return and(
      eq(invoices.state, 'open'),
      ne(invoices.period, ''),
      not(
        exists(
          tx
            .select({ one: sql`1` })
            .from(payments)
            .where(
              and(
                eq(payments.studentId, invoices.studentId),
                arrayOverlaps(payments.invoiceIds, sql`ARRAY[${invoices.id}]`),
                or(
                  eq(payments.status, 'review'),
                  and(
                    eq(payments.status, 'pending'),
                    or(
                      sql`${payments.cardId} IS NOT NULL`,
                      gte(payments.createdAt, sql`now() - interval '1 hour'`),
                    ),
                  ),
                ),
              ),
            ),
        ),
      ),
    );
  }

  private async charge(cardId: string): Promise<void> {
    const ready = await this.db.run((tx) => this.prepare(tx, cardId));
    if (!ready) return;
    const { automatic, request } = ready;
    await this.online.settle(request.orderId, await automatic.charge(request));
  }

  /** Stores the payment. From here on it counts as possibly made. */
  private async prepare(tx: TenantTransaction, cardId: string) {
    const card = await this.cards.lock(tx, cardId);
    if (card?.status !== 'active') return null;
    if (card.nextTryAt && card.nextTryAt > new Date()) return null;
    const [running] = await tx
      .select({ id: payments.id })
      .from(payments)
      .where(and(eq(payments.cardId, cardId), eq(payments.status, 'pending')));
    if (running) return null;
    const gateway = (await this.gateways.available(tx)).find(({ key }) => key === card.gateway);
    if (!gateway?.automatic) return null;
    if (gateway.automatic.account !== card.account) {
      await this.cards.end(tx, cardId, 'account_changed');
      return null;
    }
    if (!(await this.cards.isStillAllowed(tx, card))) {
      await this.cards.end(tx, cardId, 'not_related');
      return null;
    }
    const wanted = await this.wanted(tx, card, gateway.currencies);
    const first = wanted[0];
    if (!first) return null;
    const amount = wanted.reduce((sum, invoice) => sum + dueOf(invoice), 0);
    const [payment] = await tx
      .insert(payments)
      .values({
        tenantId: currentTenant().id,
        studentId: card.studentId,
        orgUnitId: first.orgUnitId,
        method: 'online',
        gateway: gateway.key,
        cardId,
        status: 'pending',
        currency: first.currency,
        amount,
        invoiceIds: wanted.map(({ id }) => id),
        paidOn: await this.access.today(tx),
        createdBy: card.ownerId,
      })
      .returning();
    return {
      automatic: gateway.automatic,
      request: {
        orderId: payment!.id,
        title: wanted.map(invoiceNumber).join(', '),
        token: this.cards.tokenOf(card),
        amount,
        currency: first.currency,
        notifyUrl: this.address.url(`/api/v1/payments/notify/${gateway.key}`, null),
      },
    };
  }

  /** Invoices that one payment can pay together. Others get their own in the next hour. */
  private async wanted(tx: TenantTransaction, card: CardRow, currencies: readonly string[]) {
    const found = await tx
      .select({ id: invoices.id })
      .from(invoices)
      .where(
        and(
          eq(invoices.studentId, card.studentId),
          gte(invoices.createdAt, card.coversFrom!),
          inArray(invoices.currency, [...currencies]),
          this.chargeable(tx),
        ),
      )
      .orderBy(asc(invoices.id))
      .limit(INVOICES_PER_CHARGE);
    const ids = found.map(({ id }) => id);
    await this.ledger.lockInvoices(tx, ids);
    if (ids.length === 0) return [];
    // Someone can have paid or begun to pay while we waited for the lock.
    const still = await tx
      .select()
      .from(invoices)
      .where(and(inArray(invoices.id, ids), this.chargeable(tx)))
      .orderBy(asc(invoices.id));
    const first = still[0];
    return still.filter(
      (invoice) => invoice.currency === first?.currency && invoice.orgUnitId === first.orgUnitId,
    );
  }

  /** The answer to a charge was lost. The service knows whether it was made. */
  private async check(paymentId: string): Promise<void> {
    const found = await this.db.run(async (tx) => {
      const [payment] = await tx.select().from(payments).where(eq(payments.id, paymentId));
      if (payment?.status !== 'pending' || !payment.cardId) return null;
      const gateway = await this.gateways.find(tx, payment.gateway!);
      return gateway?.automatic ? { payment, automatic: gateway.automatic } : null;
    });
    if (!found) return;
    const { payment, automatic } = found;
    const answer = await automatic.find(paymentId);
    if (answer.state === 'succeeded') {
      await this.online.settle(paymentId, answer);
    } else if (
      answer.state === 'none' &&
      payment.createdAt.getTime() < Date.now() - GIVE_UP_AFTER_MS
    ) {
      await this.online.settle(paymentId, {
        state: 'account',
        reason: 'The payment service did not answer',
      });
    } else {
      this.logger.warn({ payment: paymentId, state: answer.state }, 'A charge is still not clear');
    }
  }
}
