import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import type {
  AssessmentDetail,
  AssessmentList,
  AssessmentListQuery,
  AssessmentUpdate,
  NewAssessment,
} from '@coderog/contracts';
import { and, desc, eq, exists, lt, sql } from 'drizzle-orm';
import { assessments, classes, courses, submissions } from '../../database/schema.js';
import type { ClientInfo } from '../../http/client-info.js';
import { ProblemException } from '../../http/problem.js';
import type { Auth } from '../access/index.js';
import { AuditService } from '../audit/index.js';
import { Events } from '../events/index.js';
import { type FileRules, FileService } from '../files/index.js';
import { PlanReader } from '../plans/index.js';
import { currentTenant, TenantDb, type TenantTransaction } from '../tenancy/index.js';
import { AssessmentAccess, assessmentNotFound, type AssessmentRow } from './assessment-access.js';
import { hasOpened } from './clock.js';
import { toInput } from './marking.js';
import { Papers } from './papers.js';

const toMark = sql<number>`(SELECT count(*)::int FROM ${submissions}
  WHERE ${submissions.assessmentId} = ${assessments}.id AND ${submissions.status} = 'submitted')`;

/** Assignments, quizzes and exams, for the people who run them. */
@Injectable()
export class AssessmentsService implements OnModuleInit, FileRules {
  constructor(
    @Inject(TenantDb) private readonly db: TenantDb,
    @Inject(AssessmentAccess) private readonly access: AssessmentAccess,
    @Inject(Papers) private readonly papers: Papers,
    @Inject(FileService) private readonly files: FileService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(PlanReader) private readonly plans: PlanReader,
    @Inject(Events) private readonly events: Events,
  ) {}

  onModuleInit(): void {
    this.files.register('assessment', this);
  }

  /** Students can open the files once the work has opened. */
  async read(tx: TenantTransaction, auth: Auth, id: string): Promise<void> {
    try {
      await this.access.forStaff(tx, auth, id);
    } catch (error) {
      if (!(error instanceof ProblemException)) throw error;
      const { row } = await this.access.forStudent(tx, auth, id);
      if (!hasOpened(row, new Date())) throw assessmentNotFound();
    }
  }

  async write(tx: TenantTransaction, auth: Auth, id: string): Promise<void> {
    await this.access.forStaff(tx, auth, id, 'key share');
  }

  async list(
    auth: Auth,
    { courseId, classId, toMark: onlyToMark, cursor, limit }: AssessmentListQuery,
  ): Promise<AssessmentList> {
    return this.db.run(async (tx) => {
      const mine = and(
        this.access.runs(auth),
        courseId ? eq(assessments.courseId, courseId) : undefined,
        classId ? eq(assessments.classId, classId) : undefined,
      );
      await this.papers.settle(
        tx,
        exists(
          tx
            .select({ one: sql`1` })
            .from(assessments)
            .innerJoin(courses, eq(courses.id, assessments.courseId))
            .leftJoin(classes, eq(classes.id, assessments.classId))
            .where(and(eq(assessments.id, submissions.assessmentId), mine)),
        ),
      );
      const rows = await this.summaries(tx)
        .where(
          and(
            mine,
            onlyToMark
              ? sql`EXISTS (SELECT 1 FROM ${submissions} WHERE ${submissions.assessmentId}
                  = ${assessments}.id AND ${submissions.status} = 'submitted')`
              : undefined,
            cursor ? lt(assessments.id, cursor) : undefined,
          ),
        )
        .orderBy(desc(assessments.id))
        .limit(limit + 1);
      const page = rows.slice(0, limit);
      return {
        items: page.map(toSummary),
        nextCursor: rows.length > limit ? (page.at(-1)?.row.id ?? null) : null,
      };
    });
  }

  async create(auth: Auth, input: NewAssessment, client: ClientInfo): Promise<AssessmentDetail> {
    return this.db.run(async (tx) => {
      await this.access.place(tx, auth, input);
      await this.plans.requireFeature(tx, 'assessments');
      const [row] = await tx
        .insert(assessments)
        .values({
          tenantId: currentTenant().id,
          ...input,
          maxPoints: input.kind === 'assignment' ? 100 : 0,
        })
        .returning();
      await this.record(tx, auth, client, 'assessment.created', row!);
      return this.detail(tx, auth, row!.id);
    });
  }

  async get(auth: Auth, id: string): Promise<AssessmentDetail> {
    return this.db.run(async (tx) => {
      await this.access.forStaff(tx, auth, id);
      return this.detail(tx, auth, id);
    });
  }

  async update(
    auth: Auth,
    id: string,
    input: AssessmentUpdate,
    client: ClientInfo,
  ): Promise<AssessmentDetail> {
    return this.db.run(async (tx) => {
      const old = await this.access.forStaff(tx, auth, id, 'update');
      const { opensAt, dueAt, maxPoints, ...rest } = input;
      const changes = {
        ...rest,
        ...(opensAt !== undefined && { opensAt: opensAt ? new Date(opensAt) : null }),
        ...(dueAt !== undefined && { dueAt: dueAt ? new Date(dueAt) : null }),
        // The points of a quiz are the sum of its questions.
        ...(maxPoints !== undefined && old.kind === 'assignment' && { maxPoints }),
      };
      const row = { ...old, ...changes };
      if (row.opensAt && row.dueAt && row.opensAt >= row.dueAt) {
        throw new ProblemException(422, 'closes_before_opening', 'It must close after it opens');
      }
      if (row.kind === 'quiz' && row.showResults === 'after_due' && !row.dueAt) {
        throw new ProblemException(422, 'due_required', 'Set when it closes, to show results then');
      }
      if (row.published && !old.published && row.kind === 'quiz') {
        if ((await this.papers.read(tx, id)).length === 0) {
          throw new ProblemException(422, 'no_questions', 'Add a question first');
        }
      }
      if (!row.published && old.published) await this.refuseIfStarted(tx, id);
      if (row.maxPoints < old.maxPoints) {
        const [above] = await tx
          .select({ id: submissions.id })
          .from(submissions)
          .where(
            and(
              eq(submissions.assessmentId, id),
              sql`${submissions.points} > ${row.maxPoints}::numeric`,
            ),
          )
          .limit(1);
        if (above) throw tooManyPoints();
      }
      await tx
        .update(assessments)
        .set({ ...changes, updatedAt: new Date() })
        .where(eq(assessments.id, id));
      if (
        row.kind === 'quiz' &&
        (row.dueAt?.getTime() !== old.dueAt?.getTime() ||
          row.timeLimitMinutes !== old.timeLimitMinutes)
      ) {
        // Whoever is working on it can get more time by this, and never less.
        const end = sql`least(s.started_at + a.time_limit_minutes * interval '1 minute', a.due_at)`;
        await tx.execute(sql`
          UPDATE ${submissions} s
          SET ends_at = CASE WHEN ${end} IS NULL THEN NULL ELSE greatest(s.ends_at, ${end}) END
          FROM ${assessments} a
          WHERE a.id = ${id} AND s.assessment_id = a.id AND s.status = 'active'`);
      }
      await this.record(tx, auth, client, 'assessment.updated', row, {
        fields: Object.keys(input),
      });
      if (row.published && !old.published) {
        await this.events.emit(tx, 'assessment.published', [
          { assessmentId: id, courseId: row.courseId, classId: row.classId },
        ]);
      }
      return this.detail(tx, auth, id);
    });
  }

  /** Only when nobody has started. */
  async delete(auth: Auth, id: string, client: ClientInfo): Promise<void> {
    await this.db.run(async (tx) => {
      const row = await this.access.forStaff(tx, auth, id, 'update');
      await this.refuseIfStarted(tx, id);
      await this.files.deleteOf(tx, 'assessment', [id]);
      await tx.delete(assessments).where(eq(assessments.id, id));
      await this.record(tx, auth, client, 'assessment.deleted', row);
    });
  }

  async detail(tx: TenantTransaction, auth: Auth, id: string): Promise<AssessmentDetail> {
    const [found] = await this.summaries(tx).where(eq(assessments.id, id));
    const { row } = found!;
    const paper = await this.papers.read(tx, id);
    return {
      ...toSummary(found!),
      body: row.body,
      acceptLate: row.acceptLate,
      timeLimitMinutes: row.timeLimitMinutes,
      maxAttempts: row.maxAttempts,
      shuffle: row.shuffle,
      showResults: row.showResults,
      showAnswers: row.showAnswers,
      files: await this.files.list(tx, 'assessment', id),
      questions: paper.map((question) => ({ id: question.id, question: toInput(question) })),
      started: await isStarted(tx, id),
      canUseBank: await this.access.editsCourse(tx, auth, row.courseId),
    };
  }

  private summaries(tx: TenantTransaction) {
    return tx
      .select({ row: assessments, courseTitle: courses.title, className: classes.name, toMark })
      .from(assessments)
      .innerJoin(courses, eq(courses.id, assessments.courseId))
      .leftJoin(classes, eq(classes.id, assessments.classId));
  }

  private async refuseIfStarted(tx: TenantTransaction, id: string): Promise<void> {
    if (await isStarted(tx, id)) {
      throw new ProblemException(409, 'assessment_in_use', 'Students have started already');
    }
  }

  private record(
    tx: TenantTransaction,
    auth: Auth,
    client: ClientInfo,
    action: 'assessment.created' | 'assessment.updated' | 'assessment.deleted',
    row: AssessmentRow,
    details: Record<string, unknown> = {},
  ): Promise<void> {
    return this.audit.record(tx, client, {
      action,
      actor: { id: auth.userId, name: auth.displayName },
      target: { id: row.id, name: row.title },
      details,
    });
  }
}

export const tooManyPoints = () =>
  new ProblemException(422, 'too_many_points', 'These are more points than it is worth');

export async function isStarted(tx: TenantTransaction, assessmentId: string): Promise<boolean> {
  const [one] = await tx
    .select({ id: submissions.id })
    .from(submissions)
    .where(eq(submissions.assessmentId, assessmentId))
    .limit(1);
  return one !== undefined;
}

const toSummary = ({
  row,
  ...rest
}: {
  row: AssessmentRow;
  courseTitle: string;
  className: string | null;
  toMark: number;
}) => ({
  id: row.id,
  courseId: row.courseId,
  classId: row.classId,
  kind: row.kind,
  title: row.title,
  published: row.published,
  opensAt: row.opensAt?.toISOString() ?? null,
  dueAt: row.dueAt?.toISOString() ?? null,
  maxPoints: row.maxPoints,
  ...rest,
});
