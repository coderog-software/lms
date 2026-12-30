import { Inject, Injectable } from '@nestjs/common';
import { type AssessmentDetail, MAX_QUIZ_SECTIONS, type SectionInput } from '@coderog/contracts';
import { eq, sql } from 'drizzle-orm';
import { questions, quizSections } from '../../database/schema.js';
import { ProblemException } from '../../http/problem.js';
import type { Auth } from '../access/index.js';
import { currentTenant, type TenantTransaction } from '../tenancy/index.js';
import { isStarted } from './assessments.service.js';
import { Papers } from './papers.js';
import { QuestionsService, quizStarted, sectionNotFound } from './questions.service.js';

/** The parts of a quiz. Each can give every student other questions. */
@Injectable()
export class SectionsService {
  constructor(
    @Inject(QuestionsService) private readonly questions: QuestionsService,
    @Inject(Papers) private readonly papers: Papers,
  ) {}

  async add(auth: Auth, assessmentId: string, input: SectionInput): Promise<AssessmentDetail> {
    return this.questions.changeSet(auth, assessmentId, async (tx, _quiz, { sections }) => {
      if (sections.length >= MAX_QUIZ_SECTIONS) {
        throw new ProblemException(409, 'too_many_sections', 'A quiz has at most 20 sections');
      }
      await tx.insert(quizSections).values({
        tenantId: currentTenant().id,
        assessmentId,
        position: Math.max(0, ...sections.map(({ position }) => position)) + 1,
        ...input,
      });
    });
  }

  /** Once students have started, the number of drawn questions is fixed. The rest can be corrected. */
  async update(
    auth: Auth,
    assessmentId: string,
    id: string,
    input: SectionInput,
  ): Promise<AssessmentDetail> {
    return this.questions.changeSet(
      auth,
      assessmentId,
      async (tx, _quiz, { sections }) => {
        const old = sections.find((section) => section.id === id);
        if (!old) throw sectionNotFound();
        if (input.draw !== old.draw && (await isStarted(tx, assessmentId))) throw quizStarted();
        await tx.update(quizSections).set(input).where(eq(quizSections.id, id));
        if (input.pointsEach !== null && input.pointsEach !== old.pointsEach) {
          await tx
            .update(questions)
            .set({ points: input.pointsEach })
            .where(eq(questions.sectionId, id));
        } else if (input.penaltyPercent === old.penaltyPercent) return;
        await this.markAgain(tx, assessmentId, id);
      },
      true,
    );
  }

  /** Its questions stay in the quiz. */
  async delete(auth: Auth, assessmentId: string, id: string): Promise<AssessmentDetail> {
    return this.questions.changeSet(auth, assessmentId, async (tx, _quiz, { sections }) => {
      if (!sections.some((section) => section.id === id)) throw sectionNotFound();
      await tx.delete(quizSections).where(eq(quizSections.id, id));
    });
  }

  async reorder(auth: Auth, assessmentId: string, ids: string[]): Promise<AssessmentDetail> {
    return this.questions.changeSet(auth, assessmentId, async (tx, _quiz, { sections }) => {
      if (
        [...ids].sort().join() !==
        sections
          .map(({ id }) => id)
          .sort()
          .join()
      ) {
        throw new ProblemException(409, 'questions_changed', 'The quiz has changed. Load it again');
      }
      await tx.execute(sql`
        UPDATE ${quizSections} s SET position = o.position
        FROM unnest(${sql.param(ids)}::uuid[]) WITH ORDINALITY AS o (id, position)
        WHERE s.id = o.id`);
    });
  }

  private async markAgain(tx: TenantTransaction, assessmentId: string, id: string): Promise<void> {
    const inside = await tx
      .select({ id: questions.id })
      .from(questions)
      .where(eq(questions.sectionId, id));
    await this.papers.markAgain(
      tx,
      assessmentId,
      inside.map((question) => question.id),
    );
  }
}
