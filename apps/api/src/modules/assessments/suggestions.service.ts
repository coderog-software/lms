import { Inject, Injectable } from '@nestjs/common';
import {
  type QuestionAssistantInfo,
  questionInputSchema,
  type SuggestedQuestions,
  type SuggestionInput,
} from '@coderog/contracts';
import type { SuggestedQuestion } from '@coderog/plugin-sdk';
import { eq } from 'drizzle-orm';
import { courses, tenantSettings, users } from '../../database/schema.js';
import { ProblemException } from '../../http/problem.js';
import type { Auth } from '../access/index.js';
import { countAttempts } from '../identity/index.js';
import { Integrations } from '../integrations/index.js';
import { currentTenant, TenantDb } from '../tenancy/index.js';
import { AssessmentAccess } from './assessment-access.js';

const MAX_PER_HOUR = 30;

/**
 * Suggestions for quiz questions, from a plugin that the organization turned on. Only what the
 * teacher typed goes out, with the title of the course. Nothing is saved here.
 */
@Injectable()
export class Suggestions {
  constructor(
    @Inject(TenantDb) private readonly db: TenantDb,
    @Inject(AssessmentAccess) private readonly access: AssessmentAccess,
    @Inject(Integrations) private readonly integrations: Integrations,
  ) {}

  async assistant(): Promise<QuestionAssistantInfo> {
    const [found] = await this.db.run((tx) => this.integrations.enabledWith(tx, 'questions'));
    if (!found) return { assistant: null };
    const { name, dataNotice = '' } = found.plugin;
    return {
      assistant: {
        name,
        dataNotice:
          typeof dataNotice === 'string'
            ? { en: dataNotice }
            : (dataNotice as Record<string, string>),
      },
    };
  }

  async suggest(
    auth: Auth,
    assessmentId: string,
    { material, count, kinds }: SuggestionInput,
  ): Promise<SuggestedQuestions> {
    const { found, courseTitle, language, check } = await this.db.run(async (tx) => {
      const row = await this.access.forStaff(tx, auth, assessmentId);
      if (row.kind !== 'quiz') {
        throw new ProblemException(409, 'not_a_quiz', 'Only a quiz has questions');
      }
      const [found] = await this.integrations.enabledWith(tx, 'questions');
      if (!found) throw new ProblemException(409, 'assistant_off', 'No assistant is turned on');
      const [course] = await tx
        .select({ title: courses.title })
        .from(courses)
        .where(eq(courses.id, row.courseId));
      const [me] = await tx
        .select({ locale: users.locale })
        .from(users)
        .where(eq(users.id, auth.userId));
      const [settings] = await tx
        .select({ locale: tenantSettings.defaultLocale })
        .from(tenantSettings);
      // Each one costs the organization money.
      const check = await countAttempts(
        tx,
        [{ key: `suggest:${auth.userId}`, max: MAX_PER_HOUR, minutes: 60 }],
        currentTenant().id,
      );
      return {
        found,
        courseTitle: course!.title,
        language: me?.locale ?? settings?.locale ?? 'en',
        check,
      };
    });
    check();

    const { plugin, account } = found;
    const items = await this.integrations.call(plugin.key, async () => {
      const suggested = await plugin.questions!.suggest(account, {
        material,
        courseTitle,
        count,
        kinds,
        language,
      });
      const usable = suggested.flatMap((one) => {
        const question = questionInputSchema.safeParse(toInput(one));
        return question.success && kinds.some((kind) => kind === question.data.kind)
          ? [question.data]
          : [];
      });
      if (usable.length === 0) throw new Error('The assistant gave no question that can be used');
      return usable.slice(0, count);
    });
    return { items };
  }
}

const toInput = ({ explanation, ...question }: SuggestedQuestion) => ({
  ...question,
  points: 1,
  explanation: explanation ?? '',
});
