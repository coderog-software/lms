import type { CourseDetail, Question, QuestionInput } from '@coderog/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useParams } from 'react-router';
import { api } from '../api';
import { ImportQuestions } from '../components/ImportQuestions';
import { QuestionForm } from '../components/QuestionForm';
import { BankSearch, QuestionItem } from '../components/Questions';
import { Button, buttonStyle, Card, LoadState, More, Page } from '../components/ui';
import { useAction, useLoad, useMore } from '../hooks';

/** Questions that every quiz of a course can use. */
export default function QuestionBank() {
  const { t } = useTranslation();
  const { id = '' } = useParams();
  const { data: course } = useLoad<CourseDetail>(`/courses/${id}`);
  const [search, setSearch] = useState('');
  const [adding, setAdding] = useState<'new' | 'import' | null>(null);
  const path = `/courses/${id}/questions`;
  const list = useMore<Question>(`${path}?${search}`);
  const add = useAction(async (question: QuestionInput) => {
    await api('POST', path, question);
    setAdding(null);
    list.reload();
  });
  return (
    <Page title={t('questionBank')}>
      <p className="mt-2 max-w-prose">{t('questionBankHint')}</p>
      {course && (
        <Link to={`/courses/${id}`} className={`mt-3 ${buttonStyle('plain')}`}>
          {t('backToCourse', { name: course.title })}
        </Link>
      )}
      <Card title={t('questions')}>
        <BankSearch courseId={id} onSearch={setSearch} />
        {!list.data ? (
          <LoadState error={list.error} reload={list.reload} />
        ) : list.data.items.length === 0 ? (
          <p className="mt-4">{t(search ? 'nothingFound' : 'bankEmpty')}</p>
        ) : (
          <ul className="mt-3 divide-y divide-slate-200">
            {list.data.items.map((item) => (
              <QuestionItem key={item.id} courseId={id} item={item} onChange={list.reload} />
            ))}
          </ul>
        )}
        <More list={list} />
        {adding === 'new' ? (
          <QuestionForm
            courseId={id}
            submit={t('addQuestion')}
            busy={add.busy}
            error={add.error}
            onSubmit={(question) => void add.run(question)}
            onCancel={() => setAdding(null)}
          />
        ) : adding === 'import' ? (
          <ImportQuestions
            save={(questions) => api('POST', `${path}/many`, { questions })}
            onClose={() => {
              setAdding(null);
              list.reload();
            }}
          />
        ) : (
          <div className="mt-4 flex flex-wrap gap-3">
            <Button onClick={() => setAdding('new')}>{t('addQuestion')}</Button>
            <Button onClick={() => setAdding('import')}>{t('importQuestions')}</Button>
          </div>
        )}
      </Card>
    </Page>
  );
}
