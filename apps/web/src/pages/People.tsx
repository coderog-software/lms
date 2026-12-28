import type { User } from '@coderog/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useSearchParams } from 'react-router';
import { AssignmentName } from '../components/AssignmentName';
import { Button, buttonStyle, Field, LoadState, More, Page } from '../components/ui';
import { useMore } from '../hooks';
import { useCan } from '../session';

export default function People() {
  const { t } = useTranslation();
  const can = useCan();
  const [params, setParams] = useSearchParams();
  const search = params.get('search') ?? '';
  const [text, setText] = useState(search);
  const path = `/users?search=${encodeURIComponent(search)}`;
  const list = useMore<User>(path);
  const { data, error, reload } = list;

  return (
    <Page title={t('people')}>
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
            label={t('searchPeople')}
            type="search"
            value={text}
            onChange={(event) => setText(event.target.value)}
          />
          <Button type="submit">{t('search')}</Button>
        </form>
        {can('users.manage') && can('roles.assign') && (
          <Link to="/people/new" className={buttonStyle('main')}>
            {t('addPerson')}
          </Link>
        )}
      </div>
      {!data ? (
        <LoadState error={error} reload={reload} />
      ) : data.items.length === 0 ? (
        <p className="mt-6">{t('nobodyFound')}</p>
      ) : (
        <ul className="mt-6 divide-y divide-slate-200 rounded-lg border border-slate-200 bg-white">
          {data.items.map((user) => (
            <Row key={user.id} user={user} />
          ))}
        </ul>
      )}
      <More list={list} />
    </Page>
  );
}

function Row({ user }: { user: User }) {
  const { t } = useTranslation();
  return (
    <li className="p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <Link to={`/people/${user.id}`} className="py-1 font-semibold underline">
          <bdi>{user.displayName}</bdi>
        </Link>
        <span className="text-sm text-slate-600">{t(`status.${user.status}`)}</span>
      </div>
      <p className="text-sm break-words text-slate-600">
        <bdi>{user.email ?? user.username}</bdi>
      </p>
      <ul className="mt-1 text-sm">
        {user.assignments.map((assignment) => (
          <li key={assignment.id}>
            <AssignmentName assignment={assignment} />
          </li>
        ))}
      </ul>
    </li>
  );
}
