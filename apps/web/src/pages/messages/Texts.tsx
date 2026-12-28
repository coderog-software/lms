import {
  type Locale,
  MESSAGE_KINDS,
  MESSAGE_VALUES,
  type MessageKind,
  type MessageTemplate,
  type MessageTemplateList,
} from '@coderog/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../../api';
import { LanguageSelect } from '../../components/choices';
import { MessageMenu } from '../../components/MessageMenu';
import {
  Card,
  ConfirmButton,
  CopyBox,
  Details,
  ErrorMessage,
  Field,
  Form,
  LoadState,
  Page,
  Select,
  Success,
  TextArea,
} from '../../components/ui';
import { useAction, useLoad } from '../../hooks';
import { useSite } from '../../session';

const KINDS = MESSAGE_KINDS.filter((kind) => kind !== 'test');

/** The words of every message, in every language of the organization. */
export default function Texts() {
  const { t } = useTranslation();
  const { site } = useSite();
  const [locale, setLocale] = useState<Locale>(site.defaultLocale);
  const [kind, setKind] = useState<MessageKind>('announcement');
  const { data, error, reload } = useLoad<MessageTemplateList>(
    `/message-templates?locale=${locale}`,
  );
  const template = data?.items.find((item) => item.kind === kind);
  return (
    <Page title={t('messageTexts')}>
      <MessageMenu />
      <div className="grid max-w-2xl gap-x-4 sm:grid-cols-2">
        <Select
          label={t('message')}
          value={kind}
          onChange={(event) => setKind(event.target.value as MessageKind)}
        >
          {KINDS.map((item) => (
            <option key={item} value={item}>
              {t(`messageKind.${item}`)}
            </option>
          ))}
        </Select>
        <LanguageSelect
          label={t('language')}
          locales={site.enabledLocales}
          value={locale}
          onChange={setLocale}
        />
      </div>
      {template ? (
        <Edit key={`${kind} ${locale} ${template.custom}`} template={template} reload={reload} />
      ) : (
        <LoadState error={error} reload={reload} />
      )}
    </Page>
  );
}

function Edit({ template, reload }: { template: MessageTemplate; reload: () => void }) {
  const { t } = useTranslation();
  const { kind, locale, custom, whatsapp } = template;
  const path = `/message-templates/${kind}/${locale}`;
  const [values, setValues] = useState({
    emailSubject: template.emailSubject,
    emailText: template.emailText,
    smsText: template.smsText,
  });
  const [done, setDone] = useState(false);
  const change = (part: Partial<typeof values>) => {
    setDone(false);
    setValues({ ...values, ...part });
  };
  const { run, ...state } = useAction(async () => {
    await api('PUT', path, values);
    setDone(true);
    reload();
  });
  const reset = useAction(async () => {
    await api('DELETE', path);
    reload();
  });
  return (
    <>
      <Card title={t(`messageKind.${kind}`)}>
        <p className="text-slate-700">{t('valuesHint')}</p>
        <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1">
          {MESSAGE_VALUES[kind].map((name) => (
            <li key={name}>
              <bdi dir="ltr" className="font-mono text-sm">
                {`{${name}}`}
              </bdi>{' '}
              {t(`messageValue.${name}`)}
            </li>
          ))}
        </ul>
        <Form onSubmit={() => void run()} submit={t('save')} {...state}>
          <Field
            label={t('emailSubject')}
            lang={locale}
            dir="auto"
            value={values.emailSubject}
            onChange={(event) => change({ emailSubject: event.target.value })}
            maxLength={200}
            required
          />
          <TextArea
            label={t('emailText')}
            lang={locale}
            rows={8}
            value={values.emailText}
            onChange={(event) => change({ emailText: event.target.value })}
            maxLength={5000}
            required
          />
          <TextArea
            label={t('smsText')}
            hint={t('smsTextHint')}
            lang={locale}
            rows={3}
            value={values.smsText}
            onChange={(event) => change({ smsText: event.target.value })}
            maxLength={500}
            required
          />
        </Form>
        <Success>{done && t('saved')}</Success>
        {custom && (
          <div className="mt-4">
            <ConfirmButton
              label={t('usualText')}
              busy={reset.busy}
              onConfirm={() => void reset.run()}
            />
          </div>
        )}
        <ErrorMessage error={reset.error} />
      </Card>
      <Card title={t('whatsappTemplate')}>
        <p className="mb-3 text-slate-700">{t('whatsappTemplateHint')}</p>
        <Details
          items={[
            [t('name'), whatsapp.name],
            [t('language'), whatsapp.language],
          ]}
        />
        <CopyBox label={t('message')} text={whatsapp.text} />
      </Card>
    </>
  );
}
