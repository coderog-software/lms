import { Inject, Injectable } from '@nestjs/common';
import type { Permission } from '@coderog/contracts';
import { and, asc, eq, inArray, or, type SQL, sql } from 'drizzle-orm';
import type { AnyPgColumn } from 'drizzle-orm/pg-core';
import {
  guardianships,
  invoices,
  payments,
  roleAssignments,
  users,
} from '../../database/schema.js';
import { dayIn } from '../../dates.js';
import { ProblemException } from '../../http/problem.js';
import type { Auth } from '../access/index.js';
import { CourseAccess, forbidden, reaches } from '../courses/index.js';
import { OrganizationReader } from '../organization/index.js';
import type { TenantTransaction } from '../tenancy/index.js';

export type InvoiceRow = typeof invoices.$inferSelect;
export type PaymentRow = typeof payments.$inferSelect;
const HOURS = { from: 9, to: 18 };
type FinancePermission = Extract<Permission, 'finance.read' | 'finance.manage'>;

/**
 * Who may see which money. Staff reach the invoices and payments of their places. Students reach
 * their own, and guardians those of their children. Everyone else is told that there is nothing.
 */
@Injectable()
export class FinanceAccess {
  constructor(
    @Inject(CourseAccess) private readonly courses: CourseAccess,
    @Inject(OrganizationReader) private readonly organization: OrganizationReader,
  ) {}

  /** Rows of the places that I reach. Undefined means all. */
  inPlaces(auth: Auth, column: AnyPgColumn | SQL, permission: FinancePermission): SQL | undefined {
    const reach = auth.access.where(permission);
    if (reach === 'all') return undefined;
    return reach.size > 0 ? inArray(column as AnyPgColumn, [...reach]) : sql`false`;
  }

  /** Rows of myself and of my children. */
  mine(auth: Auth, studentId: AnyPgColumn): SQL {
    return or(
      eq(studentId, auth.userId),
      sql`EXISTS (SELECT 1 FROM ${guardianships} WHERE ${guardianships.studentId} = ${studentId}
        AND ${guardianships.guardianId} = ${auth.userId})`,
    )!;
  }

  /** An invoice for the office. */
  async invoice(
    tx: TenantTransaction,
    auth: Auth,
    id: string,
    permission: FinancePermission,
    lock = false,
  ): Promise<InvoiceRow> {
    const query = tx.select().from(invoices).where(eq(invoices.id, id));
    const [row] = await (lock ? query.for('update') : query);
    if (!row || !reaches(auth, 'finance.read', row.orgUnitId)) throw invoiceNotFound();
    if (!reaches(auth, permission, row.orgUnitId)) throw forbidden();
    return row;
  }

  async myInvoice(
    tx: TenantTransaction,
    auth: Auth,
    id: string,
    lock = false,
  ): Promise<InvoiceRow> {
    const query = tx
      .select()
      .from(invoices)
      .where(and(eq(invoices.id, id), this.mine(auth, invoices.studentId)));
    const [row] = await (lock ? query.for('update') : query);
    if (!row) throw invoiceNotFound();
    return row;
  }

  async payment(
    tx: TenantTransaction,
    auth: Auth,
    id: string,
    permission: FinancePermission,
    lock = false,
  ): Promise<PaymentRow> {
    const query = tx.select().from(payments).where(eq(payments.id, id));
    const [row] = await (lock ? query.for('update') : query);
    if (!row || !reaches(auth, 'finance.read', row.orgUnitId)) throw paymentNotFound();
    if (!reaches(auth, permission, row.orgUnitId)) throw forbidden();
    return row;
  }

  async myPayment(tx: TenantTransaction, auth: Auth, id: string): Promise<PaymentRow> {
    const [row] = await tx
      .select()
      .from(payments)
      .where(and(eq(payments.id, id), this.mine(auth, payments.studentId)));
    if (!row) throw paymentNotFound();
    return row;
  }

  /** Students in my places. */
  students(auth: Auth, permission: FinancePermission): SQL {
    return and(
      sql`EXISTS (SELECT 1 FROM ${roleAssignments}
        WHERE ${roleAssignments.userId} = ${users}.id AND ${roleAssignments.preset} = 'student')`,
      this.courses.peopleInReach(auth, permission),
    )!;
  }

  /** A student in my places, with the place that an invoice of mine would belong to. */
  async student(
    tx: TenantTransaction,
    auth: Auth,
    id: string,
    permission: FinancePermission,
  ): Promise<{ id: string; displayName: string; orgUnitId: string | null }> {
    const places = await tx
      .select({
        id: users.id,
        displayName: users.displayName,
        orgUnitId: roleAssignments.orgUnitId,
      })
      .from(users)
      .innerJoin(roleAssignments, eq(roleAssignments.userId, users.id))
      .where(and(eq(users.id, id), eq(roleAssignments.preset, 'student')))
      .orderBy(asc(roleAssignments.orgUnitId));
    if (!places.some(({ orgUnitId }) => reaches(auth, 'finance.read', orgUnitId))) {
      throw new ProblemException(404, 'user_not_found', 'This person does not exist');
    }
    const place = places.find(({ orgUnitId }) => reaches(auth, permission, orgUnitId));
    if (!place) throw forbidden();
    return place;
  }

  /** Nobody hears about money at night. */
  async isDaytime(tx: TenantTransaction): Promise<boolean> {
    const timeZone = await this.organization.timeZone(tx, null);
    const hour = Number(
      new Intl.DateTimeFormat('en', { timeZone, hour: 'numeric', hourCycle: 'h23' }).format(),
    );
    return hour >= HOURS.from && hour < HOURS.to;
  }

  /** The date in the organization. */
  async today(tx: TenantTransaction): Promise<string> {
    return dayIn(await this.organization.timeZone(tx, null));
  }
}

export const invoiceNumber = ({ prefix, number }: { prefix: string; number: number }): string =>
  `${prefix}${String(number).padStart(5, '0')}`;
export const receiptNumber = (number: number): string => `R-${String(number).padStart(5, '0')}`;

export const actor = (auth: Auth) => ({ id: auth.userId, name: auth.displayName });
export const invoiceNotFound = () =>
  new ProblemException(404, 'invoice_not_found', 'This invoice does not exist');
export const paymentNotFound = () =>
  new ProblemException(404, 'payment_not_found', 'This payment does not exist');
