import type { SentMessage } from '@coderog/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../../api';
import { MessageMenu } from '../../components/MessageMenu';
import { Button, ErrorMessage, Filters, LIST, LoadState, More, Page } from '../../components/ui';
import { useAction, useDateTime, useMore } from '../../hooks';

const SHOW = ['all', 'failed', 'waiting'] as const;

/** What went out, and what did not. */
export default function Sent() {
  const { t } = useTranslation();
  const dateTime = useDateTime();
  const [show, setShow] = useState<(typeof SHOW)[number]>('all');
  const list = useMore<SentMessage>(`/messages?show=${show}`);
  const { data, error, reload } = list;
  const retry = useAction(async (id: string) => {
    await api('POST', `/messages/${id}/retry`);
    reload();
  });
  return (
    <Page title={t('messages')}>
      <MessageMenu />
      <Filters
        label={t('status')}
        items={SHOW.map((item) => [item, item === 'all' ? t('all') : t(`showMessages.${item}`)])}
        value={show}
        onChange={setShow}
      />
      <ErrorMessage error={retry.error} />
      {!data ? (
        <LoadState error={error} reload={reload} />
      ) : data.items.length === 0 ? (
        <p className="mt-4">{t(show === 'all' ? 'noMessages' : 'nothingFound')}</p>
      ) : (
        <ul className={`${LIST} max-w-3xl`}>
          {data.items.map((message) => (
            <li key={message.id} className="p-4">
              <div className="flex flex-wrap items-baseline justify-between gap-x-4">
                <bdi className="min-w-0 font-medium break-words">{message.subject}</bdi>
                <span
                  className={`text-sm font-medium ${message.status === 'failed' ? 'text-red-800' : ''}`}
                >
                  {t(`messageStatus.${message.status}`)}
                </span>
              </div>
              <p className="flex flex-wrap gap-x-4 text-sm text-slate-600">
                <bdi>{message.personName}</bdi>
                <span className="min-w-0 break-words">
                  {t(`channel.${message.channel}`)}: <bdi dir="ltr">{message.address}</bdi>
                </span>
                <span>{dateTime(message.sentAt ?? message.createdAt)}</span>
              </p>
              {message.error && (
                // What the service said, in its own language.
                <p dir="auto" className="mt-1 text-sm break-words text-red-800">
                  {message.error}
                </p>
              )}
              {message.status === 'failed' && (
                <div className="mt-2">
                  <Button disabled={retry.busy} onClick={() => void retry.run(message.id)}>
                    {t('sendAgain')}
                  </Button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      <More list={list} />
    </Page>
  );
}
