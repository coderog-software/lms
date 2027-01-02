import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import { type FileUpload, type NewFile } from '@coderog/contracts';
import { and, eq, exists, lt, sql } from 'drizzle-orm';
import { courses, files, questions, submissions } from '../../database/schema.js';
import { ProblemException } from '../../http/problem.js';
import type { Auth } from '../access/index.js';
import { type FileRules, FileService } from '../files/index.js';
import { TenantDb, type TenantTransaction } from '../tenancy/index.js';
import { AssessmentAccess } from './assessment-access.js';

/**
 * Pictures of questions. They belong to the course, so that the bank and all quizzes that got a copy
 * of a question can show the same one.
 */
@Injectable()
export class Pictures implements OnModuleInit, FileRules {
  constructor(
    @Inject(TenantDb) private readonly db: TenantDb,
    @Inject(AssessmentAccess) private readonly access: AssessmentAccess,
    @Inject(FileService) private readonly files: FileService,
  ) {}

  onModuleInit(): void {
    this.files.register('course', this);
  }

  async start(auth: Auth, courseId: string, input: NewFile): Promise<FileUpload> {
    if (!/\.(png|jpe?g|gif|webp)$/i.test(input.name)) {
      throw new ProblemException(422, 'not_a_picture', 'Only pictures can be shown in a question');
    }
    await this.db.run(async (tx) => {
      await this.write(tx, auth, courseId);
      // Those that no question shows any more, or never did.
      const unused = await tx
        .select({ id: files.id })
        .from(files)
        .where(
          and(
            eq(files.courseId, courseId),
            lt(files.createdAt, sql`now() - interval '1 day'`),
            sql`NOT EXISTS (SELECT 1 FROM ${questions} WHERE ${questions.pictureId} = ${files}.id)`,
          ),
        )
        .limit(100)
        .for('update', { skipLocked: true });
      await this.files.remove(
        tx,
        unused.map(({ id }) => id),
      );
    });
    return this.files.start(auth, 'course', courseId, input);
  }

  /** Students see a picture once they have started a quiz with it. */
  async read(tx: TenantTransaction, auth: Auth, courseId: string, fileId: string): Promise<void> {
    if (await this.access.runsIn(tx, auth, courseId)) return;
    const [mine] = await tx
      .select({ assessmentId: questions.assessmentId })
      .from(questions)
      .where(
        and(
          eq(questions.pictureId, fileId),
          exists(
            tx
              .select({ one: sql`1` })
              .from(submissions)
              .where(
                and(
                  eq(submissions.assessmentId, questions.assessmentId),
                  eq(submissions.userId, auth.userId),
                  sql`(${submissions.questionIds} IS NULL
                    OR ${questions.id} = ANY (${submissions.questionIds}))`,
                ),
              ),
          ),
        ),
      )
      .limit(1);
    if (!mine) throw pictureNotFound();
    await this.access.forStudent(tx, auth, mine.assessmentId!);
  }

  async write(tx: TenantTransaction, auth: Auth, courseId: string): Promise<void> {
    // Says whether the course is hidden from me, or only not mine to change.
    if (!(await this.access.runsIn(tx, auth, courseId))) {
      await this.access.place(tx, auth, { courseId, classId: null });
    }
    await tx
      .select({ id: courses.id })
      .from(courses)
      .where(eq(courses.id, courseId))
      .for('key share');
  }
}

const pictureNotFound = () =>
  new ProblemException(404, 'file_not_found', 'This file does not exist');
