import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import {
  type CourseReport,
  type CourseReportQuery,
  isStaff,
  type NewTerm,
  type ReportCard,
  type ReportCardList,
  type ReportComment,
  type Term,
  type TermInput,
  type TermList,
  type TermStudentList,
  type TermStudentsQuery,
} from '@coderog/contracts';
import { and, asc, desc, eq, gt, inArray, lt, ne, type SQL, sql } from 'drizzle-orm';
import {
  classes,
  classStudents,
  courses,
  enrollments,
  orgUnits,
  reportCards,
  reportComments,
  roleAssignments,
  terms,
  users,
} from '../../database/schema.js';
import type { ClientInfo } from '../../http/client-info.js';
import { ProblemException } from '../../http/problem.js';
import type { Auth } from '../access/index.js';
import { AuditService } from '../audit/index.js';
import { ClassAccess } from '../classes/index.js';
import { CourseAccess, forbidden, matchesPerson, reaches } from '../courses/index.js';
import { Events } from '../events/index.js';
import { JobQueue, Worker } from '../jobs/index.js';
import { type Composer, Messages } from '../messages/index.js';
import { OrganizationReader } from '../organization/index.js';
import { currentTenant, TenantDb, type TenantTransaction } from '../tenancy/index.js';
import { Calculator, type TermRow } from './calculator.js';
import { below } from './places.js';

const BATCH = 100;

/** Terms, what teachers write about their students, and the report cards at the end. */
@Injectable()
export class TermsService implements OnModuleInit {
  constructor(
    @Inject(TenantDb) private readonly db: TenantDb,
    @Inject(Calculator) private readonly calculator: Calculator,
    @Inject(CourseAccess) private readonly courseAccess: CourseAccess,
    @Inject(ClassAccess) private readonly classAccess: ClassAccess,
    @Inject(OrganizationReader) private readonly organization: OrganizationReader,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(Messages) private readonly messages: Messages,
    @Inject(JobQueue) private readonly jobs: JobQueue,
    @Inject(Worker) private readonly worker: Worker,
    @Inject(Events) private readonly events: Events,
  ) {}

  onModuleInit(): void {
    this.worker.handle('reports.publish', ({ termId, run, after }) =>
      this.makeCards(termId, run, after),
    );
    this.messages.register('report_card', this.compose);
  }

  // --- Terms --------------------------------------------------------------------------

  /** Teachers see the terms of their places, because they write the comments. */
  async list(auth: Auth): Promise<TermList> {
    if (!isStaff(auth.info.assignments)) throw forbidden();
    return this.db.run(async (tx) => {
      const rows = await this.select(tx).orderBy(desc(terms.startsOn), desc(terms.id)).limit(200);
      const units = await this.organization.units(tx);
      const { presence } = auth.access;
      const concerns = (id: string) =>
        presence === 'all' || [...below(units, id)].some((place) => presence.has(place));
      return {
        items: rows
          .filter(({ row }) => row.orgUnitId === null || concerns(row.orgUnitId))
          .map((found) => toTerm(auth, found)),
      };
    });
  }

  async create(auth: Auth, input: NewTerm, client: ClientInfo): Promise<Term> {
    return this.db.run(async (tx) => {
      if (!reaches(auth, 'reports.manage', input.orgUnitId)) throw forbidden();
      if (input.orgUnitId) {
        const units = await this.organization.units(tx);
        if (!units.some(({ id }) => id === input.orgUnitId)) {
          throw new ProblemException(422, 'org_unit_not_found', 'This branch does not exist');
        }
      }
      const [row] = await tx
        .insert(terms)
        .values({ tenantId: currentTenant().id, ...input })
        .returning();
      await this.record(tx, auth, client, 'term.created', row!);
      return this.read(tx, auth, row!.id);
    });
  }

  async update(auth: Auth, id: string, input: TermInput, client: ClientInfo): Promise<Term> {
    return this.db.run(async (tx) => {
      const before = await this.manageable(tx, auth, id, true);
      if (before.status !== 'open') throw termPublished();
      const [row] = await tx.update(terms).set(input).where(eq(terms.id, id)).returning();
      await this.record(tx, auth, client, 'term.updated', row!);
      return this.read(tx, auth, id);
    });
  }

  /** With its comments and its old report cards. A published term has to be withdrawn first. */
  async delete(auth: Auth, id: string, client: ClientInfo): Promise<void> {
    await this.db.run(async (tx) => {
      const row = await this.manageable(tx, auth, id, true);
      if (row.status !== 'open') throw termPublished();
      await tx.delete(terms).where(eq(terms.id, id));
      await this.record(tx, auth, client, 'term.deleted', row);
    });
  }

  /** The worker makes the report cards. Families see them all at the same moment. */
  async publish(auth: Auth, id: string, client: ClientInfo): Promise<Term> {
    return this.db.run(async (tx) => {
      const row = await this.manageable(tx, auth, id, true);
      if (row.status !== 'open') throw termPublished();
      const run = row.run + 1;
      await tx.update(terms).set({ status: 'publishing', run }).where(eq(terms.id, id));
      await this.jobs.add(tx, 'reports.publish', { termId: id, run });
      await this.record(tx, auth, client, 'term.published', row);
      return this.read(tx, auth, id);
    });
  }

  /** Hides the report cards, to correct something and publish them again. */
  async withdraw(auth: Auth, id: string, client: ClientInfo): Promise<Term> {
    return this.db.run(async (tx) => {
      const row = await this.manageable(tx, auth, id, true);
      if (row.status !== 'open') {
        await tx.update(terms).set({ status: 'open', publishedAt: null }).where(eq(terms.id, id));
        await this.record(tx, auth, client, 'term.withdrawn', row);
      }
      return this.read(tx, auth, id);
    });
  }

  private async makeCards(termId: string, run: number, after?: string): Promise<void> {
    await this.db.run(async (tx) => {
      const [term] = await tx.select().from(terms).where(eq(terms.id, termId)).for('update');
      // Withdrawn or published again in the meantime.
      if (term?.status !== 'publishing' || term.run !== run) return;
      const people = await tx
        .select({ id: users.id })
        .from(users)
        .where(and(await this.studentsOf(tx, term), after ? gt(users.id, after) : undefined))
        .orderBy(asc(users.id))
        .limit(BATCH);
      const cards = await this.calculator.compute(
        tx,
        term,
        people.map(({ id }) => id),
      );
      if (cards.size > 0) {
        await tx
          .insert(reportCards)
          .values(
            [...cards].map(([studentId, content]) => ({
              tenantId: currentTenant().id,
              termId,
              studentId,
              run,
              content,
            })),
          )
          .onConflictDoUpdate({
            target: [reportCards.tenantId, reportCards.termId, reportCards.studentId],
            set: { run, content: sql`excluded.content` },
          });
      }
      if (people.length === BATCH) {
        await this.jobs.add(tx, 'reports.publish', { termId, run, after: people.at(-1)!.id });
        return;
      }
      await tx
        .delete(reportCards)
        .where(and(eq(reportCards.termId, termId), ne(reportCards.run, run)));
      await tx
        .update(terms)
        .set({ status: 'published', publishedAt: new Date() })
        .where(eq(terms.id, termId));
      const all = await tx
        .select({ id: reportCards.id })
        .from(reportCards)
        .where(eq(reportCards.termId, termId));
      await this.messages.notify(
        tx,
        'report_card',
        all.map(({ id }) => id),
      );
      await this.events.emit(tx, 'report_cards.published', [{ termId }]);
    });
  }

  private readonly compose: Composer = async (tx, ids) => {
    const rows = await tx
      .select({ card: reportCards, term: terms.title })
      .from(reportCards)
      .innerJoin(terms, eq(terms.id, reportCards.termId))
      .where(and(inArray(reportCards.id, ids), eq(terms.status, 'published')));
    const family = await this.messages.families(
      tx,
      rows.map(({ card }) => card.studentId),
    );
    return {
      notes: rows.flatMap(({ card, term }) =>
        family(card.studentId).map((userId) => ({
          about: card.id,
          userId,
          path: `/report-cards/${card.id}`,
          values: () => ({ student: card.content.studentName, term }),
        })),
      ),
    };
  };

  // --- Report cards -------------------------------------------------------------------

  /** Everyone who gets a report card in this term. Results only once they are published. */
  async students(
    auth: Auth,
    id: string,
    { search, cursor, limit }: TermStudentsQuery,
  ): Promise<TermStudentList> {
    return this.db.run(async (tx) => {
      const term = await this.manageable(tx, auth, id);
      const rows = await tx
        .select({
          id: users.id,
          displayName: users.displayName,
          content: reportCards.content,
        })
        .from(users)
        .leftJoin(
          reportCards,
          and(
            eq(reportCards.studentId, users.id),
            eq(reportCards.termId, id),
            term.status === 'published' ? undefined : sql`false`,
          ),
        )
        .where(
          and(
            term.status === 'published'
              ? sql`${reportCards.id} IS NOT NULL`
              : await this.studentsOf(tx, term),
            matchesPerson(search),
            cursor ? lt(users.id, cursor) : undefined,
          ),
        )
        .orderBy(desc(users.id))
        .limit(limit + 1);
      const page = rows.slice(0, limit);
      return {
        items: page.map(({ id, displayName, content }) => ({
          id,
          displayName,
          average: content?.average ?? null,
          grade: content?.grade ?? null,
        })),
        nextCursor: rows.length > limit ? (page.at(-1)?.id ?? null) : null,
      };
    });
  }

  /** The report card of one student: as published, or as it would be now. */
  async student(auth: Auth, id: string, studentId: string): Promise<ReportCard> {
    return this.db.run(async (tx) => {
      const term = await this.manageable(tx, auth, id);
      if (term.status === 'published') {
        const [card] = await tx
          .select()
          .from(reportCards)
          .where(and(eq(reportCards.termId, id), eq(reportCards.studentId, studentId)));
        if (!card) throw cardNotFound();
        return toCard(term, card.content, card.id);
      }
      const [student] = await tx
        .select({ id: users.id })
        .from(users)
        .where(and(eq(users.id, studentId), await this.studentsOf(tx, term)));
      const content = student && (await this.calculator.compute(tx, term, [studentId]));
      if (!content) throw cardNotFound();
      return toCard(term, content.get(studentId)!, null);
    });
  }

  /** My own, or those of a student whose guardian I am. */
  async mine(auth: Auth, studentId?: string): Promise<ReportCardList> {
    return this.db.run(async (tx) => {
      const student = await this.classAccess.student(tx, auth, studentId);
      const rows = await tx
        .select({ card: reportCards, term: terms })
        .from(reportCards)
        .innerJoin(terms, eq(terms.id, reportCards.termId))
        .where(and(eq(reportCards.studentId, student), eq(terms.status, 'published')))
        .orderBy(desc(terms.endsOn), desc(terms.id))
        .limit(100);
      return {
        items: rows.map(({ card, term }) => ({
          id: card.id,
          termTitle: term.title,
          publishedAt: term.publishedAt!.toISOString(),
          average: card.content.average,
          grade: card.content.grade,
        })),
      };
    });
  }

  async myCard(auth: Auth, id: string): Promise<ReportCard> {
    return this.db.run(async (tx) => {
      const [found] = await tx
        .select({ card: reportCards, term: terms })
        .from(reportCards)
        .innerJoin(terms, eq(terms.id, reportCards.termId))
        .where(and(eq(reportCards.id, id), eq(terms.status, 'published')));
      if (!found) throw cardNotFound();
      try {
        await this.classAccess.student(tx, auth, found.card.studentId);
      } catch (error) {
        if (error instanceof ProblemException) throw cardNotFound();
        throw error;
      }
      return toCard(found.term, found.card.content, found.card.id);
    });
  }

  // --- Comments of teachers -----------------------------------------------------------

  async courseReport(
    auth: Auth,
    termId: string,
    { courseId, classId, cursor, limit }: CourseReportQuery,
  ): Promise<CourseReport> {
    return this.db.run(async (tx) => {
      const term = await this.find(tx, termId);
      if (classId) {
        const { course } = await this.classAccess.forStaff(tx, auth, classId, 'run');
        if (course.id !== courseId) {
          throw new ProblemException(422, 'class_not_in_course', 'The class is of another course');
        }
      } else {
        await this.courseAccess.forStaff(tx, auth, courseId, 'edit');
      }
      const rows = await tx
        .select({ id: users.id, displayName: users.displayName })
        .from(users)
        .where(
          and(
            await this.studentsOf(tx, term),
            inCourse(courseId),
            classId ? inClass(classId) : undefined,
            cursor ? lt(users.id, cursor) : undefined,
          ),
        )
        .orderBy(desc(users.id))
        .limit(limit + 1);
      const page = rows.slice(0, limit);
      const contents = await this.calculator.compute(
        tx,
        term,
        page.map(({ id }) => id),
        courseId,
      );
      return {
        items: page.map((person) => {
          const course = contents.get(person.id)?.courses[0];
          return {
            ...person,
            percent: course?.percent ?? null,
            grade: course?.grade ?? null,
            attendance: course?.attendance ?? { present: 0, late: 0, absent: 0, excused: 0 },
            comment: course?.comment ?? '',
          };
        }),
        nextCursor: rows.length > limit ? (page.at(-1)?.id ?? null) : null,
      };
    });
  }

  async comment(
    auth: Auth,
    termId: string,
    { courseId, studentId, comment }: ReportComment,
  ): Promise<void> {
    await this.db.run(async (tx) => {
      // No publishing may start between this check and the change.
      const [term] = await tx.select().from(terms).where(eq(terms.id, termId)).for('share');
      if (!term) throw termNotFound();
      await this.mayComment(tx, auth, courseId, studentId);
      if (term.status !== 'open') throw termPublished();
      const [student] = await tx
        .select({ id: users.id })
        .from(users)
        .where(and(eq(users.id, studentId), await this.studentsOf(tx, term), inCourse(courseId)));
      if (!student) {
        throw new ProblemException(404, 'user_not_found', 'This person does not exist');
      }
      if (!comment) {
        await tx
          .delete(reportComments)
          .where(
            and(
              eq(reportComments.termId, termId),
              eq(reportComments.courseId, courseId),
              eq(reportComments.studentId, studentId),
            ),
          );
        return;
      }
      const values = { text: comment, authorId: auth.userId, updatedAt: new Date() };
      await tx
        .insert(reportComments)
        .values({ tenantId: currentTenant().id, termId, courseId, studentId, ...values })
        .onConflictDoUpdate({
          target: [
            reportComments.tenantId,
            reportComments.termId,
            reportComments.courseId,
            reportComments.studentId,
          ],
          set: values,
        });
    });
  }

  /** Whoever edits the course, or holds a class of it that this student is in. */
  private async mayComment(
    tx: TenantTransaction,
    auth: Auth,
    courseId: string,
    studentId: string,
  ): Promise<void> {
    if (!isStaff(auth.info.assignments)) throw forbidden();
    const [held] = await tx
      .select({ id: classes.id })
      .from(classes)
      .innerJoin(courses, eq(courses.id, classes.courseId))
      .innerJoin(classStudents, eq(classStudents.classId, classes.id))
      .where(
        and(
          eq(classes.courseId, courseId),
          eq(classStudents.userId, studentId),
          this.classAccess.runs(auth),
        ),
      )
      .limit(1);
    if (!held) await this.courseAccess.forStaff(tx, auth, courseId, 'edit');
  }

  // --- Helpers ------------------------------------------------------------------------

  /** Active students of the term's place who attend a course. */
  private async studentsOf(tx: TenantTransaction, { orgUnitId }: TermRow): Promise<SQL> {
    const places = orgUnitId && below(await this.organization.units(tx), orgUnitId);
    return and(
      eq(users.status, 'active'),
      sql`EXISTS (SELECT 1 FROM ${roleAssignments}
        WHERE ${roleAssignments.userId} = ${users}.id AND ${roleAssignments.preset} = 'student'
          ${places ? sql`AND ${inArray(roleAssignments.orgUnitId, [...places])}` : sql``})`,
      sql`EXISTS (SELECT 1 FROM ${enrollments} JOIN ${courses}
        ON ${courses.id} = ${enrollments.courseId}
        WHERE ${enrollments.userId} = ${users}.id AND ${enrollments.status} = 'active'
          AND ${courses.status} <> 'draft')`,
    )!;
  }

  private select(tx: TenantTransaction) {
    return tx
      .select({ row: terms, orgUnitName: orgUnits.name })
      .from(terms)
      .leftJoin(orgUnits, eq(orgUnits.id, terms.orgUnitId));
  }

  private async read(tx: TenantTransaction, auth: Auth, id: string): Promise<Term> {
    const [found] = await this.select(tx).where(eq(terms.id, id));
    return toTerm(auth, found!);
  }

  private async find(tx: TenantTransaction, id: string, lock = false): Promise<TermRow> {
    const query = tx.select().from(terms).where(eq(terms.id, id));
    const [row] = await (lock ? query.for('update') : query);
    if (!row) throw termNotFound();
    return row;
  }

  /** A term of my places. Others do not exist for me. */
  private async manageable(
    tx: TenantTransaction,
    auth: Auth,
    id: string,
    lock = false,
  ): Promise<TermRow> {
    const row = await this.find(tx, id, lock);
    if (!reaches(auth, 'reports.manage', row.orgUnitId)) throw termNotFound();
    return row;
  }

  private record(
    tx: TenantTransaction,
    auth: Auth,
    client: ClientInfo,
    action: `term.${'created' | 'updated' | 'deleted' | 'published' | 'withdrawn'}`,
    { id, title }: TermRow,
  ): Promise<void> {
    return this.audit.record(tx, client, {
      action,
      actor: { id: auth.userId, name: auth.displayName },
      target: { id, name: title },
    });
  }
}

const inCourse = (courseId: string) =>
  sql`EXISTS (SELECT 1 FROM ${enrollments} WHERE ${enrollments.courseId} = ${courseId}
    AND ${enrollments.userId} = ${users}.id AND ${enrollments.status} = 'active')`;
const inClass = (classId: string) =>
  sql`EXISTS (SELECT 1 FROM ${classStudents} WHERE ${classStudents.classId} = ${classId}
    AND ${classStudents.userId} = ${users}.id)`;

const toTerm = (
  auth: Auth,
  { row, orgUnitName }: { row: TermRow; orgUnitName: string | null },
): Term => ({
  id: row.id,
  title: row.title,
  startsOn: row.startsOn,
  endsOn: row.endsOn,
  orgUnitId: row.orgUnitId,
  orgUnitName,
  status: row.status,
  publishedAt: row.publishedAt?.toISOString() ?? null,
  canManage: reaches(auth, 'reports.manage', row.orgUnitId),
});

const toCard = (term: TermRow, content: ReportCard['content'], id: string | null): ReportCard => ({
  id,
  term: {
    title: term.title,
    startsOn: term.startsOn,
    endsOn: term.endsOn,
    publishedAt: term.publishedAt?.toISOString() ?? null,
  },
  content,
});

const termNotFound = () => new ProblemException(404, 'term_not_found', 'This term does not exist');
const cardNotFound = () =>
  new ProblemException(404, 'report_card_not_found', 'This report card does not exist');
const termPublished = () =>
  new ProblemException(409, 'term_published', 'Withdraw the report cards of this term first');
