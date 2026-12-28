import { useTranslation } from 'react-i18next';
import { SectionMenu } from './ui';

export function MessageMenu() {
  const { t } = useTranslation();
  return (
    <SectionMenu
      label={t('messages')}
      items={[
        ['/messages', t('sentMessages')],
        ['/messages/texts', t('messageTexts')],
        ['/messages/settings', t('settings')],
      ]}
    />
  );
}
