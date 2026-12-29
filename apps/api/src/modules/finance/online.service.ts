import { Inject, Injectable, Logger } from '@nestjs/common';
import type { Checkout, CheckoutInput, PaymentOptions } from '@coderog/contracts';
import { and, eq, gt, sql } from 'drizzle-orm';
import { gatewayMessages, payments, refunds } from '../../database/schema.js';
import type { ClientInfo } from '../../http/client-info.js';
import { ProblemException } from '../../http/problem.js';
import type { Auth } from '../access/index.js';
import { Events } from '../events/index.js';
import { PlanReader } from '../plans/index.js';
import {
  currentTenant,
  PublicAddress,
  TenantDb,
  type TenantTransaction,
} from '../tenancy/index.js';
import {
  FinanceAccess,
  invoiceNumber,
  paymentNotFound,
  type PaymentRow,
} from './finance-access.js';
import { GatewayDirectory } from './gateway-directory.js';
import type { GatewayMessage, GatewayNotice } from './gateways/index.js';
import { Ledger } from './ledger.js';
import { PaymentsService } from './payments.service.js';
import { FinanceSettingsService } from './settings.service.js';

const MAX_CHECKOUTS_PER_HOUR = 20;
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

/**
 * Payments through a payment service. Only its signed messages count. They can come late, twice, in
 * another order or at the same moment, so each one is handled while the payment is locked, and what
 * it changes depends only on what is known by then, not on the order.
 */
@Injectable()
export class OnlinePayments {
  private readonly logger = new Logger(OnlinePayments.name);

  constructor(
    @Inject(TenantDb) private readonly db: TenantDb,
    @Inject(PublicAddress) private readonly address: PublicAddress,
    @Inject(FinanceAccess) private readonly access: FinanceAccess,
    @Inject(Ledger) private readonly ledger: Ledger,
    @Inject(PaymentsService) private readonly payments: PaymentsService,
    @Inject(FinanceSettingsService) private readonly settings: FinanceSettingsService,
    @Inject(PlanReader) private readonly plans: PlanReader,
    @Inject(GatewayDirectory) private readonly gateways: GatewayDirectory,
    @Inject(Events) private readonly events: Events,
  ) {}

  /** How people can pay here. */
  async options(): Promise<PaymentOptions> {
    return this.db.run(async (tx) => {
      return {
        online: (await this.available(tx)).map(({ key, name, currencies, sandbox }) => ({
          gateway: key,
          name,
          currencies: [...currencies],
          sandbox,
        })),
        bankDetails: (await this.settings.read(tx)).bankDetails,
      };
    });
  }

  private async available(tx: TenantTransaction) {
    const { missingFeatures } = await this.plans.read(tx);
    return missingFeatures.includes('online_payments') ? [] : this.gateways.enabled(tx);
  }

  /** Begins a payment of everything that is still due of these invoices. */
  async checkout(
    auth: Auth,
    { gateway: key, invoiceIds, payer }: CheckoutInput,
    client: ClientInfo,
  ): Promise<Checkout> {
    const { gateway, payment, title } = await this.db.run(async (tx) => {
      const gateway = (await this.available(tx)).find((one) => one.key === key);
      if (!gateway) {
        throw new ProblemException(409, 'online_payment_off', 'Online payment is off');
      }
      const { invoices, due, first } = await this.payments.payableByMe(tx, auth, invoiceIds);
      if (!gateway.currencies.includes(first.currency)) {
        throw new ProblemException(
          422,
          'currency_not_supported',
          'The payment service does not take this currency',
        );
      }
      const [recent] = await tx
        .select({ total: sql<number>`count(*)::int` })
        .from(payments)
        .where(
          and(
            eq(payments.studentId, first.studentId),
            eq(payments.method, 'online'),
            gt(payments.createdAt, sql`now() - interval '1 hour'`),
          ),
        );
      if (recent!.total >= MAX_CHECKOUTS_PER_HOUR) {
        throw new ProblemException(429, 'too_many_attempts', 'Too many attempts. Try again later');
      }
      const [payment] = await tx
        .insert(payments)
        .values({
          tenantId: currentTenant().id,
          studentId: first.studentId,
          orgUnitId: first.orgUnitId,
          method: 'online',
          gateway: gateway.key,
          status: 'pending',
          currency: first.currency,
          amount: due,
          invoiceIds: invoices.map(({ id }) => id),
          paidOn: await this.access.today(tx),
          createdBy: auth.userId,
        })
        .returning();
      return { gateway, payment: payment!, title: invoices.map(invoiceNumber).join(', ') };
    });

    // The service of a plugin may have to be asked first, so this is outside the transaction.
    const host = this.address.trustedHost(client.host);
    const { id, amount, currency } = payment;
    try {
      const { url, fields } = await gateway.checkout({
        orderId: id,
        title,
        amount,
        currency,
        payer,
        returnUrl: this.address.url(`/fees/payments/${id}`, host),
        cancelUrl: this.address.url(`/fees/payments/${id}?cancelled`, host),
        notifyUrl: this.address.url(`/api/v1/payments/notify/${gateway.key}`, host),
      });
      return { paymentId: id, url, fields };
    } catch (error) {
      await this.db.run((tx) =>
        tx
          .update(payments)
          .set({ status: 'failed' })
          .where(and(eq(payments.id, id), eq(payments.status, 'pending'))),
      );
      throw error;
    }
  }

  /** A message from a payment service. Anyone can call this, so only the signature counts. */
  async receive(gatewayKey: string, notice: GatewayNotice): Promise<void> {
    if (!this.gateways.knows(gatewayKey)) {
      throw new ProblemException(404, 'not_found', 'Not found');
    }
    // Also when it is turned off: messages about payments that have begun still count.
    const gateway = await this.db.run((tx) => this.gateways.find(tx, gatewayKey));
    const message = gateway && (await gateway.read(notice));
    if (!message) {
      this.logger.warn({ gateway: gatewayKey }, 'A payment message was not genuine');
      throw new ProblemException(400, 'invalid_signature', 'This message is not genuine');
    }
    await this.db.run(async (tx) => {
      // Everything about one order waits here, so two messages never act at the same moment.
      const [payment] = UUID.test(message.orderId)
        ? await tx
            .select()
            .from(payments)
            .where(and(eq(payments.id, message.orderId), eq(payments.gateway, gateway.key)))
            .for('update')
        : [];
      if (!payment) throw paymentNotFound();
      await this.remember(tx, payment, gateway.key, message);
      await this.handle(tx, payment, message);
    });
  }

  private async remember(
    tx: TenantTransaction,
    payment: PaymentRow,
    gateway: string,
    { reference, outcome, currency, amount }: GatewayMessage,
  ): Promise<void> {
    await tx
      .insert(gatewayMessages)
      .values({
        tenantId: currentTenant().id,
        gateway,
        gatewayRef: reference,
        outcome,
        paymentId: payment.id,
        currency,
        amount,
      })
      .onConflictDoUpdate({
        target: [
          gatewayMessages.tenantId,
          gatewayMessages.gateway,
          gatewayMessages.gatewayRef,
          gatewayMessages.outcome,
        ],
        set: { times: sql`${gatewayMessages.times} + 1` },
      });
  }

  private async handle(
    tx: TenantTransaction,
    payment: PaymentRow,
    message: GatewayMessage,
  ): Promise<void> {
    switch (message.outcome) {
      case 'pending':
        return;
      case 'failed':
        // The money of an earlier attempt can already be here.
        if (payment.status === 'pending') {
          await tx.update(payments).set({ status: 'failed' }).where(eq(payments.id, payment.id));
        }
        return;
      case 'succeeded': {
        if (await this.byReference(tx, payment.gateway!, message.reference)) return;
        const received = await this.takeMoney(tx, payment, message);
        // The bank can take money back before we hear that it came.
        const [taken] = await tx
          .select()
          .from(gatewayMessages)
          .where(
            and(
              eq(gatewayMessages.gateway, payment.gateway!),
              eq(gatewayMessages.gatewayRef, message.reference),
              eq(gatewayMessages.outcome, 'chargeback'),
            ),
          );
        if (taken) await this.takeBack(tx, received);
        return;
      }
      case 'chargeback': {
        const received = await this.byReference(tx, payment.gateway!, message.reference);
        if (received) await this.takeBack(tx, received);
      }
    }
  }

  private async takeMoney(
    tx: TenantTransaction,
    payment: PaymentRow,
    { reference, amount, currency }: GatewayMessage,
  ): Promise<PaymentRow> {
    const paidOn = await this.access.today(tx);
    const facts = { amount, currency, gatewayRef: reference, paidOn };
    if (payment.status === 'pending' || payment.status === 'failed') {
      return this.ledger.receive(tx, payment, facts);
    }
    // Paid twice for one order. The second payment waits for the office, to refund it or to use it.
    const [second] = await tx
      .insert(payments)
      .values({
        ...facts,
        tenantId: currentTenant().id,
        studentId: payment.studentId,
        orgUnitId: payment.orgUnitId,
        method: 'online',
        gateway: payment.gateway,
        status: 'pending',
        createdBy: payment.createdBy,
      })
      .returning();
    return this.ledger.receive(tx, second!);
  }

  /** The bank took the money back, so the invoices are open again. */
  private async takeBack(tx: TenantTransaction, payment: PaymentRow): Promise<void> {
    const [before] = await tx
      .select({ id: refunds.id })
      .from(refunds)
      .where(and(eq(refunds.paymentId, payment.id), eq(refunds.kind, 'chargeback')));
    const amount = payment.amount - payment.refunded;
    if (before || amount === 0) return;
    await this.ledger.release(tx, payment, amount);
    await tx
      .insert(refunds)
      .values({ tenantId: currentTenant().id, paymentId: payment.id, kind: 'chargeback', amount });
    await this.events.emit(tx, 'payment.refunded', [
      { paymentId: payment.id, studentId: payment.studentId, kind: 'chargeback' },
    ]);
  }

  private async byReference(
    tx: TenantTransaction,
    gateway: string,
    reference: string,
  ): Promise<PaymentRow | undefined> {
    const [row] = await tx
      .select()
      .from(payments)
      .where(and(eq(payments.gateway, gateway), eq(payments.gatewayRef, reference)))
      .for('update');
    return row;
  }
}
