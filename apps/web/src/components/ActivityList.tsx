import type { AuditList, PlatformAuditList } from '@coderog/contracts';
import { useTranslation } from 'react-i18next';
import { useDateTime, useMore } from '../hooks';
import { textFor, type TextKey } from '../i18n';
import { LoadState, More, Page } from './ui';

export function ActivityList({ intro }: { intro: TextKey }) {
  const { t } = useTranslation();
  const dateTime = useDateTime();
  const list = useMore<(AuditList | PlatformAuditList)['items'][number]>('/audit-logs?');
  return (
    <Page title={t('activity')}>
      <p className="mt-3 max-w-prose text-slate-700">{t(intro)}</p>
      {!list.data ? (
        <LoadState error={list.error} reload={list.reload} />
      ) : (
        <ul className="mt-6 divide-y divide-slate-200 rounded-lg border border-slate-200 bg-white">
          {list.data.items.map((entry) => (
            <li key={entry.id} className="p-4">
              <p className="font-medium">{textFor('audit', entry.action, 'activity')}</p>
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
      <More list={list} />
    </Page>
  );
}
