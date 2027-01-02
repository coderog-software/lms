import { Inject, Injectable, Logger } from '@nestjs/common';
import type { CardPage, CardState, NewCard, SavedCard } from '@coderog/contracts';
import { and, desc, eq, exists, gt, or, sql } from 'drizzle-orm';
import { APP_CONFIG, type AppConfig } from '../../config/config.js';
import {
  guardianships,
  paymentCards,
  roleAssignments,
  tenantSettings,
  users,
} from '../../database/schema.js';
import type { ClientInfo } from '../../http/client-info.js';
import { ProblemException } from '../../http/problem.js';
import type { Auth } from '../access/index.js';
import { AuditService } from '../audit/index.js';
import { open, seal } from '../identity/index.js';
import {
  currentTenant,
  PublicAddress,
  TenantDb,
  type TenantTransaction,
} from '../tenancy/index.js';
import { actor, FinanceAccess } from './finance-access.js';
import { GatewayDirectory, type OpenGateway } from './gateway-directory.js';
import type { AutomaticGateway, GatewayNotice } from './gateways/index.js';

export type CardRow = typeof paymentCards.$inferSelect;
type EndedReason = NonNullable<CardRow['endedReason']>;

const MAX_STARTS_PER_HOUR = 10;
/** Days until the next try after the first and the second refusal. After the third the card ends. */
const RETRY_DAYS = [2, 3];
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

/**
 * Cards that pay monthly fees. The payment service keeps the number, and we keep a token that only
 * the account of the organization can use. Each student has one card at most.
 */
@Injectable()
export class Cards {
  private readonly logger = new Logger(Cards.name);

  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(TenantDb) private readonly db: TenantDb,
    @Inject(PublicAddress) private readonly address: PublicAddress,
    @Inject(FinanceAccess) private readonly access: FinanceAccess,
    @Inject(GatewayDirectory) private readonly gateways: GatewayDirectory,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  /** The card of mine or of my child. */
  async mine(auth: Auth, studentId = auth.userId): Promise<CardState> {
    return this.db.run(async (tx) => {
      await this.requireMine(tx, auth, studentId);
      const service = await this.service(tx);
      return {
        service: service && { name: service.name, sandbox: service.sandbox },
        card: await this.of(tx, studentId),
      };
    });
  }

  /** The one that is used, or else the last one. */
  async of(tx: TenantTransaction, studentId: string): Promise<SavedCard | null> {
    const [row] = await tx
      .select()
      .from(paymentCards)
      .where(eq(paymentCards.studentId, studentId))
      .orderBy(desc(sql`${paymentCards.status} = 'active'`), desc(paymentCards.id))
      .limit(1);
    return row
      ? {
          id: row.id,
          status: row.status,
          brand: row.brand,
          last4: row.last4,
          endedReason: row.endedReason,
          nextTryAt: row.status === 'active' ? (row.nextTryAt?.toISOString() ?? null) : null,
        }
      : null;
  }

  /** Opens the page of the payment service where I enter a card and agree. */
  async start(
    auth: Auth,
    { studentId = auth.userId, payer }: NewCard,
    client: ClientInfo,
  ): Promise<CardPage> {
    return this.db.run(async (tx) => {
      const studentName = await this.requireMine(tx, auth, studentId);
      const gateway = await this.service(tx);
      if (!gateway) throw new ProblemException(409, 'saved_cards_off', 'Saved cards are off');
      const [recent] = await tx
        .select({ total: sql<number>`count(*)::int` })
        .from(paymentCards)
        .where(
          and(
            eq(paymentCards.studentId, studentId),
            gt(paymentCards.createdAt, sql`now() - interval '1 hour'`),
          ),
        );
      if (recent!.total >= MAX_STARTS_PER_HOUR) {
        throw new ProblemException(429, 'too_many_attempts', 'Too many attempts. Try again later');
      }
      const [card] = await tx
        .insert(paymentCards)
        .values({
          tenantId: currentTenant().id,
          studentId,
          ownerId: auth.userId,
          gateway: gateway.key,
          account: gateway.automatic.account,
        })
        .returning();
      const [settings] = await tx
        .select({ currency: tenantSettings.currency })
        .from(tenantSettings);
      const usual = settings!.currency;
      const host = this.address.trustedHost(client.host);
      return gateway.automatic.saveCard({
        orderId: card!.id,
        title: `${currentTenant().name} · ${studentName}`.slice(0, 200),
        currency: gateway.currencies.includes(usual) ? usual : gateway.currencies[0]!,
        payer,
        returnUrl: this.address.url(`/fees?card=${card!.id}`, host),
        cancelUrl: this.address.url('/fees', host),
        notifyUrl: this.address.url(`/api/v1/payments/notify/${gateway.key}/cards`, host),
      });
    });
  }

  /** A message from the payment service. Anyone can call this, so only the signature counts. */
  async receive(gatewayKey: string, { body }: GatewayNotice, client: ClientInfo): Promise<void> {
    if (!this.gateways.knows(gatewayKey)) {
      throw new ProblemException(404, 'not_found', 'Not found');
    }
    await this.db.run(async (tx) => {
      const gateway = await this.gateways.find(tx, gatewayKey);
      const message = gateway?.automatic?.readCard({ ...body });
      if (!message) {
        this.logger.warn({ gateway: gatewayKey }, 'A message about a card was not genuine');
        throw new ProblemException(400, 'invalid_signature', 'This message is not genuine');
      }
      const known = UUID.test(message.orderId)
        ? and(eq(paymentCards.id, message.orderId), eq(paymentCards.gateway, gatewayKey))
        : sql`false`;
      const [found] = await tx.select().from(paymentCards).where(known);
      if (!found) throw new ProblemException(404, 'card_not_found', 'This card does not exist');
      // Two cards of one student can arrive at the same moment.
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${found.studentId}, 13))`);
      const card = (await this.lock(tx, found.id))!;
      // It can work after it was refused, but a card that someone removed stays removed.
      const waiting = card.status === 'pending' || card.endedReason === 'declined';
      if (!waiting || message.outcome === 'pending') return;
      if (message.outcome === 'failed') {
        if (card.status === 'pending') await this.end(tx, card.id, 'declined');
        return;
      }
      const [before] = await tx
        .update(paymentCards)
        .set({ status: 'ended', endedReason: 'replaced', token: null })
        .where(and(eq(paymentCards.studentId, card.studentId), eq(paymentCards.status, 'active')))
        .returning();
      await tx
        .update(paymentCards)
        .set({
          status: 'active',
          endedReason: null,
          token: seal(Buffer.from(message.token), this.config.APP_KEY, context(card.id)),
          brand: message.brand,
          last4: message.last4,
          // A new card goes on where the one before it stopped.
          coversFrom: before?.coversFrom ?? sql`now()`,
        })
        .where(eq(paymentCards.id, card.id));
      await this.log(tx, client, 'card.added', card);
    });
  }

  async removeMine(auth: Auth, id: string, client: ClientInfo): Promise<void> {
    await this.db.run(async (tx) => {
      const [found] = await tx
        .select({ id: paymentCards.id })
        .from(paymentCards)
        .where(and(eq(paymentCards.id, id), this.access.mine(auth, paymentCards.studentId)));
      if (!found) throw cardNotFound();
      await this.remove(tx, auth, id, client);
    });
  }

  /** The office does it for a family. */
  async removeOf(auth: Auth, studentId: string, client: ClientInfo): Promise<void> {
    await this.db.run(async (tx) => {
      await this.access.student(tx, auth, studentId, 'finance.manage');
      const [found] = await tx
        .select({ id: paymentCards.id })
        .from(paymentCards)
        .where(and(eq(paymentCards.studentId, studentId), eq(paymentCards.status, 'active')));
      if (!found) throw cardNotFound();
      await this.remove(tx, auth, found.id, client);
    });
  }

  private async remove(
    tx: TenantTransaction,
    auth: Auth,
    id: string,
    client: ClientInfo,
  ): Promise<void> {
    const card = await this.lock(tx, id);
    if (card?.status !== 'active') return;
    await this.end(tx, id, 'removed');
    await this.log(tx, client, 'card.removed', card, auth);
  }

  // --- For charges. Locks are always taken in this order: payment, card, invoices -----------

  async lock(tx: TenantTransaction, id: string): Promise<CardRow | undefined> {
    const [row] = await tx.select().from(paymentCards).where(eq(paymentCards.id, id)).for('update');
    return row;
  }

  tokenOf(card: CardRow): string {
    return open(card.token!, this.config.APP_KEY, context(card.id)).toString();
  }

  /** Whoever agreed still belongs to the student, and both still use this organization. */
  async isStillAllowed(tx: TenantTransaction, { studentId, ownerId }: CardRow): Promise<boolean> {
    if (!ownerId) return false;
    const [row] = await tx
      .select({ id: users.id })
      .from(users)
      .where(
        and(
          eq(users.id, ownerId),
          eq(users.status, 'active'),
          or(
            eq(users.id, studentId),
            exists(
              tx
                .select({ one: sql`1` })
                .from(guardianships)
                .where(
                  and(
                    eq(guardianships.guardianId, ownerId),
                    eq(guardianships.studentId, studentId),
                  ),
                ),
            ),
          ),
        ),
      );
    return Boolean(row);
  }

  async end(tx: TenantTransaction, id: string, reason: EndedReason): Promise<void> {
    await tx
      .update(paymentCards)
      .set({ status: 'ended', endedReason: reason, token: null })
      .where(eq(paymentCards.id, id));
  }

  /** The money came. The card is locked. */
  async worked(tx: TenantTransaction, id: string): Promise<void> {
    await tx
      .update(paymentCards)
      .set({ failures: 0, nextTryAt: null })
      .where(eq(paymentCards.id, id));
  }

  /** The bank refused it. The card is locked. */
  async refused(tx: TenantTransaction, card: CardRow): Promise<void> {
    if (card.status !== 'active') return;
    const days = RETRY_DAYS[card.failures];
    if (days === undefined) {
      await this.end(tx, card.id, 'failed');
      return;
    }
    await tx
      .update(paymentCards)
      .set({
        failures: card.failures + 1,
        nextTryAt: sql`now() + ${days} * interval '1 day'`,
      })
      .where(eq(paymentCards.id, card.id));
  }

  /** It is not the fault of the card, so this does not count as a refusal. */
  async wait(tx: TenantTransaction, id: string): Promise<void> {
    await tx
      .update(paymentCards)
      .set({ nextTryAt: sql`now() + interval '20 hours'` })
      .where(eq(paymentCards.id, id));
  }

  private async service(
    tx: TenantTransaction,
  ): Promise<(OpenGateway & { automatic: AutomaticGateway }) | null> {
    const found = (await this.gateways.available(tx)).find(({ automatic }) => automatic);
    return found?.automatic ? { ...found, automatic: found.automatic } : null;
  }

  /** The name of the student, who is me or my child. */
  private async requireMine(tx: TenantTransaction, auth: Auth, id: string): Promise<string> {
    const [row] = await tx
      .select({ name: users.displayName })
      .from(users)
      .innerJoin(
        roleAssignments,
        and(eq(roleAssignments.userId, users.id), eq(roleAssignments.preset, 'student')),
      )
      .where(and(eq(users.id, id), this.access.mine(auth, users.id)))
      .limit(1);
    if (!row) throw new ProblemException(404, 'user_not_found', 'This person does not exist');
    return row.name;
  }

  private async log(
    tx: TenantTransaction,
    client: ClientInfo,
    action: 'card.added' | 'card.removed',
    card: CardRow,
    auth?: Auth,
  ): Promise<void> {
    const names = await tx
      .select({ id: users.id, name: users.displayName })
      .from(users)
      .where(or(eq(users.id, card.studentId), eq(users.id, card.ownerId ?? card.studentId)));
    await this.audit.record(tx, client, {
      action,
      actor: auth ? actor(auth) : names.find(({ id }) => id === card.ownerId),
      target: names.find(({ id }) => id === card.studentId),
    });
  }
}

const context = (id: string) => `card:${currentTenant().id}:${id}`;
const cardNotFound = () => new ProblemException(404, 'card_not_found', 'This card does not exist');
