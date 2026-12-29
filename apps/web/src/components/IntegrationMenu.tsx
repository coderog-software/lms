import type { LocalTexts } from '@coderog/contracts';
import { useTranslation } from 'react-i18next';
import { useCan, useSite } from '../session';
import { SectionMenu } from './ui';

export function IntegrationMenu() {
  const { t } = useTranslation();
  const { site } = useSite();
  const can = useCan();
  return (
    <SectionMenu
      label={t('integrations')}
      items={[
        ['/integrations', t('services')],
        ...(site.ownDomains && can('organization.manage')
          ? [['/integrations/domains', t('webAddresses')] as [string, string]]
          : []),
        ['/integrations/keys', t('apiKeys')],
        ['/integrations/webhooks', t('webhooks')],
      ]}
    />
  );
}

/** Texts of services and plugins come with them. Not each has every language. */
export function useLocalText(): (texts: LocalTexts) => string {
  const { i18n } = useTranslation();
  return (texts) => texts[i18n.language] ?? texts.en ?? '';
}
