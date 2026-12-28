import type { CandidateList } from '@coderog/contracts';
import { type ReactNode, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../api';
import { useAction } from '../hooks';
import { PeoplePicker } from './PeoplePicker';
import { Button, ConfirmButton, ErrorMessage } from './ui';

interface Person {
  id: string;
  displayName: string;
  contact?: string;
}

/** Students or teachers, with buttons to add and remove them. */
export function PersonList<P extends Person>({
  people,
  path,
  candidates,
  labels,
  onAdd,
  reload,
  children,
}: {
  people: P[];
  path: string;
  /** Null: nobody can be added or removed by me. */
  candidates: string | null;
  labels: { none: string; add: string };
  onAdd: (id: string) => Promise<void>;
  reload: () => void;
  /** More about one person. */
  children?: (person: P) => ReactNode;
}) {
  const { t } = useTranslation();
  const [adding, setAdding] = useState(false);
  const remove = useAction(async (id: string) => {
    await api('DELETE', `${path}/${id}`);
    reload();
  });
  return (
    <>
      {people.length === 0 && <p>{labels.none}</p>}
      <ul className="divide-y divide-slate-200">
        {people.map((person) => (
          <li key={person.id} className="py-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <span className="min-w-0 break-words">
                <bdi className="font-medium">{person.displayName}</bdi>{' '}
                <bdi className="text-sm text-slate-600">{person.contact}</bdi>
              </span>
              {candidates && (
                <ConfirmButton
                  label={t('remove')}
                  busy={remove.busy}
                  onConfirm={() => void remove.run(person.id)}
                />
              )}
            </div>
            {children?.(person)}
          </li>
        ))}
      </ul>
      <ErrorMessage error={remove.error} />
      {candidates &&
        (adding ? (
          <PeoplePicker<CandidateList>
            path={(search) => `${candidates}&search=${search}`}
            choices={({ items }) => items}
            onAdd={async (id) => {
              await onAdd(id);
              reload();
            }}
          />
        ) : (
          <div className="mt-3">
            <Button onClick={() => setAdding(true)}>{labels.add}</Button>
          </div>
        ))}
    </>
  );
}
