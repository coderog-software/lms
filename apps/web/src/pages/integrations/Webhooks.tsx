import {
  type CreatedWebhook,
  EVENT_TYPES,
  type EventType,
  type Webhook,
  type WebhookDelivery,
  type WebhookList,
} from '@coderog/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../../api';
import { IntegrationMenu } from '../../components/IntegrationMenu';
import {
  Button,
  Card,
  Checkbox,
  ConfirmButton,
  CopyBox,
  ErrorMessage,
  Field,
  Form,
  LoadState,
  More,
  Page,
  Success,
} from '../../components/ui';
import { useAction, useDateTime, useLoad, useMore } from '../../hooks';
import { textFor } from '../../i18n';

export default function Webhooks() {
  const { t } = useTranslation();
  const { data, error, reload } = useLoad<WebhookList>('/webhooks');
  const [secret, setSecret] = useState<string>();
  return (
    <Page title={t('webhooks')}>
      <IntegrationMenu />
      <p className="mt-4 max-w-2xl text-slate-700">{t('webhooksHint')}</p>
      <div className="max-w-2xl">
        <Success>
          {secret && (
            <>
              <p>{t('webhookSecretHint')}</p>
              <CopyBox label={t('webhookSecret')} text={secret} />
            </>
          )}
        </Success>
      </div>
      {data ? (
        data.items.map((hook) => (
          <Hook key={hook.id} hook={hook} reload={reload} onSecret={setSecret} />
        ))
      ) : (
        <LoadState error={error} reload={reload} />
      )}
      <NewHook
        onCreated={(value) => {
          setSecret(value);
          reload();
        }}
      />
    </Page>
  );
}

function Hook({
  hook,
  reload,
  onSecret,
}: {
  hook: Webhook;
  reload: () => void;
  onSecret: (secret: string) => void;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState<'edit' | 'log' | null>(null);
  const [tested, setTested] = useState(false);
  const { run, busy, error } = useAction(
    async (action: 'on' | 'off' | 'test' | 'secret' | 'delete') => {
      const path = `/webhooks/${hook.id}`;
      setTested(false);
      if (action === 'test') {
        await api('POST', `${path}/test`);
        setTested(true);
        return;
      }
      if (action === 'secret') {
        onSecret((await api<CreatedWebhook>('POST', `${path}/secret`)).secret);
        // It appears at the top, where a person may not be looking.
        window.scrollTo({ top: 0 });
        return;
      }
      if (action === 'delete') await api('DELETE', path);
      else await api('PATCH', path, { enabled: action === 'on' });
      reload();
    },
  );
  const save = useAction(async (input: HookInput) => {
    await api('PATCH', `/webhooks/${hook.id}`, input);
    setOpen(null);
    reload();
  });
  const toggle = (part: 'edit' | 'log') => setOpen(open === part ? null : part);
  return (
    <Card>
      <h2 dir="ltr" className="font-medium break-all rtl:text-right">
        {hook.url}
      </h2>
      <p className="mt-1">
        {hook.enabled
          ? t(hook.failingSince ? 'webhookFailing' : 'webhookOn')
          : textFor('webhookStopped', hook.stopReason, 'webhookOff')}
      </p>
      <p className="text-sm text-slate-600">
        {hook.events.map((event) => textFor('event', event, 'webhook')).join(' · ')}
      </p>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <Button aria-expanded={open === 'edit'} onClick={() => toggle('edit')}>
          {t('edit')}
        </Button>
        <Button aria-expanded={open === 'log'} onClick={() => toggle('log')}>
          {t('whatWasSent')}
        </Button>
        {hook.enabled && (
          <Button disabled={busy} onClick={() => void run('test')}>
            {t('sendTest')}
          </Button>
        )}
        <Button disabled={busy} onClick={() => void run(hook.enabled ? 'off' : 'on')}>
          {t(hook.enabled ? 'turnOff' : 'turnOn')}
        </Button>
        <ConfirmButton label={t('newSecret')} busy={busy} onConfirm={() => void run('secret')} />
        <ConfirmButton label={t('delete')} busy={busy} onConfirm={() => void run('delete')} />
      </div>
      <ErrorMessage error={error} />
      <Success>{tested && t('testEventSent')}</Success>
      {open === 'edit' && (
        <HookForm
          initial={{ url: hook.url, events: hook.events as EventType[] }}
          submit={t('save')}
          onSubmit={(input) => void save.run(input)}
          busy={save.busy}
          error={save.error}
        />
      )}
      {open === 'log' && <Deliveries hook={hook} />}
    </Card>
  );
}

function Deliveries({ hook }: { hook: Webhook }) {
  const { t } = useTranslation();
  const dateTime = useDateTime();
  const path = `/webhooks/${hook.id}/deliveries`;
  const list = useMore<WebhookDelivery>(`${path}?`);
  const again = useAction(async (id: string) => {
    await api('POST', `${path}/${id}/retry`);
    list.reload();
  });
  /** Either a number from the other server, or why there was no answer. */
  const answer = ({ answer: text }: WebhookDelivery) =>
    /^\d+$/.test(text)
      ? t('answered', { status: text })
      : text && textFor('webhookAnswer', text, 'webhookAnswer.no_connection');
  return (
    <section aria-label={t('whatWasSent')} className="mt-4 border-t border-slate-200 pt-3">
      <Button onClick={list.reload}>{t('reload')}</Button>
      {!list.data ? (
        <LoadState error={list.error} reload={list.reload} />
      ) : list.data.items.length === 0 ? (
        <p className="mt-3">{t('nothingSent')}</p>
      ) : (
        <ul className="mt-2 divide-y divide-slate-200">
          {list.data.items.map((item) => (
            <li key={item.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <div className="min-w-0">
                <p>
                  {textFor('event', item.type, 'webhook')} ·{' '}
                  <span className="font-medium">{t(`delivery.${item.status}`)}</span>
                </p>
                <p className="text-sm text-slate-600">
                  {[
                    dateTime(item.createdAt),
                    answer(item),
                    item.status === 'queued' &&
                      item.attempts > 0 &&
                      item.nextTryAt &&
                      t('nextTry', { time: dateTime(item.nextTryAt) }),
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </p>
              </div>
              {item.status !== 'queued' && hook.enabled && (
                <Button disabled={again.busy} onClick={() => void again.run(item.id)}>
                  {t('sendAgain')}
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
      <More list={list} />
      <ErrorMessage error={again.error} />
    </section>
  );
}

function NewHook({ onCreated }: { onCreated: (secret: string) => void }) {
  const { t } = useTranslation();
  const [round, setRound] = useState(0);
  const { run, ...state } = useAction(async (input: HookInput) => {
    onCreated((await api<CreatedWebhook>('POST', '/webhooks', input)).secret);
    setRound(round + 1);
    window.scrollTo({ top: 0 });
  });
  return (
    <Card title={t('newWebhook')}>
      <HookForm
        key={round}
        initial={{ url: '', events: [] }}
        submit={t('addWebhook')}
        onSubmit={(input) => void run(input)}
        {...state}
      />
    </Card>
  );
}

interface HookInput {
  url: string;
  events: EventType[];
}
function HookForm({
  initial,
  onSubmit,
  ...form
}: {
  initial: HookInput;
  onSubmit: (input: HookInput) => void;
} & Pick<React.ComponentProps<typeof Form>, 'submit' | 'busy' | 'error'>) {
  const { t } = useTranslation();
  const [url, setUrl] = useState(initial.url);
  const [events, setEvents] = useState(initial.events);
  return (
    <Form onSubmit={() => onSubmit({ url, events })} {...form}>
      <Field
        label={t('webhookAddress')}
        type="url"
        dir="ltr"
        placeholder="https://"
        value={url}
        onChange={(event) => setUrl(event.target.value)}
        required
        maxLength={1000}
      />
      <fieldset className="mt-4">
        <legend className="font-medium">{t('webhookEvents')}</legend>
        <div className="grid gap-x-4 sm:grid-cols-2">
          {EVENT_TYPES.map((type) => (
            <Checkbox
              key={type}
              label={t(`event.${type}`)}
              checked={events.includes(type)}
              onChange={({ target }) =>
                setEvents(target.checked ? [...events, type] : events.filter((one) => one !== type))
              }
            />
          ))}
        </div>
      </fieldset>
    </Form>
  );
}
