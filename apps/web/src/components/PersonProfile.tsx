import type { GuardianList, Profile, User, UserList } from '@coderog/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../api';
import { useAction, useLoad } from '../hooks';
import { PeoplePicker } from './PeoplePicker';
import {
  Button,
  Card,
  ConfirmButton,
  ErrorMessage,
  Field,
  Form,
  LoadState,
  Success,
  TextArea,
} from './ui';

export function PersonalDetails({ user }: { user: User }) {
  const { t } = useTranslation();
  const { data, error, reload } = useLoad<Profile>(`/users/${user.id}/profile`);
  return (
    <Card title={t('personalDetails')}>
      <p className="text-slate-700">{t('personalDetailsHint')}</p>
      {data ? (
        <ProfileForm
          userId={user.id}
          saved={data}
          student={user.assignments.some(({ preset }) => preset === 'student')}
        />
      ) : (
        <LoadState error={error} reload={reload} />
      )}
    </Card>
  );
}

function ProfileForm({
  userId,
  saved,
  student,
}: {
  userId: string;
  saved: Profile;
  student: boolean;
}) {
  const { t } = useTranslation();
  const [profile, setProfile] = useState(saved);
  const [done, setDone] = useState(false);
  const { run, ...state } = useAction(async () => {
    setDone(false);
    setProfile(await api<Profile>('PUT', `/users/${userId}/profile`, profile));
    setDone(true);
  });
  const field = (
    name: 'phone' | 'school' | 'grade' | 'guardianName' | 'guardianPhone',
    maxLength: number,
  ) => (
    <Field
      label={t(name)}
      type={name.toLowerCase().endsWith('phone') ? 'tel' : 'text'}
      value={profile[name]}
      maxLength={maxLength}
      autoComplete="off"
      onChange={(event) => setProfile({ ...profile, [name]: event.target.value })}
    />
  );
  return (
    <>
      <Form onSubmit={() => void run()} submit={t('save')} {...state}>
        {field('phone', 40)}
        <Field
          label={t('birthDate')}
          type="date"
          value={profile.birthDate ?? ''}
          onChange={(event) => setProfile({ ...profile, birthDate: event.target.value || null })}
        />
        {student && (
          <>
            {field('school', 200)}
            {field('grade', 100)}
            {field('guardianName', 200)}
            {field('guardianPhone', 40)}
          </>
        )}
        <TextArea
          label={t('note')}
          rows={3}
          maxLength={2000}
          value={profile.notes}
          onChange={(event) => setProfile({ ...profile, notes: event.target.value })}
        />
      </Form>
      <Success>{done && t('saved')}</Success>
    </>
  );
}

/** Parents whose accounts show how this student is doing. */
export function Guardians({ userId }: { userId: string }) {
  const { t } = useTranslation();
  const [adding, setAdding] = useState(false);
  const { data, error, reload } = useLoad<GuardianList>(`/users/${userId}/guardians`);
  const remove = useAction(async (id: string) => {
    await api('DELETE', `/users/${userId}/guardians/${id}`);
    reload();
  });
  if (!data) {
    return (
      <Card title={t('guardians')}>
        <LoadState error={error} reload={reload} />
      </Card>
    );
  }
  return (
    <Card title={t('guardians')}>
      <p className="text-slate-700">{t('guardiansHint')}</p>
      {data.items.length === 0 && <p className="mt-2">{t('noGuardians')}</p>}
      <ul className="divide-y divide-slate-200">
        {data.items.map((parent) => (
          <li key={parent.id} className="flex flex-wrap items-center justify-between gap-3 py-2">
            <bdi>{parent.displayName}</bdi>
            <ConfirmButton
              label={t('remove')}
              busy={remove.busy}
              onConfirm={() => void remove.run(parent.id)}
            />
          </li>
        ))}
      </ul>
      <ErrorMessage error={remove.error} />
      {adding ? (
        <PeoplePicker<UserList>
          path={(search) => `/users?search=${search}`}
          choices={({ items }) =>
            items
              .filter((person) => person.assignments.some(({ preset }) => preset === 'parent'))
              .filter((person) => !data.items.some((parent) => parent.id === person.id))
              .map(({ id, displayName, email, username }) => ({
                id,
                displayName,
                contact: email ?? username ?? '',
              }))
          }
          hint={t('parentRoleFirst')}
          onAdd={async (id) => {
            await api('PUT', `/users/${userId}/guardians/${id}`);
            reload();
          }}
        />
      ) : (
        <div className="mt-3">
          <Button onClick={() => setAdding(true)}>{t('addGuardian')}</Button>
        </div>
      )}
    </Card>
  );
}
