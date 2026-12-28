import { useTranslation } from 'react-i18next';
import { useCan } from '../session';
import { SectionMenu } from './ui';

export function ReportMenu() {
  const { t } = useTranslation();
  const can = useCan();
  return (
    <SectionMenu
      label={t('reports')}
      items={[
        ['/reports', t('overview')],
        ...(can('reports.manage')
          ? ([
              ['/reports/terms', t('reportCards')],
              ['/reports/settings', t('settings')],
            ] as [string, string][])
          : []),
      ]}
    />
  );
}
