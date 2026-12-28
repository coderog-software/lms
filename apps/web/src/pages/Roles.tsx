import type { Permission, RoleList } from '@coderog/contracts';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { buttonStyle, LoadState, Page } from '../components/ui';
import { useLoad } from '../hooks';
import { useCan } from '../session';

export default function Roles() {
  const { t } = useTranslation();
  const editable = useCan()('roles.manage');
  const { data, error, reload } = useLoad<RoleList>('/roles');
  return (
    <Page title={t('roles')}>
      <p className="mt-3 max-w-prose text-slate-700">{t('rolesIntro')}</p>
      {!data ? (
        <LoadState error={error} reload={reload} />
      ) : (
        <>
          <div className="mt-8 flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-lg font-semibold">{t('customRoles')}</h2>
            {editable && (
              <Link to="/roles/new" className={buttonStyle('main')}>
                {t('createRole')}
              </Link>
            )}
          </div>
          {data.custom.length === 0 && <p className="mt-2">{t('noCustomRoles')}</p>}
          <ul className="mt-3 grid gap-4 sm:grid-cols-2">
            {data.custom.map((role) => (
              <RoleCard key={role.id} name={role.name} permissions={role.permissions}>
                {role.description && <p className="mt-1">{role.description}</p>}
                <p className="mt-1 text-sm text-slate-600">
                  {t('memberCount', { number: role.memberCount })}
                </p>
                {editable && (
                  <Link to={`/roles/${role.id}`} className="mt-2 inline-block py-2 underline">
                    {t('edit')} <span className="sr-only">{role.name}</span>
                  </Link>
                )}
              </RoleCard>
            ))}
          </ul>
          <h2 className="mt-8 text-lg font-semibold">{t('presetRoles')}</h2>
          <ul className="mt-3 grid gap-4 sm:grid-cols-2">
            {data.presets.map(({ key, permissions }) => (
              <RoleCard key={key} name={t(`role.${key}`)} permissions={permissions}>
                {editable && (
                  <Link to={`/roles/new?from=${key}`} className="mt-2 inline-block py-2 underline">
                    {t('copyRole')} <span className="sr-only">{t(`role.${key}`)}</span>
                  </Link>
                )}
              </RoleCard>
            ))}
          </ul>
        </>
      )}
    </Page>
  );
}

function RoleCard({
  name,
  permissions,
  children,
}: {
  name: string;
  permissions: Permission[];
  children: React.ReactNode;
}) {
  const { t } = useTranslation();
  return (
    <li className="rounded-lg border border-slate-200 bg-white p-4">
      <h3 className="font-semibold">
        <bdi>{name}</bdi>
      </h3>
      {permissions.length === 0 ? (
        <p className="mt-1 text-sm text-slate-600">{t('noPermissions')}</p>
      ) : (
        <ul className="mt-1 list-inside list-disc text-sm text-slate-700">
          {permissions.map((permission) => (
            <li key={permission}>{t(`permission.${permission}`)}</li>
          ))}
        </ul>
      )}
      {children}
    </li>
  );
}
