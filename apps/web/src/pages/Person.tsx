import type { AccessLink, Assignable, User } from '@coderog/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useParams } from 'react-router';
import { api } from '../api';
import { AssignmentName } from '../components/AssignmentName';
import { firstChoice, RolePicker, toAssignment, type RoleChoice } from '../components/RolePicker';
import {
  Button,
  Card,
  ConfirmButton,
  CopyBox,
  ErrorMessage,
  Field,
  Form,
  LoadState,
  Page,
  Success,
  useDateTime,
} from '../components/ui';
import { useAction, useLoad } from '../hooks';
import { useCan, useSession } from '../session';

export default function Person() {
  const { t } = useTranslation();
  const dateTime = useDateTime();
  const can = useCan();
  const { session } = useSession();
  const { id = '' } = useParams();
  const { data: user, error, reload, setData } = useLoad<User>(`/users/${id}`);
  if (!user) {
    return (
      <Page key="loading" title={t('people')}>
        <LoadState error={error} reload={reload} />
      </Page>
    );
  }
  return (
    <Page key="ready" title={user.displayName}>
      <Card>
        <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-2">
          <Detail label={t('status')} value={t(`status.${user.status}`)} />
          <Detail label={t('email')} value={user.email ?? '–'} />
          <Detail label={t('username')} value={user.username ?? '–'} />
          <Detail label={t('twoFactor')} value={user.twoFactorEnabled ? t('on') : t('off')} />
          <Detail
            label={t('lastSignIn')}
            value={user.lastLoginAt ? dateTime(user.lastLoginAt) : t('never')}
          />
        </dl>
      </Card>
      <Roles
        user={user}
        editable={can('roles.assign') && user.id !== session?.user.id}
        onChange={setData}
        reload={reload}
      />
      {user.canManage && (
        <>
          <EditDetails user={user} onChange={setData} />
          <AccountActions user={user} onChange={setData} reload={reload} />
        </>
      )}
    </Page>
  );
}

function Detail({ label, value }: { label: string; value: string }) {
  return (
    <>
      <dt className="text-slate-600">{label}</dt>
      <dd className="min-w-0 break-words">
        <bdi>{value}</bdi>
      </dd>
    </>
  );
}

interface Props {
  user: User;
  onChange: (user: User) => void;
}

function Roles({
  user,
  editable,
  onChange,
  reload,
}: Props & { editable: boolean; reload: () => void }) {
  const { t } = useTranslation();
  const [adding, setAdding] = useState(false);
  const remove = useAction(async (assignmentId: string) => {
    await api('DELETE', `/users/${user.id}/roles/${assignmentId}`);
    reload();
  });
  return (
    <Card title={t('roles')}>
      <ul className="divide-y divide-slate-200">
        {user.assignments.map((assignment) => (
          <li
            key={assignment.id}
            className="flex flex-wrap items-center justify-between gap-3 py-2"
          >
            <span>
              <AssignmentName assignment={assignment} />
            </span>
            {editable && (
              <ConfirmButton
                label={t('remove')}
                busy={remove.busy}
                onConfirm={() => void remove.run(assignment.id)}
              />
            )}
          </li>
        ))}
      </ul>
      <ErrorMessage error={remove.error} />
      {editable &&
        (adding ? (
          <AddRole
            user={user}
            onChange={(changed) => {
              setAdding(false);
              onChange(changed);
            }}
          />
        ) : (
          <div className="mt-3">
            <Button onClick={() => setAdding(true)}>{t('addRole')}</Button>
          </div>
        ))}
    </Card>
  );
}

function AddRole({ user, onChange }: Props) {
  const { t } = useTranslation();
  const { data: options, error, reload } = useLoad<Assignable>('/users/assignable-roles');
  const [choice, setChoice] = useState<RoleChoice | null>(null);
  const { run, ...state } = useAction(async () => {
    if (!options) return;
    const assignment = toAssignment(choice ?? firstChoice(options));
    onChange(await api<User>('POST', `/users/${user.id}/roles`, assignment));
  });
  if (!options) return <LoadState error={error} reload={reload} />;
  return (
    <Form onSubmit={() => void run()} submit={t('addRole')} {...state}>
      <RolePicker options={options} value={choice ?? firstChoice(options)} onChange={setChoice} />
    </Form>
  );
}

function EditDetails({ user, onChange }: Props) {
  const { t } = useTranslation();
  const [displayName, setDisplayName] = useState(user.displayName);
  const [email, setEmail] = useState(user.email ?? '');
  const [username, setUsername] = useState(user.username ?? '');
  const [done, setDone] = useState(false);
  const { run, ...state } = useAction(async () => {
    setDone(false);
    onChange(
      await api<User>('PATCH', `/users/${user.id}`, {
        displayName,
        email: email || null,
        username: username || null,
      }),
    );
    setDone(true);
  });
  return (
    <Card title={t('editDetails')}>
      <Form onSubmit={() => void run()} submit={t('save')} {...state}>
        <Field
          label={t('fullName')}
          value={displayName}
          onChange={(event) => setDisplayName(event.target.value)}
          autoComplete="off"
          required
          maxLength={200}
        />
        <Field
          label={t('email')}
          type="email"
          value={email}
          onChange={(event) => setEmail(event.target.value)}
          autoComplete="off"
          required={!username}
        />
        <Field
          label={t('username')}
          value={username}
          onChange={(event) => setUsername(event.target.value)}
          autoComplete="off"
          autoCapitalize="none"
          required={!email}
          minLength={2}
          maxLength={64}
        />
      </Form>
      <Success>{done && t('saved')}</Success>
    </Card>
  );
}

function AccountActions({ user, onChange, reload }: Props & { reload: () => void }) {
  const { t } = useTranslation();
  const dateTime = useDateTime();
  const [link, setLink] = useState<AccessLink | null>(null);
  const action = useAction(async (work: () => Promise<void>) => work());
  const disabled = user.status === 'disabled';
  return (
    <Card title={t('accountActions')}>
      <div className="flex flex-col items-start gap-3">
        {!disabled && (
          <Button
            disabled={action.busy}
            onClick={() =>
              void action.run(async () =>
                setLink(await api<AccessLink>('POST', `/users/${user.id}/access-link`)),
              )
            }
          >
            {t('createLink')}
          </Button>
        )}
        {link && (
          <div className="w-full">
            <p>{t('handOverLink', { time: dateTime(link.expiresAt) })}</p>
            <CopyBox label={t('oneTimeLink')} text={link.url} />
          </div>
        )}
        {user.twoFactorEnabled && (
          <ConfirmButton
            label={t('resetTwoFactor')}
            busy={action.busy}
            onConfirm={() =>
              void action.run(async () => {
                await api('DELETE', `/users/${user.id}/two-factor`);
                reload();
              })
            }
          />
        )}
        <ConfirmButton
          key={user.status}
          label={disabled ? t('enableAccount') : t('disableAccount')}
          busy={action.busy}
          onConfirm={() =>
            void action.run(async () => {
              setLink(null);
              onChange(await api<User>('PATCH', `/users/${user.id}`, { disabled: !disabled }));
            })
          }
        />
      </div>
      <ErrorMessage error={action.error} />
    </Card>
  );
}
