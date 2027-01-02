import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import { share } from '@coderog/contracts';
import { and, asc, eq, gte, inArray, isNull, lte, ne, or, sql } from 'drizzle-orm';
import { addDays } from '../../dates.js';
import {
  classes,
  classStudents,
  courses,
  enrollments,
  fees,
  invoiceLines,
  invoices,
  roleAssignments,
  scholarships,
  users,
} from '../../database/schema.js';
import { Events } from '../events/index.js';
import { JobQueue, Worker } from '../jobs/index.js';
import { Messages } from '../messages/index.js';
import { currentTenant, TenantDb, type TenantTransaction } from '../tenancy/index.js';
import { FinanceAccess } from './finance-access.js';
import { FinanceMessages } from './finance-messages.js';
import { Ledger } from './ledger.js';

const BATCH = 500;

/**
 * Makes invoices from fees. Each run looks for invoices that should exist and do not, so it can run
 * at any time, twice, or after a break, and nobody is billed twice.
 */
@Injectable()
export class Billing implements OnModuleInit {
  constructor(
    @Inject(TenantDb) private readonly db: TenantDb,
    @Inject(FinanceAccess) private readonly access: FinanceAccess,
    @Inject(Ledger) private readonly ledger: Ledger,
    @Inject(Messages) private readonly messages: Messages,
    @Inject(FinanceMessages) private readonly reminders: FinanceMessages,
    @Inject(JobQueue) private readonly jobs: JobQueue,
    @Inject(Worker) private readonly worker: Worker,
    @Inject(Events) private readonly events: Events,
  ) {}

  onModuleInit(): void {
    this.worker.handle('finance.bill', async ({ userIds }) => {
      await this.run(userIds);
      if (userIds) return;
      await this.db.run((tx) => this.jobs.add(tx, 'finance.autopay', {}));
      await this.reminders.remind();
    });
  }

  /** From now on this organization is billed every hour, and once right away. */
  async start(tx: TenantTransaction): Promise<void> {
    await tx.execute(sql`SELECT start_billing()`);
    await this.jobs.add(tx, 'finance.bill', {});
  }

  /** Returns how many invoices were made. */
  async run(userIds?: string[]): Promise<number> {
    let total = 0;
    for (;;) {
      const made = await this.db.run((tx) => this.batch(tx, userIds));
      total += made;
      if (made < BATCH) return total;
    }
  }

  private async batch(tx: TenantTransaction, userIds?: string[]): Promise<number> {
    // One run at a time for each organization.
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${currentTenant().id}, 8))`);
    const today = await this.access.today(tx);
    const month = today.slice(0, 7);
    const period = sql<string>`CASE WHEN ${fees.schedule} = 'monthly' THEN ${month} ELSE '' END`;
    const day = sql`CASE WHEN ${fees.schedule} = 'monthly' THEN ${`${month}-01`}::date
      ELSE ${today}::date END`;
    const missing = await tx
      .select({
        fee: fees,
        period,
        courseTitle: courses.title,
        className: classes.name,
        studentId: users.id,
        // Where the student belongs when the course is for the whole organization.
        orgUnitId: sql<string | null>`coalesce(${classes.orgUnitId}, ${courses.orgUnitId},
          (SELECT ${roleAssignments.orgUnitId} FROM ${roleAssignments}
           WHERE ${roleAssignments.userId} = ${users.id} AND ${roleAssignments.preset} = 'student'
           ORDER BY ${roleAssignments.orgUnitId} LIMIT 1))`,
        scholarship: scholarships.percent,
      })
      .from(fees)
      .innerJoin(courses, eq(courses.id, fees.courseId))
      .leftJoin(classes, eq(classes.id, fees.classId))
      .innerJoin(
        enrollments,
        and(eq(enrollments.courseId, fees.courseId), eq(enrollments.status, 'active')),
      )
      .innerJoin(users, and(eq(users.id, enrollments.userId), ne(users.status, 'disabled')))
      .leftJoin(
        scholarships,
        and(
          eq(scholarships.studentId, users.id),
          or(isNull(scholarships.endsOn), gte(scholarships.endsOn, today)),
        ),
      )
      .where(
        and(
          fees.active,
          eq(courses.status, 'published'),
          lte(fees.startsOn, day),
          or(isNull(fees.endsOn), gte(fees.endsOn, day)),
          or(
            isNull(fees.classId),
            and(
              eq(classes.status, 'active'),
              sql`EXISTS (SELECT 1 FROM ${classStudents}
                WHERE ${classStudents.classId} = ${fees.classId}
                  AND ${classStudents.userId} = ${users.id})`,
            ),
          ),
          userIds ? inArray(users.id, userIds) : undefined,
          sql`NOT EXISTS (SELECT 1 FROM ${invoices} WHERE ${invoices.feeId} = ${fees.id}
            AND ${invoices.studentId} = ${users.id} AND ${invoices.period} = ${period})`,
        ),
      )
      .orderBy(asc(users.id), asc(fees.id))
      .limit(BATCH);
    if (missing.length === 0) return 0;

    const { first, settings } = await this.ledger.nextNumber(tx, 'lastInvoice', missing.length);
    const tenantId = currentTenant().id;
    const created = await tx
      .insert(invoices)
      .values(
        missing.map(({ fee, studentId, orgUnitId, scholarship, period }, index) => {
          const discount = scholarship ? share(fee.amount, scholarship) : 0;
          return {
            tenantId,
            prefix: settings.invoicePrefix,
            number: first + index,
            studentId,
            orgUnitId,
            feeId: fee.id,
            courseId: fee.courseId,
            period,
            currency: fee.currency,
            subtotal: fee.amount,
            discount,
            taxName: fee.taxRate > 0 ? settings.taxName : '',
            taxRate: fee.taxRate,
            tax: share(fee.amount - discount, fee.taxRate),
            issuedOn: today,
            dueOn: addDays(today, fee.dueDays),
          };
        }),
      )
      .returning({ id: invoices.id, number: invoices.number, studentId: invoices.studentId });
    const idOf = new Map(created.map(({ id, number }) => [number, id]));
    await tx.insert(invoiceLines).values(
      missing.map(({ fee, courseTitle, className, period }, index) => ({
        tenantId,
        invoiceId: idOf.get(first + index)!,
        position: 0,
        text: [fee.name, courseTitle, className, period].filter(Boolean).join(' · '),
        quantity: 1,
        unitAmount: fee.amount,
      })),
    );
    await this.messages.notify(
      tx,
      'invoice',
      created.map(({ id }) => id),
    );
    await this.events.emit(
      tx,
      'invoice.created',
      created.map(({ id, studentId }) => ({ invoiceId: id, studentId })),
    );
    return missing.length;
  }
}
