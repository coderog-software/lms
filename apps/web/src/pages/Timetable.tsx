import type { ChildList, Timetable as Lessons } from '@coderog/contracts';
import { useTranslation } from 'react-i18next';
import { Link, useSearchParams } from 'react-router';
import { Sessions } from '../components/Sessions';
import { Button, LoadState, Page, Select } from '../components/ui';
import { useLoad } from '../hooks';
import { addDays, startOfWeek, wallClock, zoneName } from '../intl';
import { useMember } from '../session';

/** One week of lessons, in the time zone of this computer. */
export default function Timetable() {
  const { t, i18n } = useTranslation();
  const [params, setParams] = useSearchParams();
  const child = params.get('child') ?? '';
  const classId = params.get('class') ?? '';
  const parent = useMember()?.assignments.some(({ preset }) => preset === 'parent');

  const dayOf = (date: Date) => wallClock(date.toISOString()).date;
  const week = params.get('week') ?? '';
  const start = startOfWeek(/^\d{4}-\d\d-\d\d$/.test(week) ? week : dayOf(new Date()));
  const query = new URLSearchParams({
    from: start.toISOString(),
    to: addDays(start, 7).toISOString(),
    ...(child ? { studentId: child } : {}),
    ...(classId ? { classId } : {}),
  });
  const { data, error, reload } = useLoad<Lessons>(`/timetable?${query.toString()}`);

  const change = (name: string, value: string) => {
    const next = new URLSearchParams(params);
    if (value) next.set(name, value);
    else next.delete(name);
    setParams(next);
  };
  const date = new Intl.DateTimeFormat(i18n.language, { dateStyle: 'long' });
  const name = classId && data?.items[0]?.className;
  return (
    <Page title={t('timetable')}>
      <p className="mt-2 text-slate-700">
        {t('timesIn', { zone: zoneName(Intl.DateTimeFormat().resolvedOptions().timeZone) })}
      </p>
      {classId && (
        <p className="mt-2">
          {name && <span>{t('timetableOf', { name })}. </span>}
          <Link to="/timetable" className="inline-block py-2 underline">
            {t('allClasses')}
          </Link>
        </p>
      )}
      {parent && <Whose value={child} onChange={(id) => change('child', id)} />}
      <div className="mt-4 flex flex-wrap gap-2">
        <Button onClick={() => change('week', dayOf(addDays(start, -7)))}>
          {t('previousWeek')}
        </Button>
        <Button onClick={() => change('week', '')}>{t('thisWeek')}</Button>
        <Button onClick={() => change('week', dayOf(addDays(start, 7)))}>{t('nextWeek')}</Button>
      </div>
      <h2 className="mt-6 text-lg font-semibold" aria-live="polite">
        {t('weekOf', { date: date.format(start) })}
      </h2>
      <div className="max-w-2xl">
        {data ? (
          <Sessions items={data.items} canJoin={!child} />
        ) : (
          <LoadState error={error} reload={reload} />
        )}
        {data?.more && <p className="mt-4">{t('moreSessions')}</p>}
      </div>
    </Page>
  );
}

function Whose({ value, onChange }: { value: string; onChange: (id: string) => void }) {
  const { t } = useTranslation();
  const { data } = useLoad<ChildList>('/learning/children');
  if (!data || data.items.length === 0) return null;
  return (
    <div className="max-w-sm">
      <Select label={t('whose')} value={value} onChange={(event) => onChange(event.target.value)}>
        <option value="">{t('mine')}</option>
        {data.items.map((child) => (
          <option key={child.id} value={child.id}>
            {child.displayName}
          </option>
        ))}
      </Select>
    </div>
  );
}
