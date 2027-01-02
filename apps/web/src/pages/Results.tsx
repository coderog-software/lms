import type { AssessmentDetail, StudentResult } from '@coderog/contracts';
import { useTranslation } from 'react-i18next';
import { Link, useParams } from 'react-router';
import { MoreTime } from '../components/MoreTime';
import { StudentRules } from '../components/StudentRules';
import { buttonStyle, Card, LoadState, More, Page } from '../components/ui';
import { useDateTime, useLoad, useMore, usePoints } from '../hooks';

/** Every student with their attempts at one assignment or quiz. */
export default function Results() {
  const { t } = useTranslation();
  const dateTime = useDateTime();
  const points = usePoints();
  const { id = '' } = useParams();
  const { data: task, error, reload } = useLoad<AssessmentDetail>(`/assessments/${id}`);
  const list = useMore<StudentResult>(`/assessments/${id}/results?`);
  if (!task || !list.data) {
    return (
      <Page key="loading" title={t('results')}>
        <LoadState
          error={error ?? list.error}
          reload={() => {
            reload();
            list.reload();
          }}
        />
      </Page>
    );
  }
  // Only a person can mark these.
  const essays = task.questions
    .map(({ id, question }, index) => ({ id, number: index + 1, ...question }))
    .filter(({ kind }) => kind === 'essay');
  return (
    <Page key="ready" title={t('resultsOf', { name: task.title })}>
      <div className="mt-3 flex flex-wrap gap-3">
        <Link to={`/assessments/${id}`} className={buttonStyle('plain')}>
          {t('backToCourse', { name: task.title })}
        </Link>
        {task.kind === 'quiz' && (
          <Link to={`/assessments/${id}/statistics`} className={buttonStyle('plain')}>
            {t('statistics')}
          </Link>
        )}
      </div>
      {essays.length > 0 && (
        <Card title={t('markByQuestion')}>
          <p>{t('markByQuestionHint')}</p>
          <ul>
            {essays.map(({ id: questionId, number, text }) => (
              <li key={questionId}>
                <Link
                  to={`/assessments/${id}/questions/${questionId}`}
                  className="inline-block py-2 break-words underline"
                >
                  <bdi>
                    {number}. {text.length > 100 ? `${text.slice(0, 100)}…` : text}
                  </bdi>
                </Link>
              </li>
            ))}
          </ul>
        </Card>
      )}
      {list.data.items.length === 0 && <p className="mt-6">{t('noStudents')}</p>}
      <ul className="mt-6 max-w-2xl divide-y divide-slate-200 rounded-lg border border-slate-200 bg-white">
        {list.data.items.map((student) => (
          <li key={student.id} className="p-4">
            <bdi className="font-medium break-words">{student.displayName}</bdi>
            {student.attempts.length === 0 && (
              <p className="text-sm text-slate-600">{t('nothingYet')}</p>
            )}
            <ul>
              {student.attempts.map((attempt) => (
                <li key={attempt.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 py-1">
                  {attempt.status === 'active' ? (
                    <>
                      <span>
                        {t('stillWorking')}
                        {task.kind === 'quiz' &&
                          ` · ${t('answeredCount', { done: attempt.answered, total: attempt.questions })}`}
                        {attempt.endsAt && ` · ${t('dueAt', { time: dateTime(attempt.endsAt) })}`}
                      </span>
                      {(attempt.endsAt || task.kind === 'assignment') && (
                        <MoreTime
                          submissionId={attempt.id}
                          name={student.displayName}
                          days={task.kind === 'assignment'}
                          handedIn={false}
                          onDone={list.reload}
                        />
                      )}
                    </>
                  ) : (
                    <>
                      <Link to={`/submissions/${attempt.id}`} className="py-2 underline">
                        {task.kind === 'quiz'
                          ? t('attempt', { number: attempt.number })
                          : t('assessmentKind.assignment')}
                        <span className="sr-only">: {student.displayName}</span>
                      </Link>
                      <strong>
                        {attempt.points === null
                          ? t('toMark')
                          : points(attempt.points, task.maxPoints)}
                      </strong>
                      <span className="text-sm text-slate-600">
                        {dateTime(attempt.submittedAt!)}
                        {attempt.late && ` (${t('late')})`}
                      </span>
                    </>
                  )}
                  {attempt.timesAway !== null && attempt.timesAway > 0 && (
                    <span className="text-sm font-medium">
                      {t('timesAway', { number: attempt.timesAway })}
                    </span>
                  )}
                </li>
              ))}
            </ul>
            <StudentRules
              // Starts again from what the server has saved.
              key={JSON.stringify(student.exception)}
              assessmentId={id}
              student={student}
              quiz={task.kind === 'quiz'}
              onDone={list.reload}
            />
          </li>
        ))}
      </ul>
      <More list={list} />
    </Page>
  );
}
