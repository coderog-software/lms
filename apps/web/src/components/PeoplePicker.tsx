import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useAction, useLoad } from '../hooks';
import { Button, ErrorMessage, Field, LoadState } from './ui';

interface Choice {
  id: string;
  displayName: string;
  contact: string;
}

/** Finds people by name and adds them one by one. */
export function PeoplePicker<T>({
  path,
  choices,
  onAdd,
  hint,
}: {
  /** The list for these words. */
  path: (search: string) => string;
  choices: (data: T) => Choice[];
  onAdd: (id: string) => Promise<void>;
  hint?: string;
}) {
  const { t } = useTranslation();
  const [text, setText] = useState('');
  const [search, setSearch] = useState('');
  const { data, error, reload } = useLoad<T>(path(encodeURIComponent(search)));
  const add = useAction(async (id: string) => {
    await onAdd(id);
    reload();
  });
  const found = data && choices(data);
  return (
    <div className="mt-3 rounded border border-slate-200 bg-slate-50 p-4">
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
      {hint && <p className="mt-2 text-sm text-slate-600">{hint}</p>}
      {!found ? (
        <LoadState error={error} reload={reload} />
      ) : found.length === 0 ? (
        <p className="mt-3">{t('nobodyFound')}</p>
      ) : (
        <ul className="mt-3 divide-y divide-slate-200">
          {found.map((person) => (
            <li key={person.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <span className="min-w-0 break-words">
                <bdi>{person.displayName}</bdi>{' '}
                <bdi className="text-sm text-slate-600">{person.contact}</bdi>
              </span>
              <Button disabled={add.busy} onClick={() => void add.run(person.id)}>
                {t('addNamed', { name: person.displayName })}
              </Button>
            </li>
          ))}
        </ul>
      )}
      <ErrorMessage error={add.error} />
    </div>
  );
}
