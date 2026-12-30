import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import type {
  AssessmentDetail,
  AssessmentList,
  AssessmentListQuery,
  AssessmentUpdate,
  NewAssessment,
} from '@coderog/contracts';
import { and, desc, eq, exists, lt, sql } from 'drizzle-orm';
import {
  assessmentExceptions,
  assessments,
  classes,
  courses,
  submissions,
} from '../../database/schema.js';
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
import { type Paper, Papers, type SectionRow } from './papers.js';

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
        refuseUnlessReady(await this.papers.read(tx, id));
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
        await moveEnds(tx, id);
      }
      if (row.penaltyPercent !== old.penaltyPercent) {
        // Servers keep the paper in memory, with what a wrong answer costs.
        await tx
          .update(assessments)
          .set({ paperVersion: sql`${assessments.paperVersion} + 1` })
          .where(eq(assessments.id, id));
        await this.papers.markAgain(tx, id);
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
      mode: row.mode,
      accessCode: row.accessCode,
      oneAtATime: row.oneAtATime,
      watch: row.watch,
      gradeFrom: row.gradeFrom,
      passPercent: row.passPercent,
      penaltyPercent: row.penaltyPercent,
      files: await this.files.list(tx, 'assessment', id),
      sections: paper.sections.map(toSection),
      questions: paper.questions.map((question) => ({
        id: question.id,
        question: toInput(question),
        sectionId: question.sectionId,
        cancelled: question.cancelled,
      })),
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

export const toSection = ({ id, title, body, draw, pointsEach, penaltyPercent }: SectionRow) => ({
  id,
  title,
  body,
  draw,
  pointsEach,
  penaltyPercent,
});

/** Whoever is working on a quiz can get more time by new rules, and never less. */
export async function moveEnds(tx: TenantTransaction, assessmentId: string): Promise<void> {
  await tx.execute(sql`
    UPDATE ${submissions} s
    SET ends_at = CASE WHEN n.ends_at IS NULL THEN NULL ELSE greatest(s.ends_at, n.ends_at) END
    FROM (
      SELECT o.id, least(coalesce(e.due_at, a.due_at), o.started_at
          + coalesce(e.time_limit_minutes, a.time_limit_minutes) * interval '1 minute') AS ends_at
      FROM ${submissions} o JOIN ${assessments} a ON a.id = o.assessment_id
      LEFT JOIN ${assessmentExceptions} e ON e.assessment_id = a.id AND e.user_id = o.user_id
      WHERE a.id = ${assessmentId} AND a.kind = 'quiz' AND o.status = 'active'
    ) n WHERE s.id = n.id`);
}

/** What must be true of a quiz that students can see. */
export function refuseUnlessReady({ sections, questions }: Paper): void {
  if (questions.length === 0) {
    throw new ProblemException(422, 'no_questions', 'Add a question first');
  }
  const total = (id: string) => questions.filter(({ sectionId }) => sectionId === id).length;
  if (sections.some(({ id, draw }) => draw !== null && draw > total(id))) {
    throw new ProblemException(
      422,
      'section_too_small',
      'A section has fewer questions than each student should get',
    );
  }
}
