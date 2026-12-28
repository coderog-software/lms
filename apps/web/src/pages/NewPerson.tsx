import { LOCALES, type Assignable, type NewUserResult } from '@coderog/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { api } from '../api';
import { firstChoice, RolePicker, toAssignment, type RoleChoice } from '../components/RolePicker';
import {
  Button,
  Card,
  CopyBox,
  Field,
  Form,
  LoadState,
  Page,
  Select,
  Success,
} from '../components/ui';
import { useAction, useDateTime, useLoad } from '../hooks';
import { useSite } from '../session';

const EMPTY = { displayName: '', email: '', username: '' };

export default function NewPerson() {
  const { t } = useTranslation();
  const { site } = useSite();
  const dateTime = useDateTime();
  const { data: options, error, reload } = useLoad<Assignable>('/users/assignable-roles');
  const [values, setValues] = useState(EMPTY);
  const [locale, setLocale] = useState<string>(site.defaultLocale);
  const [choice, setChoice] = useState<RoleChoice | null>(null);
  const [created, setCreated] = useState<NewUserResult | null>(null);

  const { run, ...state } = useAction(async () => {
    if (!options) return;
    setCreated(
      await api<NewUserResult>('POST', '/users', {
        displayName: values.displayName,
        email: values.email || null,
        username: values.username || null,
        locale,
        assignments: [toAssignment(choice ?? firstChoice(options))],
      }),
    );
  });
  const field = (name: keyof typeof EMPTY) => ({
    value: values[name],
    onChange: (event: { target: { value: string } }) =>
      setValues({ ...values, [name]: event.target.value }),
  });

  if (created) {
    const { user, accessLink } = created;
    return (
      <Page key="done" title={t('personAdded', { name: user.displayName })}>
        <Card>
          {accessLink ? (
            <>
              <p>{t('handOverLink', { time: dateTime(accessLink.expiresAt) })}</p>
              <CopyBox label={t('oneTimeLink')} text={accessLink.url} />
            </>
          ) : (
            <Success>{t('invitationSent', { email: user.email })}</Success>
          )}
          <div className="mt-5 flex flex-wrap items-center gap-4">
            <Button
              kind="main"
              onClick={() => {
                setValues(EMPTY);
                setCreated(null);
              }}
            >
              {t('addAnother')}
            </Button>
            <Link to="/people" className="py-2 underline">
              {t('people')}
            </Link>
          </div>
        </Card>
      </Page>
    );
  }
  return (
    <Page key="form" title={t('addPerson')}>
      {!options ? (
        <LoadState error={error} reload={reload} />
      ) : (
        <Card>
          <Form onSubmit={() => void run()} submit={t('addPerson')} {...state}>
            <Field
              label={t('fullName')}
              autoComplete="off"
              required
              maxLength={200}
              {...field('displayName')}
            />
            <Field
              label={t('email')}
              type="email"
              autoComplete="off"
              required={!values.username}
              hint={t('emailOrUsername')}
              {...field('email')}
            />
            <Field
              label={t('username')}
              autoComplete="off"
              autoCapitalize="none"
              required={!values.email}
              minLength={2}
              maxLength={64}
              {...field('username')}
            />
            <RolePicker
              options={options}
              value={choice ?? firstChoice(options)}
              onChange={setChoice}
            />
            {site.enabledLocales.length > 1 && (
              <Select
                label={t('language')}
                value={locale}
                onChange={(event) => setLocale(event.target.value)}
              >
                {site.enabledLocales.map((code) => (
                  <option key={code} value={code} lang={code}>
                    {LOCALES[code].name}
                  </option>
                ))}
              </Select>
            )}
          </Form>
        </Card>
      )}
    </Page>
  );
}
