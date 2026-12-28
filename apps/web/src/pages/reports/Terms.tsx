import type { CoursePlaces, Term, TermList } from '@coderog/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate } from 'react-router';
import { api } from '../../api';
import { CoursePlace } from '../../components/CourseFields';
import { today, useDay } from '../../components/money';
import { ReportMenu } from '../../components/ReportMenu';
import { TermFields } from '../../components/TermFields';
import { Card, Form, LIST, LoadState, Page } from '../../components/ui';
import { useAction, useLoad } from '../../hooks';

/** Report cards come in terms. */
export default function Terms() {
  const { t } = useTranslation();
  const day = useDay();
  const { data, error, reload } = useLoad<TermList>('/terms');
  const places = useLoad<CoursePlaces>('/report-places').data;
  return (
    <Page title={t('reportCards')}>
      <ReportMenu />
      <p className="mt-3 max-w-prose text-slate-700">{t('termsIntro')}</p>
      {!data ? (
        <LoadState error={error} reload={reload} />
      ) : data.items.length === 0 ? (
        <p className="mt-4">{t('noTerms')}</p>
      ) : (
        <ul className={`${LIST} max-w-2xl`}>
          {data.items.map((term) => (
            <li key={term.id} className="flex flex-wrap items-baseline justify-between gap-2 p-4">
              <span className="min-w-0">
                {term.canManage ? (
                  <Link
                    to={`/reports/terms/${term.id}`}
                    className="inline-block py-1 font-semibold break-words underline"
                  >
                    <bdi>{term.title}</bdi>
                  </Link>
                ) : (
                  <bdi className="font-semibold break-words">{term.title}</bdi>
                )}
                <span className="block text-sm text-slate-600">
                  {day(term.startsOn)} – {day(term.endsOn)}
                  {term.orgUnitName && (
                    <>
                      {' · '}
                      <bdi>{term.orgUnitName}</bdi>
                    </>
                  )}
                </span>
              </span>
              <span className="text-sm font-medium">{t(`termStatus.${term.status}`)}</span>
            </li>
          ))}
        </ul>
      )}
      {places && <AddTerm places={places} />}
    </Page>
  );
}

function AddTerm({ places }: { places: CoursePlaces }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [input, setInput] = useState(() => ({
    title: '',
    startsOn: `${today().slice(0, 7)}-01`,
    endsOn: today(90),
  }));
  const [orgUnitId, setOrgUnitId] = useState(
    places.wholeOrganization ? null : (places.orgUnits[0]?.id ?? null),
  );
  const { run, ...state } = useAction(async () => {
    const { id } = await api<Term>('POST', '/terms', { ...input, orgUnitId });
    await navigate(`/reports/terms/${id}`);
  });
  return (
    <Card title={t('addTerm')}>
      <Form onSubmit={() => void run()} submit={t('addTerm')} {...state}>
        <TermFields value={input} onChange={setInput} />
        <CoursePlace places={places} value={orgUnitId} onChange={setOrgUnitId} />
      </Form>
    </Card>
  );
}
