import { useTranslation } from 'react-i18next';
import { AssignmentName } from '../components/AssignmentName';
import { Branches } from '../components/Branches';
import { Page } from '../components/ui';
import { useSession, useSite } from '../session';

export function Home() {
  const { t } = useTranslation();
  const site = useSite();
  const { session } = useSession();
  if (session) {
    return (
      <Page first title={t('hello', { name: session.user.displayName })}>
        <p className="mt-3 max-w-prose text-slate-700">{t('coursesSoon')}</p>
        <h2 className="mt-8 text-lg font-semibold">{t('yourRoles')}</h2>
        <ul className="mt-2 list-inside list-disc">
          {session.assignments.map((assignment) => (
            <li key={assignment.id}>
              <AssignmentName assignment={assignment} />
            </li>
          ))}
        </ul>
      </Page>
    );
  }
  return (
    <Page first title={t('welcome', { name: site.name })}>
      <p className="mt-3 max-w-prose text-slate-700">{t('coursesSoon')}</p>
      {site.type !== 'individual_tutor' && <Branches />}
    </Page>
  );
}
