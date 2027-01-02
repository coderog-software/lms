import type { AssessmentDetail, Marks, QuestionAnswers } from '@coderog/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useParams } from 'react-router';
import { api } from '../api';
import { AnswerResult } from '../components/PaperAnswer';
import { QuestionText } from '../components/QuestionText';
import {
  buttonStyle,
  Card,
  Field,
  Filters,
  Form,
  LoadState,
  More,
  Page,
  Success,
  TextArea,
} from '../components/ui';
import { useAction, useLoad, useMore } from '../hooks';

type Item = QuestionAnswers['items'][number];

/**
 * All answers to one question, without names. Marking them one after the other is quicker, and
 * fairer, than marking one student after the other.
 */
export default function Answers() {
  const { t } = useTranslation();
  const { id = '', questionId = '' } = useParams();
  const [show, setShow] = useState<'toMark' | 'all'>('toMark');
  const { data: quiz, error, reload } = useLoad<AssessmentDetail>(`/assessments/${id}`);
  const list = useMore<Item>(
    `/assessments/${id}/questions/${questionId}/answers?toMark=${show === 'toMark'}`,
  );
  const index = quiz?.questions.findIndex((one) => one.id === questionId) ?? -1;
  const question = quiz?.questions[index];
  if (!quiz || !question) {
    return (
      <Page key="loading" title={t('marking')}>
        <LoadState error={error} reload={reload} />
      </Page>
    );
  }
  return (
    <Page key={questionId} title={t('answersTo', { number: index + 1 })}>
      <p className="mt-1 text-slate-600">
        <bdi>{quiz.title}</bdi>
      </p>
      <div className="mt-3 flex flex-wrap gap-3">
        <Link to={`/assessments/${id}/results`} className={buttonStyle('plain')}>
          {t('allResults')}
        </Link>
      </div>
      <Card title={t('question')}>
        <QuestionText question={question.question} cancelled={question.cancelled} />
        {question.question.explanation && (
          <p dir="auto" className="mt-2 break-words whitespace-pre-line">
            {question.question.explanation}
          </p>
        )}
      </Card>
      <p className="mt-4 max-w-prose">{t('withoutNames')}</p>
      <Filters
        label={t('answers')}
        items={[
          ['toMark', t('toMark')],
          ['all', t('all')],
        ]}
        value={show}
        onChange={setShow}
      />
      {!list.data ? (
        <LoadState error={list.error} reload={list.reload} />
      ) : (
        <>
          {list.data.items.length === 0 && (
            <p className="mt-6">{t(show === 'toMark' ? 'nothingToMark' : 'nothingYet')}</p>
          )}
          <ol>
            {list.data.items.map((item, index) => (
              <li key={item.submissionId}>
                <Card title={t('answerNumber', { number: index + 1 })}>
                  <MarkOne item={item} number={index + 1} />
                </Card>
              </li>
            ))}
          </ol>
          <More list={list} />
        </>
      )}
    </Page>
  );
}

function MarkOne({ item: { submissionId, question }, number }: { item: Item; number: number }) {
  const { t } = useTranslation();
  const [points, setPoints] = useState(question.result?.points?.toString() ?? '');
  const [feedback, setFeedback] = useState(question.result?.feedback ?? '');
  const [done, setDone] = useState(false);
  const save = useAction(async () => {
    setDone(false);
    const input: Marks = {
      answers: [
        { questionId: question.id, points: points === '' ? null : Number(points), feedback },
      ],
    };
    await api('PUT', `/submissions/${submissionId}/marks`, input);
    setDone(true);
  });
  return (
    <>
      <AnswerResult question={question}>
        <Form
          onSubmit={() => void save.run()}
          submit={t('saveMarks')}
          busy={save.busy}
          error={save.error}
        >
          <div className="grid gap-x-4 sm:grid-cols-[8rem_1fr]">
            <Field
              label={t('pointsUpTo', { max: question.points })}
              type="number"
              min={-question.points}
              max={question.points}
              step={0.01}
              aria-label={t('pointsForAnswer', { number })}
              value={points}
              onChange={(event) => {
                setDone(false);
                setPoints(event.target.value);
              }}
            />
            <TextArea
              label={t('feedback')}
              rows={1}
              maxLength={5000}
              value={feedback}
              onChange={(event) => {
                setDone(false);
                setFeedback(event.target.value);
              }}
            />
          </div>
        </Form>
      </AnswerResult>
      <Success>{done && t('saved')}</Success>
    </>
  );
}
