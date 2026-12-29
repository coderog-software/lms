import {
  LOCALES,
  type Locale,
  MESSAGE_CHANNELS,
  type MessageChannel,
  type MessageSettings,
} from '@coderog/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../../api';
import { MessageMenu } from '../../components/MessageMenu';
import {
  Button,
  Card,
  Checkbox,
  ErrorMessage,
  Field,
  Form,
  LoadState,
  Page,
  Select,
  Success,
} from '../../components/ui';
import { useAction, useLoad } from '../../hooks';

interface Props {
  settings: MessageSettings;
  onChange: (settings: MessageSettings) => void;
}

export default function Settings() {
  const { t } = useTranslation();
  const { data, error, reload, setData } = useLoad<MessageSettings>('/message-settings');
  return (
    <Page title={t('messageSettings')}>
      <MessageMenu />
      {data ? (
        <>
          {!data.emailEnabled && (
            <p className="mt-4 max-w-2xl rounded border border-amber-400 bg-amber-50 p-3">
              {t('emailOff')}
            </p>
          )}
          <Rules settings={data} onChange={setData} />
          <Sms settings={data} onChange={setData} />
          <Whatsapp settings={data} onChange={setData} />
          <Test settings={data} />
        </>
      ) : (
        <LoadState error={error} reload={reload} />
      )}
    </Page>
  );
}

function Rules({ settings, onChange }: Props) {
  const { t } = useTranslation();
  const [rules, setRules] = useState(settings.rules);
  const [done, setDone] = useState(false);
  const { run, ...state } = useAction(async () => {
    onChange(await api<MessageSettings>('PUT', '/message-settings/rules', { rules }));
    setDone(true);
  });
  const set = (kind: string, channel: MessageChannel, on: boolean) => {
    setDone(false);
    setRules(
      rules.map((rule) =>
        rule.kind === kind
          ? {
              ...rule,
              channels: on
                ? [...rule.channels, channel]
                : rule.channels.filter((item) => item !== channel),
            }
          : rule,
      ),
    );
  };
  return (
    <Card title={t('messageRules')}>
      <p className="text-slate-700">{t('messageRulesHint')}</p>
      <Form onSubmit={() => void run()} submit={t('save')} {...state}>
        {rules.map(({ kind, channels }) => (
          <fieldset key={kind} className="mt-3 border-t border-slate-200 pt-2">
            <legend className="float-start w-full font-medium">{t(`messageKind.${kind}`)}</legend>
            <div className="clear-both flex flex-wrap gap-x-6">
              {MESSAGE_CHANNELS.map((channel) => (
                <Checkbox
                  key={channel}
                  label={t(`channel.${channel}`)}
                  checked={channels.includes(channel)}
                  onChange={({ target }) => set(kind, channel, target.checked)}
                />
              ))}
            </div>
          </fieldset>
        ))}
      </Form>
      <Success>{done && t('saved')}</Success>
    </Card>
  );
}

/** The key of a service. It never comes back from the server. */
function Secret({
  label,
  kept,
  value,
  onChange,
  required,
}: {
  label: string;
  kept: boolean;
  value: string;
  onChange: (value: string) => void;
  required: boolean;
}) {
  const { t } = useTranslation();
  return (
    <Field
      label={label}
      {...(kept && { hint: t('secretKept') })}
      type="password"
      autoComplete="off"
      dir="ltr"
      maxLength={1000}
      value={value}
      onChange={(event) => onChange(event.target.value)}
      required={required && !kept}
    />
  );
}

function Sms({ settings: { sms }, onChange }: Props) {
  const { t } = useTranslation();
  const [values, setValues] = useState(sms);
  const [secret, setSecret] = useState('');
  const [done, setDone] = useState(false);
  const change = (part: Partial<typeof sms>) => {
    setDone(false);
    setValues({ ...values, ...part });
  };
  const { enabled, provider, userId, senderId, accountSid, sender, plugin } = values;
  const { run, ...state } = useAction(async () => {
    const saved = await api<MessageSettings>('PUT', '/message-settings/sms', {
      enabled,
      provider,
      secret,
      ...(provider === 'notifylk'
        ? { userId, senderId }
        : provider === 'twilio'
          ? { accountSid, sender }
          : { plugin }),
    });
    setValues(saved.sms);
    setSecret('');
    onChange(saved);
    setDone(true);
  });
  const kept = sms.hasSecret && sms.provider === provider;
  const text = (key: 'userId' | 'senderId' | 'accountSid' | 'sender') => ({
    value: values[key],
    onChange: (event: { target: { value: string } }) => change({ [key]: event.target.value }),
    dir: 'ltr' as const,
    autoComplete: 'off',
    required: true,
  });
  return (
    <Card title={t('channel.sms')}>
      <p className="text-slate-700">{t('smsHint')}</p>
      <Form onSubmit={() => void run()} submit={t('save')} {...state}>
        <div className="mt-3">
          <Checkbox
            label={t('useSms')}
            checked={enabled}
            onChange={(event) => change({ enabled: event.target.checked })}
          />
        </div>
        <Select
          label={t('smsService')}
          value={provider === 'plugin' ? `plugin:${plugin}` : provider}
          onChange={(event) => {
            setSecret('');
            const [kind, key = ''] = event.target.value.split(':');
            change({ provider: kind as typeof provider, plugin: key });
          }}
        >
          <option value="notifylk">Notify.lk ({t('sriLanka')})</option>
          <option value="twilio">Twilio</option>
          {sms.plugins.map(({ key, name }) => (
            <option key={key} value={`plugin:${key}`}>
              {name}
            </option>
          ))}
          {provider === 'plugin' && !sms.plugins.some(({ key }) => key === plugin) && (
            <option value={`plugin:${plugin}`}>{plugin}</option>
          )}
        </Select>
        {provider === 'plugin' ? (
          <p className="mt-3 text-sm text-slate-600">{t('smsPluginHint')}</p>
        ) : provider === 'notifylk' ? (
          <>
            <Field label="User ID" {...text('userId')} maxLength={200} />
            <Field label="Sender ID" {...text('senderId')} maxLength={20} />
          </>
        ) : (
          <>
            <Field
              label="Account SID"
              {...text('accountSid')}
              pattern="\s*AC[0-9a-fA-F]{32}\s*"
              maxLength={40}
            />
            <Field
              label={t('smsSender')}
              hint={t('smsSenderHint')}
              {...text('sender')}
              maxLength={50}
            />
          </>
        )}
        {provider !== 'plugin' && (
          <Secret
            key={provider}
            label={provider === 'notifylk' ? 'API key' : 'Auth token'}
            kept={kept}
            value={secret}
            onChange={(value) => {
              setDone(false);
              setSecret(value);
            }}
            required={enabled}
          />
        )}
      </Form>
      <Success>{done && t('saved')}</Success>
    </Card>
  );
}

function Whatsapp({ settings: { whatsapp }, onChange }: Props) {
  const { t } = useTranslation();
  const [values, setValues] = useState(whatsapp);
  const [secret, setSecret] = useState('');
  const [done, setDone] = useState(false);
  const change = (part: Partial<typeof whatsapp>) => {
    setDone(false);
    setValues({ ...values, ...part });
  };
  const { enabled, phoneNumberId, locales } = values;
  const { run, ...state } = useAction(async () => {
    const saved = await api<MessageSettings>('PUT', '/message-settings/whatsapp', {
      enabled,
      phoneNumberId,
      locales,
      secret,
    });
    setValues(saved.whatsapp);
    setSecret('');
    onChange(saved);
    setDone(true);
  });
  return (
    <Card title={t('channel.whatsapp')}>
      <p className="text-slate-700">{t('whatsappHint')}</p>
      <Form onSubmit={() => void run()} submit={t('save')} {...state}>
        <div className="mt-3">
          <Checkbox
            label={t('useWhatsapp')}
            checked={enabled}
            onChange={(event) => change({ enabled: event.target.checked })}
          />
        </div>
        <Field
          label="Phone number ID"
          value={phoneNumberId}
          onChange={(event) => change({ phoneNumberId: event.target.value })}
          inputMode="numeric"
          pattern="\s*\d{5,30}\s*"
          dir="ltr"
          autoComplete="off"
          required
        />
        <Secret
          label="Access token"
          kept={whatsapp.hasSecret}
          value={secret}
          onChange={(value) => {
            setDone(false);
            setSecret(value);
          }}
          required={enabled}
        />
        <fieldset className="mt-4">
          <legend className="font-medium">{t('approvedLanguages')}</legend>
          <p className="text-sm text-slate-600">{t('approvedLanguagesHint')}</p>
          {(Object.keys(LOCALES) as Locale[]).map((code) => (
            <Checkbox
              key={code}
              label={<span lang={code}>{LOCALES[code].name}</span>}
              checked={locales.includes(code)}
              // One has to stay.
              disabled={locales.length === 1 && locales.includes(code)}
              onChange={({ target }) =>
                change({
                  locales: target.checked
                    ? [...locales, code]
                    : locales.filter((item) => item !== code),
                })
              }
            />
          ))}
        </fieldset>
      </Form>
      <Success>{done && t('saved')}</Success>
    </Card>
  );
}

function Test({ settings }: { settings: MessageSettings }) {
  const { t } = useTranslation();
  const [sent, setSent] = useState(false);
  const { run, busy, error } = useAction(async (channel: MessageChannel) => {
    setSent(false);
    await api('POST', '/messages/test', { channel });
    setSent(true);
  });
  const on = {
    email: settings.emailEnabled,
    sms: settings.sms.enabled,
    whatsapp: settings.whatsapp.enabled,
  };
  const channels = MESSAGE_CHANNELS.filter((channel) => on[channel]);
  if (channels.length === 0) return null;
  return (
    <Card title={t('testMessage')}>
      <p className="text-slate-700">{t('testMessageHint')}</p>
      <div className="mt-3 flex flex-wrap gap-3">
        {channels.map((channel) => (
          <Button key={channel} disabled={busy} onClick={() => void run(channel)}>
            {t(`channel.${channel}`)}
          </Button>
        ))}
      </div>
      <ErrorMessage error={error} />
      <Success>{sent && t('testSent')}</Success>
    </Card>
  );
}
