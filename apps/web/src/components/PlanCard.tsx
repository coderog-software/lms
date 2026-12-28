import type { PlanUsage } from '@coderog/contracts';
import { useTranslation } from 'react-i18next';
import { useLoad } from '../hooks';
import { useDay } from './money';
import { Card, Details } from './ui';

/** The plan of this organization. Shows nothing where there are no plans. */
export function PlanCard() {
  const { t, i18n } = useTranslation();
  const day = useDay();
  const { data } = useLoad<PlanUsage>('/organization/plan');
  if (!data?.name) return null;
  const count = new Intl.NumberFormat(i18n.language);
  const of = (used: number, max: number | null) =>
    max === null
      ? count.format(used)
      : t('usedOf', { used: count.format(used), max: count.format(max) });
  return (
    <Card title={t('plan')}>
      {data.state !== 'active' && (
        <p className="mb-4 rounded border border-amber-400 bg-amber-50 p-3">
          {data.state === 'late' && data.stopsOn
            ? t('planLate', { day: day(data.stopsOn) })
            : t('planStopped')}
        </p>
      )}
      <Details
        items={[
          [t('plan'), data.name],
          [t('people'), of(data.people, data.maxPeople)],
          [t('storageMb'), of(data.storageMb, data.maxStorageMb)],
          ...(data.paidUntil ? [[t('paidUntil'), day(data.paidUntil)] as [string, string]] : []),
          ...(data.missingFeatures.length > 0
            ? [
                [
                  t('notIncluded'),
                  data.missingFeatures.map((feature) => t(`feature.${feature}`)).join(', '),
                ] as [string, string],
              ]
            : []),
        ]}
      />
    </Card>
  );
}
