import { useTranslation } from 'react-i18next';

/** For addresses without a site, and for sites that are closed for now. */
export function Unavailable({ reason }: { reason: 'tenant_not_found' | 'tenant_suspended' }) {
  const { t } = useTranslation();
  return (
    <main className="mx-auto max-w-xl px-4 py-16 text-slate-900">
      <h1 className="text-2xl font-bold">{t(`unavailable.${reason}`)}</h1>
      <p className="mt-3">{t(`unavailable.${reason}.hint`)}</p>
    </main>
  );
}
