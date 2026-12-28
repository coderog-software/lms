import type { Term as TermInfo, TermList, TermStudentList } from '@coderog/contracts';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useParams } from 'react-router';
import { ApiError, api } from '../../api';
import { useDay } from '../../components/money';
import { TermFields } from '../../components/TermFields';
import {
  Button,
  Card,
  ConfirmButton,
  ErrorMessage,
  Field,
  Form,
  LIST,
  LoadState,
  More,
  Page,
  Success,
} from '../../components/ui';
import { useAction, useLoad, useMore, usePercentage } from '../../hooks';

export default function Term() {
  const { t } = useTranslation();
  const day = useDay();
  const { id = '' } = useParams();
  const { data, error, reload } = useLoad<TermList>('/terms');
  const term = data?.items.find((item) => item.id === id);
  const waiting = term?.status === 'publishing';
  useEffect(() => {
    if (!waiting) return;
    const timer = setInterval(reload, 2000);
    return () => clearInterval(timer);
  }, [waiting, reload]);
  if (!term) {
    return (
      <Page key="loading" title={t('reportCards')}>
        <LoadState error={data ? new ApiError('term_not_found') : error} reload={reload} />
      </Page>
    );
  }
  return (
    <Page key="ready" title={term.title}>
      <p className="mt-2">
        <Link to="/reports/terms" className="underline">
          {t('allTerms')}
        </Link>
      </p>
      <p className="mt-2 text-slate-700">
        {day(term.startsOn)} – {day(term.endsOn)}
        {term.orgUnitName && (
          <>
            {' · '}
            <bdi>{term.orgUnitName}</bdi>
          </>
        )}
      </p>
      <State term={term} reload={reload} />
      {!waiting && <Students key={term.status} term={term} />}
      {term.status === 'open' && <Edit term={term} reload={reload} />}
    </Page>
  );
}

function State({ term, reload }: { term: TermInfo; reload: () => void }) {
  const { t } = useTranslation();
  const { run, busy, error } = useAction(async (action: 'publish' | 'withdraw') => {
    await api('POST', `/terms/${term.id}/${action}`);
    reload();
  });
  return (
    <Card title={t(`termStatus.${term.status}`)}>
      <p role="status">{t(`termHint.${term.status}`)}</p>
      <div className="mt-4">
        {term.status === 'open' ? (
          <ConfirmButton
            key="publish"
            label={t('publishCards')}
            busy={busy}
            onConfirm={() => void run('publish')}
          />
        ) : (
          <ConfirmButton
            key="withdraw"
            label={t('withdrawCards')}
            busy={busy}
            onConfirm={() => void run('withdraw')}
          />
        )}
      </div>
      <ErrorMessage error={error} />
    </Card>
  );
}

function Students({ term }: { term: TermInfo }) {
  const { t } = useTranslation();
  const percentage = usePercentage();
  const [text, setText] = useState('');
  const [search, setSearch] = useState('');
  const list = useMore<TermStudentList['items'][number]>(
    `/terms/${term.id}/students?search=${encodeURIComponent(search)}`,
  );
  return (
    <section className="mt-8 max-w-2xl">
      <h2 className="text-lg font-semibold">{t('students')}</h2>
      <form
        role="search"
        className="flex flex-wrap items-end gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          setSearch(text);
        }}
      >
        <Field
          label={t('searchPeople')}
          type="search"
          value={text}
          onChange={(event) => setText(event.target.value)}
        />
        <Button type="submit">{t('search')}</Button>
      </form>
      {!list.data ? (
        <LoadState error={list.error} reload={list.reload} />
      ) : list.data.items.length === 0 ? (
        <p className="mt-4">{t(search ? 'nobodyFound' : 'noStudents')}</p>
      ) : (
        <ul className={LIST}>
          {list.data.items.map((student) => (
            <li
              key={student.id}
              className="flex flex-wrap items-baseline justify-between gap-x-4 px-4 py-2"
            >
              <Link
                to={`/reports/terms/${term.id}/students/${student.id}`}
                className="inline-block min-w-0 py-2 break-words underline"
              >
                <bdi>{student.displayName}</bdi>
              </Link>
              {student.average !== null && (
                <span className="font-medium">
                  {percentage(student.average)} <bdi>{student.grade}</bdi>
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
      <More list={list} />
    </section>
  );
}

function Edit({ term, reload }: { term: TermInfo; reload: () => void }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [input, setInput] = useState({
    title: term.title,
    startsOn: term.startsOn,
    endsOn: term.endsOn,
  });
  const [done, setDone] = useState(false);
  const { run, ...state } = useAction(async () => {
    setDone(false);
    await api('PUT', `/terms/${term.id}`, input);
    setDone(true);
    reload();
  });
  const remove = useAction(async () => {
    await api('DELETE', `/terms/${term.id}`);
    await navigate('/reports/terms', { replace: true });
  });
  return (
    <Card title={t('editTerm')}>
      <Form onSubmit={() => void run()} submit={t('save')} {...state}>
        <TermFields value={input} onChange={setInput} />
      </Form>
      <Success>{done && t('saved')}</Success>
      <div className="mt-4">
        <ConfirmButton
          label={t('deleteTerm')}
          busy={remove.busy}
          onConfirm={() => void remove.run()}
        />
      </div>
      <ErrorMessage error={remove.error} />
    </Card>
  );
}
