import type { AuditList } from '@coderog/contracts';
import { useTranslation } from 'react-i18next';
import { api } from '../api';
import { Button, ErrorMessage, LoadState, Page, useDateTime } from '../components/ui';
import { useAction, useLoad } from '../hooks';

export default function Activity() {
  const { t } = useTranslation();
  const dateTime = useDateTime();
  const { data, error, reload, setData } = useLoad<AuditList>('/audit-logs');
  const more = useAction(async () => {
    if (!data?.nextCursor) return;
    const next = await api<AuditList>('GET', `/audit-logs?cursor=${data.nextCursor}`);
    setData({ items: [...data.items, ...next.items], nextCursor: next.nextCursor });
  });
  return (
    <Page title={t('activity')}>
      <p className="mt-3 max-w-prose text-slate-700">{t('activityIntro')}</p>
      {!data ? (
        <LoadState error={error} reload={reload} />
      ) : (
        <ul className="mt-6 divide-y divide-slate-200 rounded-lg border border-slate-200 bg-white">
          {data.items.map((entry) => (
            <li key={entry.id} className="p-4">
              <p className="font-medium">{t(`audit.${entry.action}`)}</p>
              <p className="text-sm text-slate-700">
                {entry.actorName && (
                  <>
                    {t('by')} <bdi>{entry.actorName}</bdi>
                  </>
                )}
                {entry.actorName && entry.targetName && ' · '}
                {entry.targetName && (
                  <>
                    {t('about')} <bdi>{entry.targetName}</bdi>
                  </>
                )}
              </p>
              <p className="text-sm text-slate-600">
                {dateTime(entry.createdAt)}
                {entry.ipAddress && (
                  <>
                    {' · '}
                    <bdi dir="ltr">{entry.ipAddress}</bdi>
                  </>
                )}
              </p>
            </li>
          ))}
        </ul>
      )}
      {data?.nextCursor && (
        <div className="mt-4">
          <Button disabled={more.busy} onClick={() => void more.run()}>
            {t('showMore')}
          </Button>
        </div>
      )}
      <ErrorMessage error={more.error} />
    </Page>
  );
}
