import type { AssessmentDetail, Question, QuestionInput, QuestionList } from '@coderog/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { api } from '../api';
import { useAction, useMore, usePoints } from '../hooks';
import { QuestionForm } from './QuestionForm';
import {
  Button,
  buttonStyle,
  Card,
  Checkbox,
  ConfirmButton,
  ErrorMessage,
  LoadState,
  More,
} from './ui';

/** The questions of a quiz. Once someone has started, they can only be corrected. */
export function QuizQuestions({
  quiz,
  onChange,
}: {
  quiz: AssessmentDetail;
  onChange: (quiz: AssessmentDetail) => void;
}) {
  const { t } = useTranslation();
  const [adding, setAdding] = useState<'new' | 'bank' | null>(null);
  const [keep, setKeep] = useState(false);
  const path = `/assessments/${quiz.id}`;
  const refresh = async () => onChange(await api<AssessmentDetail>('GET', path));
  const add = useAction(async (question: QuestionInput) => {
    onChange(await api<AssessmentDetail>('POST', `${path}/questions`, { question, keep }));
    setAdding(null);
  });
  const move = useAction(async (from: number, by: 1 | -1) => {
    const ids = quiz.questions.map(({ id }) => id);
    ids.splice(from + by, 0, ...ids.splice(from, 1));
    onChange(await api<AssessmentDetail>('PUT', `${path}/questions/order`, { questionIds: ids }));
  });
  return (
    <Card title={t('questions')}>
      {quiz.questions.length === 0 && <p>{t('noQuestions')}</p>}
      {quiz.started && <p>{t('quizStartedHint')}</p>}
      <ol className="divide-y divide-slate-200">
        {quiz.questions.map((item, index) => (
          <QuestionItem
            key={item.id}
            item={item}
            number={index + 1}
            fixed={quiz.started}
            onChange={refresh}
          >
            {!quiz.started &&
              ([-1, 1] as const).map((by) => (
                <Button
                  key={by}
                  aria-label={t(by < 0 ? 'moveUp' : 'moveDown', { name: index + 1 })}
                  disabled={move.busy || !quiz.questions[index + by]}
                  onClick={() => void move.run(index, by)}
                >
                  <span aria-hidden="true">{by < 0 ? '↑' : '↓'}</span>
                </Button>
              ))}
          </QuestionItem>
        ))}
      </ol>
      <ErrorMessage error={move.error} />
      {!quiz.started && adding === null && (
        <div className="mt-4 flex flex-wrap gap-3">
          <Button onClick={() => setAdding('new')}>{t('addQuestion')}</Button>
          {quiz.canUseBank && (
            <Button onClick={() => setAdding('bank')}>{t('chooseFromBank')}</Button>
          )}
        </div>
      )}
      {adding === 'new' && (
        <>
          <QuestionForm
            submit={t('addQuestion')}
            busy={add.busy}
            error={add.error}
            onSubmit={(question) => void add.run(question)}
            onCancel={() => setAdding(null)}
          />
          {quiz.canUseBank && (
            <Checkbox
              label={t('keepInBank')}
              checked={keep}
              onChange={(event) => setKeep(event.target.checked)}
            />
          )}
        </>
      )}
      {adding === 'bank' && (
        <FromBank quiz={quiz} onChange={onChange} onClose={() => setAdding(null)} />
      )}
    </Card>
  );
}

/** One question with its right answer, and buttons to change it. */
export function QuestionItem({
  item: { id, question },
  number,
  fixed = false,
  onChange,
  children,
}: {
  item: Question;
  number?: number;
  fixed?: boolean;
  onChange: () => Promise<void> | void;
  children?: React.ReactNode;
}) {
  const { t } = useTranslation();
  const [editing, setEditing] = useState(false);
  const save = useAction(async (input: QuestionInput) => {
    await api('PUT', `/questions/${id}`, input);
    await onChange();
    setEditing(false);
  });
  const remove = useAction(async () => {
    await api('DELETE', `/questions/${id}`);
    await onChange();
  });
  return (
    <li className="py-3">
      <QuestionText question={question} {...(number && { number })} />
      <div className="mt-2 flex flex-wrap gap-2">
        <Button aria-expanded={editing} onClick={() => setEditing(!editing)}>
          {t('edit')}
          <span className="sr-only">: {number ?? question.text}</span>
        </Button>
        {!fixed && (
          <ConfirmButton
            label={t('delete')}
            busy={remove.busy}
            onConfirm={() => void remove.run()}
          />
        )}
        {children}
      </div>
      <ErrorMessage error={remove.error} />
      {editing && (
        <QuestionForm
          question={question}
          fixed={fixed}
          submit={t('save')}
          busy={save.busy}
          error={save.error}
          onSubmit={(input) => void save.run(input)}
          onCancel={() => setEditing(false)}
        />
      )}
    </li>
  );
}

function QuestionText({ question, number }: { question: QuestionInput; number?: number }) {
  const { t } = useTranslation();
  const points = usePoints();
  const right =
    'options' in question
      ? question.options.filter(({ correct }) => correct).map(({ text }) => text)
      : question.kind === 'true_false'
        ? [t(question.correct ? 'true' : 'false')]
        : question.kind === 'short'
          ? question.accepted
          : [];
  return (
    <>
      <p dir="auto" className="font-medium break-words whitespace-pre-line">
        {number && `${number}. `}
        {question.text}
      </p>
      <p className="text-sm break-words text-slate-600">
        {t(`questionKind.${question.kind}`)} · {points(question.points)}
        {right.length > 0 && (
          <>
            {' · '}
            {t('rightAnswer')}: <bdi>{right.join(', ')}</bdi>
          </>
        )}
      </p>
    </>
  );
}

/** Copies questions into the quiz. */
function FromBank({
  quiz,
  onChange,
  onClose,
}: {
  quiz: AssessmentDetail;
  onChange: (quiz: AssessmentDetail) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [search, setSearch] = useState('');
  const [chosen, setChosen] = useState<string[]>([]);
  const list = useMore<QuestionList['items'][number]>(
    `/courses/${quiz.courseId}/questions?search=${encodeURIComponent(search)}`,
  );
  const add = useAction(async () => {
    const path = `/assessments/${quiz.id}/questions/from-bank`;
    onChange(await api<AssessmentDetail>('POST', path, { questionIds: chosen }));
    onClose();
  });
  return (
    <section
      aria-label={t('questionBank')}
      className="mt-3 rounded border border-slate-200 bg-slate-50 p-4"
    >
      <BankSearch onSearch={setSearch} />
      {!list.data ? (
        <LoadState error={list.error} reload={list.reload} />
      ) : list.data.items.length === 0 ? (
        <p className="mt-3">{t(search ? 'nothingFound' : 'bankEmpty')}</p>
      ) : (
        <ul className="mt-3 divide-y divide-slate-200">
          {list.data.items.map(({ id, question }) => (
            <li key={id} className="py-2">
              <Checkbox
                label={<QuestionText question={question} />}
                checked={chosen.includes(id)}
                onChange={({ target }) =>
                  setChosen(target.checked ? [...chosen, id] : chosen.filter((one) => one !== id))
                }
              />
            </li>
          ))}
        </ul>
      )}
      <More list={list} />
      <ErrorMessage error={add.error} />
      <div className="mt-4 flex flex-wrap items-center gap-3">
        <Button
          kind="main"
          disabled={add.busy || chosen.length === 0}
          onClick={() => void add.run()}
        >
          {t('addChosen', { number: chosen.length })}
        </Button>
        <Button onClick={onClose}>{t('cancel')}</Button>
        <Link to={`/courses/${quiz.courseId}/questions`} className={buttonStyle('plain')}>
          {t('questionBank')}
        </Link>
      </div>
    </section>
  );
}

export function BankSearch({ onSearch }: { onSearch: (text: string) => void }) {
  const { t } = useTranslation();
  const [text, setText] = useState('');
  return (
    <form
      role="search"
      className="flex items-end gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        onSearch(text);
      }}
    >
      <input
        type="search"
        aria-label={t('searchQuestions')}
        placeholder={t('searchQuestions')}
        className="block min-h-11 w-full min-w-0 rounded border border-slate-500 bg-white px-3"
        value={text}
        maxLength={100}
        onChange={(event) => setText(event.target.value)}
      />
      <Button type="submit">{t('search')}</Button>
    </form>
  );
}
