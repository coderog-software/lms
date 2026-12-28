import {
  PERMISSIONS,
  PRESET_ROLE_KEYS,
  presetRole,
  type CustomRole,
  type Permission,
  type PresetRoleKey,
  type RoleList,
} from '@coderog/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate, useParams, useSearchParams } from 'react-router';
import { api, ApiError } from '../api';
import {
  Card,
  Checkbox,
  ConfirmButton,
  ErrorMessage,
  Field,
  Form,
  LoadState,
  Page,
} from '../components/ui';
import { useAction, useLoad } from '../hooks';
import { useCan } from '../session';

export default function RoleEditor() {
  const { t } = useTranslation();
  const { id } = useParams();
  const [params] = useSearchParams();
  const { data, error, reload } = useLoad<RoleList>('/roles');
  const title = id ? t('editRole') : t('createRole');
  const role = data?.custom.find((item) => item.id === id);
  if (!data || (id && !role)) {
    return (
      <Page key="loading" title={title}>
        <LoadState error={data ? new ApiError('role_not_found') : error} reload={reload} />
      </Page>
    );
  }
  const from = PRESET_ROLE_KEYS.find((key) => key === params.get('from'));
  return (
    <Page key="ready" title={title}>
      <Editor role={role} copyOf={from} />
    </Page>
  );
}

function Editor({
  role,
  copyOf,
}: {
  role: CustomRole | undefined;
  copyOf: PresetRoleKey | undefined;
}) {
  const { t } = useTranslation();
  const can = useCan();
  const navigate = useNavigate();
  const [name, setName] = useState(role?.name ?? '');
  const [description, setDescription] = useState(role?.description ?? '');
  const [chosen, setChosen] = useState<readonly Permission[]>(
    role?.permissions ?? (copyOf ? presetRole(copyOf).permissions : []),
  );
  // Ownership comes only with the owner role. Nobody can give what they do not have.
  const offered = PERMISSIONS.filter((item) => item !== 'organization.own' && can(item));

  const save = useAction(async () => {
    const input = {
      name,
      description,
      permissions: chosen.filter((item) => offered.includes(item)),
    };
    await (role ? api('PUT', `/roles/${role.id}`, input) : api('POST', '/roles', input));
    await navigate('/roles');
  });
  const remove = useAction(async () => {
    if (!role) return;
    await api('DELETE', `/roles/${role.id}`);
    await navigate('/roles');
  });
  return (
    <Card>
      <Form onSubmit={() => void save.run()} submit={t('save')} {...save}>
        <Field
          label={t('roleName')}
          value={name}
          onChange={(event) => setName(event.target.value)}
          required
          maxLength={80}
        />
        <Field
          label={t('description')}
          value={description}
          onChange={(event) => setDescription(event.target.value)}
          maxLength={300}
        />
        <fieldset className="mt-5">
          <legend className="font-medium">{t('permissions')}</legend>
          {offered.map((permission) => (
            <Checkbox
              key={permission}
              label={t(`permission.${permission}`)}
              checked={chosen.includes(permission)}
              onChange={(event) =>
                setChosen(
                  event.target.checked
                    ? [...chosen, permission]
                    : chosen.filter((item) => item !== permission),
                )
              }
            />
          ))}
        </fieldset>
        {role && role.memberCount > 0 && (
          <p className="mt-3 text-sm text-slate-600">
            {t('roleChangeNote')} {t('memberCount', { number: role.memberCount })}
          </p>
        )}
      </Form>
      {role && (
        <div className="mt-6 border-t border-slate-200 pt-4">
          <ConfirmButton
            label={t('deleteRole')}
            busy={remove.busy}
            onConfirm={() => void remove.run()}
          />
          <ErrorMessage error={remove.error} />
        </div>
      )}
    </Card>
  );
}
