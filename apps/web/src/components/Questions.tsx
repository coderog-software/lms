import {
  type AssessmentDetail,
  DIFFICULTIES,
  type NewQuestion,
  type Question,
  QUESTION_KINDS,
  type QuestionAssistantInfo,
  type QuestionInput,
  type QuizSection,
  type SectionInput,
  type TopicList,
} from '@coderog/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { api } from '../api';
import { useAction, useLoad, useMore, usePercentage } from '../hooks';
import { ImportQuestions } from './ImportQuestions';
import { QuestionForm } from './QuestionForm';
import { QuestionText } from './QuestionText';
import { SectionForm } from './SectionForm';
import { Suggestions } from './Suggestions';
import {
  Button,
  buttonStyle,
  Card,
  Checkbox,
  ConfirmButton,
  ErrorMessage,
  LoadState,
  More,
  Select,
} from './ui';

interface Props {
  quiz: AssessmentDetail;
  onChange: (quiz: AssessmentDetail) => void;
}

const SMALL_BUTTONS = 'mt-2 flex flex-wrap gap-2';

/** The questions of a quiz. Once someone has started, they can only be corrected. */
export function QuizQuestions({ quiz, onChange }: Props) {
  const { t } = useTranslation();
  const [adding, setAdding] = useState<'new' | 'bank' | 'suggest' | 'import' | 'section' | null>(
    null,
  );
  const assistant = useLoad<QuestionAssistantInfo>('/question-assistant').data?.assistant;
  const [keep, setKeep] = useState(false);
  const [chosen, setChosen] = useState('');
  // The section can be gone in the meantime.
  const sectionId = quiz.sections.find(({ id }) => id === chosen)?.id ?? null;
  const path = `/assessments/${quiz.id}`;
  const refresh = async () => onChange(await api<AssessmentDetail>('GET', path));
  const add = useAction(async (question: QuestionInput) => {
    onChange(
      await api<AssessmentDetail>('POST', `${path}/questions`, { question, keep, sectionId }),
    );
    setAdding(null);
  });
  const addSection = useAction(async (section: SectionInput) => {
    onChange(await api<AssessmentDetail>('POST', `${path}/sections`, section));
    setAdding(null);
  });
  const move = useAction(async (from: number, by: 1 | -1) => {
    const ids = quiz.questions.map(({ id }) => id);
    ids.splice(from + by, 0, ...ids.splice(from, 1));
    onChange(await api<AssessmentDetail>('PUT', `${path}/questions/order`, { questionIds: ids }));
  });
  const place = useAction(async (id: string, to: string | null) => {
    onChange(await api<AssessmentDetail>('PUT', `/questions/${id}/section`, { sectionId: to }));
  });
  const close = () => setAdding(null);
  const listOf = (section: string | null) => (
    <ol className="divide-y divide-slate-200">
      {quiz.questions.map((item, index) => {
        if (item.sectionId !== section) return null;
        return (
          <QuestionItem
            key={item.id}
            courseId={quiz.courseId}
            item={item}
            number={index + 1}
            fixed={quiz.started}
            onChange={refresh}
          >
            {!quiz.started && (
              <>
                {([-1, 1] as const).map((by) => (
                  <Button
                    key={by}
                    aria-label={t(by < 0 ? 'moveUp' : 'moveDown', { name: index + 1 })}
                    disabled={move.busy || quiz.questions[index + by]?.sectionId !== section}
                    onClick={() => void move.run(index, by)}
                  >
                    <span aria-hidden="true">{by < 0 ? '↑' : '↓'}</span>
                  </Button>
                ))}
                {quiz.sections.length > 0 && (
                  <select
                    aria-label={t('sectionOf', { number: index + 1 })}
                    className="min-h-11 max-w-60 rounded border border-slate-500 bg-white px-3"
                    value={section ?? ''}
                    disabled={place.busy}
                    onChange={(event) => void place.run(item.id, event.target.value || null)}
                  >
                    <SectionOptions sections={quiz.sections} />
                  </select>
                )}
              </>
            )}
          </QuestionItem>
        );
      })}
    </ol>
  );
  return (
    <Card title={t('questions')}>
      {quiz.questions.length === 0 && <p>{t('noQuestions')}</p>}
      {quiz.started && <p>{t('quizStartedHint')}</p>}
      {listOf(null)}
      {quiz.sections.map((section, index) => (
        <Section key={section.id} quiz={quiz} section={section} index={index} onChange={onChange}>
          {listOf(section.id)}
        </Section>
      ))}
      <ErrorMessage error={move.error ?? place.error} />
      {!quiz.started && adding === null && (
        <>
          {quiz.sections.length > 0 && (
            <Select
              label={t('addToSection')}
              value={sectionId ?? ''}
              onChange={(event) => setChosen(event.target.value)}
            >
              <SectionOptions sections={quiz.sections} />
            </Select>
          )}
          <div className="mt-4 flex flex-wrap gap-3">
            <Button onClick={() => setAdding('new')}>{t('addQuestion')}</Button>
            {quiz.canUseBank && (
              <Button onClick={() => setAdding('bank')}>{t('chooseFromBank')}</Button>
            )}
            <Button onClick={() => setAdding('import')}>{t('importQuestions')}</Button>
            {assistant && (
              <Button onClick={() => setAdding('suggest')}>{t('suggestQuestions')}</Button>
            )}
            <Button onClick={() => setAdding('section')}>{t('addSection')}</Button>
          </div>
        </>
      )}
      {adding === 'new' && (
        <>
          <QuestionForm
            courseId={quiz.courseId}
            submit={t('addQuestion')}
            busy={add.busy}
            error={add.error}
            onSubmit={(question) => void add.run(question)}
            onCancel={close}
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
      {adding === 'section' && (
        <SectionForm
          submit={t('addSection')}
          busy={addSection.busy}
          error={addSection.error}
          onSubmit={(section) => void addSection.run(section)}
          onCancel={close}
        />
      )}
      {adding === 'import' && (
        <ImportQuestions
          save={async (questions: NewQuestion[]) =>
            onChange(
              await api<AssessmentDetail>('POST', `${path}/questions/many`, {
                questions,
                sectionId,
              }),
            )
          }
          onClose={close}
        />
      )}
      {adding === 'suggest' && assistant && (
        <Suggestions
          quiz={quiz}
          sectionId={sectionId}
          assistant={assistant}
          onChange={onChange}
          onClose={close}
        />
      )}
      {adding === 'bank' && (
        <FromBank quiz={quiz} sectionId={sectionId} onChange={onChange} onClose={close} />
      )}
    </Card>
  );
}

function SectionOptions({ sections }: { sections: QuizSection[] }) {
  const { t } = useTranslation();
  return (
    <>
      <option value="">{t('noSection')}</option>
      {sections.map(({ id, title }) => (
        <option key={id} value={id}>
          {title}
        </option>
      ))}
    </>
  );
}

function Section({
  quiz,
  section,
  index,
  onChange,
  children,
}: Props & { section: QuizSection; index: number; children: React.ReactNode }) {
  const { t } = useTranslation();
  const percentage = usePercentage();
  const [editing, setEditing] = useState(false);
  const path = `/assessments/${quiz.id}/sections`;
  const total = quiz.questions.filter(({ sectionId }) => sectionId === section.id).length;
  const save = useAction(async (input: SectionInput) => {
    onChange(await api<AssessmentDetail>('PUT', `${path}/${section.id}`, input));
    setEditing(false);
  });
  const change = useAction(async (what: 'delete' | 1 | -1) => {
    if (what === 'delete') {
      onChange(await api<AssessmentDetail>('DELETE', `${path}/${section.id}`));
      return;
    }
    const sectionIds = quiz.sections.map(({ id }) => id);
    sectionIds.splice(index + what, 0, ...sectionIds.splice(index, 1));
    onChange(await api<AssessmentDetail>('PUT', `${path}/order`, { sectionIds }));
  });
  const facts = [
    section.draw === null
      ? t('sectionAll', { number: total })
      : t('sectionDraws', { number: section.draw, total }),
    section.pointsEach !== null && `${t('pointsEach')}: ${section.pointsEach}`,
    section.penaltyPercent !== null &&
      t('penaltyOf', { percent: percentage(section.penaltyPercent) }),
  ].filter(Boolean);
  return (
    <section className="mt-6 border-t-2 border-slate-300 pt-4">
      <h3 className="font-semibold break-words">
        <bdi>{section.title}</bdi>
      </h3>
      <p className="text-sm text-slate-600">{facts.join(' · ')}</p>
      {section.draw !== null && total < section.draw && (
        <p className="mt-1 font-medium text-red-900">{t('error.section_too_small')}</p>
      )}
      {section.body && (
        <p dir="auto" className="mt-1 line-clamp-3 break-words whitespace-pre-line">
          {section.body}
        </p>
      )}
      <div className={SMALL_BUTTONS}>
        <Button aria-expanded={editing} onClick={() => setEditing(!editing)}>
          {t('edit')}
          <span className="sr-only">: {section.title}</span>
        </Button>
        {!quiz.started && (
          <>
            {([-1, 1] as const).map((by) => (
              <Button
                key={by}
                aria-label={t(by < 0 ? 'moveUp' : 'moveDown', { name: section.title })}
                disabled={change.busy || !quiz.sections[index + by]}
                onClick={() => void change.run(by)}
              >
                <span aria-hidden="true">{by < 0 ? '↑' : '↓'}</span>
              </Button>
            ))}
            <ConfirmButton
              label={t('removeSection')}
              busy={change.busy}
              onConfirm={() => void change.run('delete')}
            />
          </>
        )}
      </div>
      <ErrorMessage error={change.error} />
      {editing && (
        <SectionForm
          section={section}
          fixed={quiz.started}
          submit={t('save')}
          busy={save.busy}
          error={save.error}
          onSubmit={(input) => void save.run(input)}
          onCancel={() => setEditing(false)}
        />
      )}
      {children}
    </section>
  );
}

/** One question with its right answer, and buttons to change it. */
export function QuestionItem({
  courseId,
  item: { id, question, cancelled },
  number,
  fixed = false,
  onChange,
  children,
}: {
  courseId: string;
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
  const change = useAction(async (what: 'delete' | 'cancel') => {
    if (what === 'delete') await api('DELETE', `/questions/${id}`);
    else await api('PUT', `/questions/${id}/cancelled`, { cancelled: !cancelled });
    await onChange();
  });
  return (
    <li className="py-3">
      <QuestionText question={question} cancelled={cancelled} {...(number && { number })} />
      <div className={SMALL_BUTTONS}>
        <Button aria-expanded={editing} onClick={() => setEditing(!editing)}>
          {t('edit')}
          <span className="sr-only">: {number ?? question.text}</span>
        </Button>
        {children}
        {fixed ? (
          <ConfirmButton
            label={t(cancelled ? 'countQuestion' : 'cancelQuestion')}
            busy={change.busy}
            onConfirm={() => void change.run('cancel')}
          />
        ) : (
          <ConfirmButton
            label={t('remove')}
            busy={change.busy}
            onConfirm={() => void change.run('delete')}
          />
        )}
      </div>
      <ErrorMessage error={change.error} />
      {editing && (
        <QuestionForm
          courseId={courseId}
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

/** Copies questions into the quiz. */
function FromBank({
  quiz,
  sectionId,
  onChange,
  onClose,
}: Props & { sectionId: string | null; onClose: () => void }) {
  const { t } = useTranslation();
  const [search, setSearch] = useState('');
  const [chosen, setChosen] = useState<string[]>([]);
  const list = useMore<Question>(`/courses/${quiz.courseId}/questions?${search}`);
  const add = useAction(async () => {
    const path = `/assessments/${quiz.id}/questions/from-bank`;
    onChange(await api<AssessmentDetail>('POST', path, { questionIds: chosen, sectionId }));
    onClose();
  });
  const shown = list.data?.items.map(({ id }) => id) ?? [];
  const all = shown.length > 0 && shown.every((id) => chosen.includes(id));
  return (
    <section
      aria-label={t('questionBank')}
      className="mt-3 rounded border border-slate-200 bg-slate-50 p-4"
    >
      <BankSearch courseId={quiz.courseId} onSearch={setSearch} />
      {!list.data ? (
        <LoadState error={list.error} reload={list.reload} />
      ) : list.data.items.length === 0 ? (
        <p className="mt-3">{t(search ? 'nothingFound' : 'bankEmpty')}</p>
      ) : (
        <>
          <div className="mt-3">
            <Checkbox
              label={t('chooseAllShown', { number: shown.length })}
              checked={all}
              onChange={() =>
                setChosen(
                  all
                    ? chosen.filter((id) => !shown.includes(id))
                    : [...new Set([...chosen, ...shown])],
                )
              }
            />
          </div>
          <ul className="mt-1 divide-y divide-slate-200">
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
        </>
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

/** Gives the part of the address after the question mark. Empty: all questions. */
export function BankSearch({
  courseId,
  onSearch,
}: {
  courseId: string;
  onSearch: (query: string) => void;
}) {
  const { t } = useTranslation();
  const topics = useLoad<TopicList>(`/courses/${courseId}/question-topics`).data?.items ?? [];
  const [filter, setFilter] = useState({ search: '', topic: '', difficulty: '', kind: '' });
  const change = (part: Partial<typeof filter>, now = false) => {
    const next = { ...filter, ...part };
    setFilter(next);
    if (now) search(next);
  };
  const search = (by: typeof filter) =>
    onSearch(new URLSearchParams(Object.entries(by).filter(([, value]) => value)).toString());
  const choices: Record<'topic' | 'difficulty' | 'kind', [string, string][]> = {
    topic: topics.map(({ topic, total }) => [topic, `${topic} (${total})`]),
    difficulty: DIFFICULTIES.map((one) => [one, t(`difficulty.${one}`)]),
    kind: QUESTION_KINDS.map((one) => [one, t(`questionKind.${one}`)]),
  };
  return (
    <form
      role="search"
      onSubmit={(event) => {
        event.preventDefault();
        search(filter);
      }}
    >
      <div className="flex items-end gap-2">
        <input
          type="search"
          aria-label={t('searchQuestions')}
          placeholder={t('searchQuestions')}
          className="block min-h-11 w-full min-w-0 rounded border border-slate-500 bg-white px-3"
          value={filter.search}
          maxLength={100}
          onChange={(event) => change({ search: event.target.value })}
        />
        <Button type="submit">{t('search')}</Button>
      </div>
      <div className="grid gap-x-3 sm:grid-cols-3">
        {(['topic', 'difficulty', 'kind'] as const).map((by) => (
          <Select
            key={by}
            label={t(by)}
            value={filter[by]}
            onChange={(event) => change({ [by]: event.target.value }, true)}
          >
            <option value="">{t('all')}</option>
            {choices[by].map(([value, text]) => (
              <option key={value} value={value}>
                {text}
              </option>
            ))}
          </Select>
        ))}
      </div>
    </form>
  );
}
