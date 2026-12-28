import { Inject, Injectable } from '@nestjs/common';
import {
  type Coupon,
  type CouponList,
  type CouponListQuery,
  type CouponUpdate,
  type NewCoupon,
  type ScholarshipInput,
  share,
} from '@coderog/contracts';
import { and, desc, eq, lt, ne, sql } from 'drizzle-orm';
import { coupons, courses, invoices, scholarships } from '../../database/schema.js';
import type { ClientInfo } from '../../http/client-info.js';
import { ProblemException } from '../../http/problem.js';
import type { Auth } from '../access/index.js';
import { AuditService } from '../audit/index.js';
import { forbidden, reaches } from '../courses/index.js';
import { translateConflicts } from '../identity/index.js';
import { PlanReader } from '../plans/index.js';
import { currentTenant, TenantDb, type TenantTransaction } from '../tenancy/index.js';
import { actor, FinanceAccess, type InvoiceRow } from './finance-access.js';

/** Coupons for everyone who knows the code, and scholarships for single students. */
@Injectable()
export class DiscountsService {
  constructor(
    @Inject(TenantDb) private readonly db: TenantDb,
    @Inject(FinanceAccess) private readonly access: FinanceAccess,
    @Inject(PlanReader) private readonly plans: PlanReader,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  async list(auth: Auth, { cursor, limit }: CouponListQuery): Promise<CouponList> {
    const rows = await this.db.run((tx) =>
      this.query(tx)
        .where(
          and(
            this.access.inPlaces(auth, courses.orgUnitId, 'finance.read'),
            cursor ? lt(coupons.id, cursor) : undefined,
          ),
        )
        .orderBy(desc(coupons.id))
        .limit(limit + 1),
    );
    const page = rows.slice(0, limit);
    return {
      items: page.map(toCoupon),
      nextCursor: rows.length > limit ? (page.at(-1)?.row.id ?? null) : null,
    };
  }

  async create(auth: Auth, input: NewCoupon, client: ClientInfo): Promise<Coupon> {
    return translateConflicts(
      this.db.run(async (tx) => {
        await this.requirePlace(tx, auth, input.courseId);
        await this.plans.requireFeature(tx, 'finance');
        if (input.startsOn && input.endsOn && input.endsOn < input.startsOn) {
          throw new ProblemException(422, 'dates_out_of_order', 'The last day is before the first');
        }
        const [row] = await tx
          .insert(coupons)
          .values({ tenantId: currentTenant().id, ...input })
          .returning();
        await this.audit.record(tx, client, {
          action: 'coupon.created',
          actor: actor(auth),
          target: { id: row!.id, name: row!.code },
        });
        return this.read(tx, row!.id);
      }),
      { coupons_tenant_id_code_key: ['coupon_exists', 'There is already a coupon with this code'] },
    );
  }

  async update(
    auth: Auth,
    id: string,
    { active }: CouponUpdate,
    client: ClientInfo,
  ): Promise<Coupon> {
    return this.db.run(async (tx) => {
      const [row] = await tx.select().from(coupons).where(eq(coupons.id, id)).for('update');
      if (!row) throw new ProblemException(404, 'coupon_not_found', 'This coupon does not exist');
      await this.requirePlace(tx, auth, row.courseId);
      if (row.active !== active) {
        await tx.update(coupons).set({ active }).where(eq(coupons.id, id));
        await this.audit.record(tx, client, {
          action: 'coupon.updated',
          actor: actor(auth),
          target: { id, name: row.code },
          details: { active },
        });
      }
      return this.read(tx, id);
    });
  }

  /** Takes the discount off an invoice that nobody has paid anything of. It is locked already. */
  async apply(tx: TenantTransaction, invoice: InvoiceRow, code: string): Promise<void> {
    if (!canUseCoupon(invoice)) {
      throw new ProblemException(
        409,
        'coupon_not_possible',
        'A coupon only works on an open invoice before the first payment, and once',
      );
    }
    const [coupon] = await tx.select().from(coupons).where(eq(coupons.code, code)).for('update');
    const today = await this.access.today(tx);
    if (
      !coupon?.active ||
      (coupon.startsOn && coupon.startsOn > today) ||
      (coupon.endsOn && coupon.endsOn < today) ||
      (coupon.maxUses !== null && coupon.uses >= coupon.maxUses) ||
      (coupon.currency && coupon.currency !== invoice.currency) ||
      (coupon.courseId && coupon.courseId !== invoice.courseId)
    ) {
      throw new ProblemException(422, 'coupon_invalid', 'This coupon does not work here');
    }
    const [used] = await tx
      .select({ id: invoices.id })
      .from(invoices)
      .where(
        and(
          eq(invoices.couponId, coupon.id),
          eq(invoices.studentId, invoice.studentId),
          ne(invoices.state, 'void'),
        ),
      )
      .limit(1);
    if (used) {
      throw new ProblemException(409, 'coupon_used', 'This student has used the coupon already');
    }
    const net = invoice.subtotal - invoice.discount;
    const discount =
      invoice.discount +
      (coupon.percent ? share(net, coupon.percent) : Math.min(net, coupon.amount!));
    await tx
      .update(invoices)
      .set({
        couponId: coupon.id,
        discount,
        tax: share(invoice.subtotal - discount, invoice.taxRate),
      })
      .where(eq(invoices.id, invoice.id));
    await tx
      .update(coupons)
      .set({ uses: sql`${coupons.uses} + 1` })
      .where(eq(coupons.id, coupon.id));
  }

  /** The invoice was cancelled, so the student can use the coupon again. */
  async release(tx: TenantTransaction, couponId: string): Promise<void> {
    await tx
      .update(coupons)
      .set({ uses: sql`${coupons.uses} - 1` })
      .where(eq(coupons.id, couponId));
  }

  /** Counts for invoices that are made from now on. */
  async setScholarship(
    auth: Auth,
    studentId: string,
    input: ScholarshipInput,
    client: ClientInfo,
  ): Promise<void> {
    await this.db.run(async (tx) => {
      const student = await this.access.student(tx, auth, studentId, 'finance.manage');
      await tx
        .insert(scholarships)
        .values({ tenantId: currentTenant().id, studentId, ...input })
        .onConflictDoUpdate({
          target: [scholarships.tenantId, scholarships.studentId],
          set: input,
        });
      await this.audit.record(tx, client, {
        action: 'scholarship.given',
        actor: actor(auth),
        target: { id: studentId, name: student.displayName },
        details: { percent: input.percent / 100, reason: input.reason, endsOn: input.endsOn },
      });
    });
  }

  async endScholarship(auth: Auth, studentId: string, client: ClientInfo): Promise<void> {
    await this.db.run(async (tx) => {
      const student = await this.access.student(tx, auth, studentId, 'finance.manage');
      const ended = await tx
        .delete(scholarships)
        .where(eq(scholarships.studentId, studentId))
        .returning({ id: scholarships.studentId });
      if (ended.length === 0) return;
      await this.audit.record(tx, client, {
        action: 'scholarship.ended',
        actor: actor(auth),
        target: { id: studentId, name: student.displayName },
      });
    });
  }

  /** A coupon for every course needs the whole organization. */
  private async requirePlace(
    tx: TenantTransaction,
    auth: Auth,
    courseId: string | null,
  ): Promise<void> {
    if (!courseId) {
      if (!reaches(auth, 'finance.manage', null)) throw forbidden();
      return;
    }
    const [course] = await tx.select().from(courses).where(eq(courses.id, courseId));
    if (!course) throw new ProblemException(404, 'course_not_found', 'This course does not exist');
    if (!reaches(auth, 'finance.manage', course.orgUnitId)) throw forbidden();
  }

  private query(tx: TenantTransaction) {
    return tx
      .select({ row: coupons, courseTitle: courses.title })
      .from(coupons)
      .leftJoin(courses, eq(courses.id, coupons.courseId));
  }

  private async read(tx: TenantTransaction, id: string): Promise<Coupon> {
    const [found] = await this.query(tx).where(eq(coupons.id, id));
    return toCoupon(found!);
  }
}

export const canUseCoupon = (invoice: InvoiceRow): boolean =>
  invoice.state === 'open' &&
  invoice.paid === 0 &&
  invoice.credited === 0 &&
  invoice.couponId === null;

function toCoupon({
  row,
  courseTitle,
}: {
  row: typeof coupons.$inferSelect;
  courseTitle: string | null;
}): Coupon {
  const { id, code, percent, amount, currency, courseId, startsOn, endsOn } = row;
  return {
    id,
    code,
    percent,
    amount,
    currency,
    courseId,
    courseTitle,
    startsOn,
    endsOn,
    maxUses: row.maxUses,
    uses: row.uses,
    active: row.active,
  };
}
