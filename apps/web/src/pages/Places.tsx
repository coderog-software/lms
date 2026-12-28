import type { OrgUnit, OrgUnitInput, OrgUnitKind, OrgUnitList } from '@coderog/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../api';
import { CountrySelect, CurrencySelect, TimeZoneSelect } from '../components/choices';
import {
  Button,
  Card,
  ConfirmButton,
  ErrorMessage,
  Field,
  Form,
  LoadState,
  Page,
  Select,
} from '../components/ui';
import { useAction, useLoad } from '../hooks';

const NEW: OrgUnitInput = {
  kind: 'branch',
  name: '',
  parentId: null,
  countryCode: null,
  timeZone: null,
  currency: null,
};
const KINDS: OrgUnitKind[] = ['country', 'region', 'branch'];

/** Countries, regions and branches, each one under the place it belongs to. */
export default function Places() {
  const { t } = useTranslation();
  const { data, error, reload } = useLoad<OrgUnitList>('/organization/units');
  /** The id of the place in the form, or `new`. */
  const [open, setOpen] = useState<string | null>(null);
  const remove = useAction(async (id: string) => {
    await api('DELETE', `/organization/units/${id}`);
    reload();
  });
  const close = () => setOpen(null);
  const saved = () => {
    close();
    reload();
  };
  return (
    <Page title={t('places')}>
      <p className="mt-3 max-w-prose text-slate-700">{t('placesIntro')}</p>
      {!data ? (
        <LoadState error={error} reload={reload} />
      ) : (
        <>
          <ul className="mt-6 divide-y divide-slate-200 rounded-lg border border-slate-200 bg-white">
            {inOrder(data.items).map(({ unit, depth }) => (
              <li
                key={unit.id}
                className="p-4"
                style={{ paddingInlineStart: `${1 + Math.min(depth, 4) * 1.25}rem` }}
              >
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <p className="font-semibold">
                      <bdi>{unit.name}</bdi>
                    </p>
                    <p className="text-sm text-slate-600">{t(`kind.${unit.kind}`)}</p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      aria-label={`${t('edit')} ${unit.name}`}
                      onClick={() => setOpen(unit.id)}
                    >
                      {t('edit')}
                    </Button>
                    <ConfirmButton
                      label={t('remove')}
                      busy={remove.busy}
                      onConfirm={() => void remove.run(unit.id)}
                    />
                  </div>
                </div>
                {open === unit.id && (
                  <PlaceForm units={data.items} unit={unit} onSaved={saved} onCancel={close} />
                )}
              </li>
            ))}
          </ul>
          <ErrorMessage error={remove.error} />
          {open === 'new' ? (
            <Card title={t('addPlace')}>
              <PlaceForm units={data.items} onSaved={saved} onCancel={close} />
            </Card>
          ) : (
            <div className="mt-4">
              <Button kind="main" onClick={() => setOpen('new')}>
                {t('addPlace')}
              </Button>
            </div>
          )}
        </>
      )}
    </Page>
  );
}

function PlaceForm({
  units,
  unit,
  onSaved,
  onCancel,
}: {
  units: OrgUnit[];
  unit?: OrgUnit;
  onSaved: () => void;
  onCancel: () => void;
}) {
  const { t } = useTranslation();
  const [values, setValues] = useState<OrgUnitInput>(unit ?? NEW);
  const change = (part: Partial<OrgUnitInput>) => setValues({ ...values, ...part });
  const { run, ...state } = useAction(async () => {
    const { kind, name, parentId, countryCode, timeZone, currency } = values;
    const input = { kind, name, parentId, countryCode, timeZone, currency };
    if (unit) await api('PUT', `/organization/units/${unit.id}`, input);
    else await api('POST', '/organization/units', input);
    onSaved();
  });
  const parents =
    values.kind === 'country'
      ? []
      : inOrder(units).filter(
          ({ unit: other }) =>
            other.kind !== 'branch' && !(unit && isInside(units, other.id, unit.id)),
        );
  return (
    <Form onSubmit={() => void run()} submit={t('save')} {...state}>
      <Select
        label={t('kind')}
        value={values.kind}
        onChange={(event) => change({ kind: event.target.value as OrgUnitKind, parentId: null })}
      >
        {KINDS.map((kind) => (
          <option key={kind} value={kind}>
            {t(`kind.${kind}`)}
          </option>
        ))}
      </Select>
      <Field
        label={t('name')}
        value={values.name}
        onChange={(event) => change({ name: event.target.value })}
        required
        maxLength={200}
      />
      {parents.length > 0 && (
        <Select
          label={t('partOf')}
          value={values.parentId ?? ''}
          onChange={(event) => change({ parentId: event.target.value || null })}
        >
          <option value="">{t('wholeOrganization')}</option>
          {parents.map(({ unit: other }) => (
            <option key={other.id} value={other.id}>
              {other.name}
            </option>
          ))}
        </Select>
      )}
      <CountrySelect
        value={values.countryCode ?? ''}
        empty={t('inherited')}
        onChange={(value) => change({ countryCode: value || null })}
      />
      <TimeZoneSelect
        value={values.timeZone ?? ''}
        empty={t('inherited')}
        onChange={(value) => change({ timeZone: value || null })}
      />
      <CurrencySelect
        value={values.currency ?? ''}
        empty={t('inherited')}
        onChange={(value) => change({ currency: value || null })}
      />
      <div className="mt-4">
        <Button onClick={onCancel}>{t('cancel')}</Button>
      </div>
    </Form>
  );
}

/** Every place directly after the one it belongs to. */
function inOrder(
  units: OrgUnit[],
  parentId: string | null = null,
  depth = 0,
): { unit: OrgUnit; depth: number }[] {
  return units
    .filter((unit) => unit.parentId === parentId)
    .flatMap((unit) => [{ unit, depth }, ...inOrder(units, unit.id, depth + 1)]);
}

/** Whether a place is `outer` itself or anywhere below it. */
function isInside(units: OrgUnit[], id: string | null, outer: string): boolean {
  if (id === null) return false;
  if (id === outer) return true;
  return isInside(units, units.find((unit) => unit.id === id)?.parentId ?? null, outer);
}
