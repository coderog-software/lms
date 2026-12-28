import type { Course } from '@coderog/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useSearchParams } from 'react-router';
import { Button, buttonStyle, Field, LoadState, More, Page } from '../components/ui';
import { useMore } from '../hooks';
import { useCan } from '../session';

export default function Courses() {
  const { t } = useTranslation();
  const can = useCan();
  const [params, setParams] = useSearchParams();
  const search = params.get('search') ?? '';
  const [text, setText] = useState(search);
  const list = useMore<Course>(`/courses?search=${encodeURIComponent(search)}`);
  const { data, error, reload } = list;
  return (
    <Page title={t('courses')}>
      <div className="mt-2 flex flex-wrap items-end justify-between gap-3">
        <form
          role="search"
          className="flex items-end gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            setParams(text ? { search: text } : {});
          }}
        >
          <Field
            label={t('courseTitle')}
            type="search"
            value={text}
            onChange={(event) => setText(event.target.value)}
          />
          <Button type="submit">{t('search')}</Button>
        </form>
        {can('courses.create') && (
          <Link to="/courses/new" className={buttonStyle('main')}>
            {t('addCourse')}
          </Link>
        )}
      </div>
      {!data ? (
        <LoadState error={error} reload={reload} />
      ) : data.items.length === 0 ? (
        <p className="mt-6">{search ? t('nothingFound') : t('noCourses')}</p>
      ) : (
        <ul className="mt-6 divide-y divide-slate-200 rounded-lg border border-slate-200 bg-white">
          {data.items.map((course) => (
            <li key={course.id} className="p-4">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <Link to={`/courses/${course.id}`} className="py-1 font-semibold underline">
                  <bdi>{course.title}</bdi>
                </Link>
                <span className="text-sm text-slate-600">{t(`status.${course.status}`)}</span>
              </div>
              <p className="flex flex-wrap gap-x-4 text-sm text-slate-600">
                {course.subject && <bdi>{course.subject}</bdi>}
                {course.orgUnitName && <bdi>{course.orgUnitName}</bdi>}
                <span>{t('studentCount', { number: course.studentCount })}</span>
              </p>
            </li>
          ))}
        </ul>
      )}
      <More list={list} />
    </Page>
  );
}
