import { Inject, Injectable } from '@nestjs/common';
import type {
  BillableList,
  BillableQuery,
  CourseFeeList,
  Fee,
  FeeList,
  FeeListQuery,
  feeUpdateSchema,
  newFeeSchema,
} from '@coderog/contracts';
import { and, asc, desc, eq, ilike, inArray, isNull, lt, ne, or, sql } from 'drizzle-orm';
import type { z } from 'zod';
import { classes, courses, fees, tenantSettings } from '../../database/schema.js';
import type { ClientInfo } from '../../http/client-info.js';
import { ProblemException } from '../../http/problem.js';
import type { Auth } from '../access/index.js';
import { AuditService } from '../audit/index.js';
import { forbidden, reaches } from '../courses/index.js';
import { SiteService } from '../organization/index.js';
import { PlanReader } from '../plans/index.js';
import { currentTenant, TenantDb, type TenantTransaction } from '../tenancy/index.js';
import { Billing } from './billing.service.js';
import { actor, FinanceAccess } from './finance-access.js';

const unit = sql<string | null>`coalesce(${classes.orgUnitId}, ${courses.orgUnitId})`;
const firstOfMonth = (day: string) => `${day.slice(0, 7)}-01`;

/** What courses and classes cost. */
@Injectable()
export class FeesService {
  constructor(
    @Inject(TenantDb) private readonly db: TenantDb,
    @Inject(FinanceAccess) private readonly access: FinanceAccess,
    @Inject(SiteService) private readonly site: SiteService,
    @Inject(Billing) private readonly billing: Billing,
    @Inject(PlanReader) private readonly plans: PlanReader,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  /** Courses and classes for which I may set a fee, with the currency of their place. */
  async billable(auth: Auth, { search }: BillableQuery): Promise<BillableList> {
    return this.db.run(async (tx) => {
      const mine = this.access.inPlaces(auth, courses.orgUnitId, 'finance.manage');
      const myClasses = this.access.inPlaces(auth, unit, 'finance.manage');
      const rows = await tx
        .select()
        .from(courses)
        .where(
          and(
            ne(courses.status, 'archived'),
            search ? ilike(courses.title, `%${search.replace(/[\\%_]/g, '\\$&')}%`) : undefined,
            mine &&
              or(
                mine,
                sql`EXISTS (SELECT 1 FROM ${classes} WHERE ${classes.courseId} = ${courses}.id
                  AND ${classes.status} = 'active' AND ${myClasses})`,
              ),
          ),
        )
        .orderBy(asc(courses.title), asc(courses.id))
        .limit(20);
      const groups = await tx
        .select({ row: classes })
        .from(classes)
        .innerJoin(courses, eq(courses.id, classes.courseId))
        .where(
          and(
            inArray(
              classes.courseId,
              rows.map(({ id }) => id),
            ),
            eq(classes.status, 'active'),
            myClasses,
          ),
        )
        .orderBy(asc(classes.name), asc(classes.id));
      const currency = await this.currencies(tx);
      return {
        items: rows.map((course) => ({
          id: course.id,
          title: course.title,
          currency: currency(course.orgUnitId),
          wholeCourse: reaches(auth, 'finance.manage', course.orgUnitId),
          classes: groups
            .filter(({ row }) => row.courseId === course.id)
            .map(({ row }) => ({
              id: row.id,
              name: row.name,
              currency: currency(row.orgUnitId ?? course.orgUnitId),
            })),
        })),
      };
    });
  }

  async list(auth: Auth, { courseId, cursor, limit }: FeeListQuery): Promise<FeeList> {
    const rows = await this.db.run((tx) =>
      this.query(tx)
        .where(
          and(
            this.access.inPlaces(auth, unit, 'finance.read'),
            courseId ? eq(fees.courseId, courseId) : undefined,
            cursor ? lt(fees.id, cursor) : undefined,
          ),
        )
        .orderBy(desc(fees.id))
        .limit(limit + 1),
    );
    const page = rows.slice(0, limit);
    return {
      items: page.map(toFee),
      nextCursor: rows.length > limit ? (page.at(-1)?.row.id ?? null) : null,
    };
  }

  /** Everyone it is for gets an invoice in the next moments. */
  async create(auth: Auth, input: z.output<typeof newFeeSchema>, client: ClientInfo): Promise<Fee> {
    return this.db.run(async (tx) => {
      const [place] = await tx
        .select({ course: courses, group: classes })
        .from(courses)
        .leftJoin(
          classes,
          and(
            eq(classes.courseId, courses.id),
            input.classId ? eq(classes.id, input.classId) : sql`false`,
          ),
        )
        .where(eq(courses.id, input.courseId));
      if (!place) throw new ProblemException(404, 'course_not_found', 'This course does not exist');
      if (input.classId && !place.group) {
        throw new ProblemException(422, 'class_not_in_course', 'The class is of another course');
      }
      const orgUnitId = place.group?.orgUnitId ?? place.course.orgUnitId;
      if (!reaches(auth, 'finance.manage', orgUnitId)) throw forbidden();
      await this.plans.requireFeature(tx, 'finance');
      const monthly = input.schedule === 'monthly';
      const values = {
        ...input,
        startsOn: monthly ? firstOfMonth(input.startsOn) : input.startsOn,
        endsOn: monthly && input.endsOn ? firstOfMonth(input.endsOn) : null,
      };
      if (values.endsOn && values.endsOn < values.startsOn) throw datesOutOfOrder();
      const [row] = await tx
        .insert(fees)
        .values({ tenantId: currentTenant().id, ...values })
        .returning();
      await this.audit.record(tx, client, {
        action: 'fee.created',
        actor: actor(auth),
        target: { id: row!.id, name: row!.name },
        details: { course: place.course.title, amount: row!.amount, currency: row!.currency },
      });
      await this.billing.start(tx);
      return this.read(tx, row!.id);
    });
  }

  /** Invoices that were sent stay as they are. */
  async update(
    auth: Auth,
    id: string,
    input: z.output<typeof feeUpdateSchema>,
    client: ClientInfo,
  ): Promise<Fee> {
    return this.db.run(async (tx) => {
      const [found] = await tx
        .select({ row: fees, orgUnitId: unit })
        .from(fees)
        .innerJoin(courses, eq(courses.id, fees.courseId))
        .leftJoin(classes, eq(classes.id, fees.classId))
        .where(eq(fees.id, id))
        .for('update', { of: fees });
      if (!found || !reaches(auth, 'finance.read', found.orgUnitId)) throw feeNotFound();
      if (!reaches(auth, 'finance.manage', found.orgUnitId)) throw forbidden();
      const { row } = found;
      const changes = { ...input };
      if (changes.endsOn !== undefined) {
        changes.endsOn =
          row.schedule === 'monthly' && changes.endsOn ? firstOfMonth(changes.endsOn) : null;
        if (changes.endsOn && changes.endsOn < row.startsOn) throw datesOutOfOrder();
      }
      const changed = (Object.keys(changes) as (keyof typeof changes)[]).filter(
        (key) => changes[key] !== undefined && changes[key] !== row[key],
      );
      if (changed.length > 0) {
        await tx.update(fees).set(changes).where(eq(fees.id, id));
        await this.audit.record(tx, client, {
          action: 'fee.updated',
          actor: actor(auth),
          target: { id, name: changes.name ?? row.name },
          details: {
            fields: changed,
            ...(changed.includes('amount') && { from: row.amount, to: changes.amount }),
          },
        });
        await this.billing.start(tx);
      }
      return this.read(tx, id);
    });
  }

  /** What it costs to join one of the open courses. */
  async ofOpenCourses(): Promise<CourseFeeList> {
    const rows = await this.db.run((tx) =>
      this.query(tx)
        .where(
          and(
            fees.active,
            isNull(fees.classId),
            eq(courses.status, 'published'),
            courses.listed,
            courses.selfEnroll,
            or(isNull(fees.endsOn), sql`${fees.endsOn} >= date_trunc('month', current_date)::date`),
          ),
        )
        .orderBy(asc(fees.courseId), asc(fees.id)),
    );
    return {
      items: rows.map(({ row }) => ({
        id: row.id,
        name: row.name,
        courseId: row.courseId,
        schedule: row.schedule,
        amount: row.amount,
        currency: row.currency,
        taxRate: row.taxRate,
      })),
    };
  }

  /** The currency of a place: its own or that of the nearest place above it. */
  async currencies(tx: TenantTransaction): Promise<(orgUnitId: string | null) => string> {
    const branches = await this.site.listBranches();
    const [settings] = await tx.select({ currency: tenantSettings.currency }).from(tenantSettings);
    return (id) => branches.find((branch) => branch.id === id)?.currency ?? settings!.currency;
  }

  private query(tx: TenantTransaction) {
    return tx
      .select({ row: fees, courseTitle: courses.title, className: classes.name })
      .from(fees)
      .innerJoin(courses, eq(courses.id, fees.courseId))
      .leftJoin(classes, eq(classes.id, fees.classId));
  }

  private async read(tx: TenantTransaction, id: string): Promise<Fee> {
    const [found] = await this.query(tx).where(eq(fees.id, id));
    return toFee(found!);
  }
}

function toFee({
  row,
  courseTitle,
  className,
}: {
  row: typeof fees.$inferSelect;
  courseTitle: string;
  className: string | null;
}): Fee {
  return {
    id: row.id,
    name: row.name,
    courseId: row.courseId,
    courseTitle,
    classId: row.classId,
    className,
    schedule: row.schedule,
    amount: row.amount,
    currency: row.currency,
    dueDays: row.dueDays,
    taxRate: row.taxRate,
    startsOn: row.startsOn,
    endsOn: row.endsOn,
    active: row.active,
    lessonLock: row.lessonLock,
  };
}

const feeNotFound = () => new ProblemException(404, 'fee_not_found', 'This fee does not exist');
const datesOutOfOrder = () =>
  new ProblemException(422, 'dates_out_of_order', 'The last day is before the first');
