import { type Feature, FEATURES, type Plan, type PlanList, toDecimal } from '@coderog/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../api';
import { CurrencySelect } from '../components/choices';
import { AmountField, readAmount, useMoney } from '../components/money';
import {
  Button,
  Card,
  Checkbox,
  ConfirmButton,
  ErrorMessage,
  Field,
  Form,
  LIST,
  LoadState,
  Page,
  Select,
} from '../components/ui';
import { useAction, useLoad } from '../hooks';

export default function Plans() {
  const { t } = useTranslation();
  const { data, error, reload } = useLoad<PlanList>('/plans');
  return (
    <Page title={t('plans')}>
      <p className="mt-3 max-w-prose text-slate-700">{t('plansHint')}</p>
      {!data ? (
        <LoadState error={error} reload={reload} />
      ) : (
        <>
          {data.items.length === 0 ? (
            <p className="mt-6">{t('noPlans')}</p>
          ) : (
            <ul className={LIST}>
              {data.items.map((plan) => (
                <PlanItem key={plan.id} plan={plan} onChange={reload} />
              ))}
            </ul>
          )}
          <Card key={data.items.length} title={t('addPlan')}>
            <PlanForm submit={t('addPlan')} onSaved={reload} />
          </Card>
        </>
      )}
    </Page>
  );
}

function PlanItem({ plan, onChange }: { plan: Plan; onChange: () => void }) {
  const { t, i18n } = useTranslation();
  const money = useMoney();
  const count = new Intl.NumberFormat(i18n.language);
  const [editing, setEditing] = useState(false);
  const remove = useAction(async () => {
    await api('DELETE', `/plans/${plan.id}`);
    onChange();
  });
  const limit = (max: number | null) => (max === null ? t('noLimit') : count.format(max));
  return (
    <li className="p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <bdi className="font-semibold">{plan.name}</bdi>
        <span>
          <bdi className="font-semibold">{money(plan.price, plan.currency)}</bdi>{' '}
          {t(plan.period === 'month' ? 'perMonth' : 'perYear')}
        </span>
      </div>
      <p className="flex flex-wrap gap-x-4 text-sm text-slate-600">
        <span>
          {t('people')}: {limit(plan.maxPeople)}
        </span>
        <span>
          {t('storageMb')}: {limit(plan.maxStorageMb)}
        </span>
        <span>
          {t('organizations')}: {count.format(plan.organizations)}
        </span>
        <span>{plan.features.map((feature) => t(`feature.${feature}`)).join(', ')}</span>
      </p>
      {editing ? (
        <div className="max-w-xl">
          <PlanForm
            initial={plan}
            submit={t('save')}
            onSaved={() => {
              setEditing(false);
              onChange();
            }}
          />
          <div className="mt-3">
            <Button onClick={() => setEditing(false)}>{t('cancel')}</Button>
          </div>
        </div>
      ) : (
        <div className="mt-2 flex flex-wrap gap-2">
          <Button
            aria-label={t('changeNamed', { name: plan.name })}
            onClick={() => setEditing(true)}
          >
            {t('edit')}
          </Button>
          {plan.organizations === 0 && (
            <ConfirmButton
              label={t('deletePlan')}
              busy={remove.busy}
              onConfirm={() => void remove.run()}
            />
          )}
        </div>
      )}
      <ErrorMessage error={remove.error} />
    </li>
  );
}

function PlanForm({
  initial,
  submit,
  onSaved,
}: {
  initial?: Plan;
  submit: string;
  onSaved: () => void;
}) {
  const { t } = useTranslation();
  const [name, setName] = useState(initial?.name ?? '');
  const [currency, setCurrency] = useState(initial?.currency ?? '');
  const [price, setPrice] = useState(initial ? toDecimal(initial.price, initial.currency) : '');
  const [period, setPeriod] = useState<Plan['period']>(initial?.period ?? 'month');
  const [maxPeople, setMaxPeople] = useState(initial?.maxPeople?.toString() ?? '');
  const [maxStorageMb, setMaxStorageMb] = useState(initial?.maxStorageMb?.toString() ?? '');
  const [features, setFeatures] = useState<Feature[]>(initial?.features ?? [...FEATURES]);
  const { run, ...state } = useAction(async () => {
    const input = {
      name,
      currency,
      price: readAmount(price, currency),
      period,
      maxPeople: maxPeople ? Number(maxPeople) : null,
      maxStorageMb: maxStorageMb ? Number(maxStorageMb) : null,
      features,
    };
    await (initial ? api('PUT', `/plans/${initial.id}`, input) : api('POST', '/plans', input));
    onSaved();
  });
  return (
    <Form onSubmit={() => void run()} submit={submit} {...state}>
      <Field
        label={t('name')}
        value={name}
        onChange={(event) => setName(event.target.value)}
        required
        maxLength={100}
      />
      <CurrencySelect value={currency} onChange={setCurrency} />
      <AmountField
        label={t('price')}
        currency={currency}
        value={price}
        onChange={setPrice}
        required
      />
      <Select
        label={t('howOften')}
        value={period}
        onChange={(event) => setPeriod(event.target.value as Plan['period'])}
      >
        <option value="month">{t('perMonth')}</option>
        <option value="year">{t('perYear')}</option>
      </Select>
      <Field
        label={t('mostPeople')}
        hint={t('noLimitHint')}
        type="number"
        min={1}
        value={maxPeople}
        onChange={(event) => setMaxPeople(event.target.value)}
      />
      <Field
        label={t('mostStorage')}
        hint={t('noLimitHint')}
        type="number"
        min={1}
        value={maxStorageMb}
        onChange={(event) => setMaxStorageMb(event.target.value)}
      />
      <fieldset className="mt-4">
        <legend className="font-medium">{t('included')}</legend>
        {FEATURES.map((feature) => (
          <Checkbox
            key={feature}
            label={t(`feature.${feature}`)}
            checked={features.includes(feature)}
            onChange={({ target }) =>
              setFeatures(
                target.checked
                  ? [...features, feature]
                  : features.filter((item) => item !== feature),
              )
            }
          />
        ))}
      </fieldset>
    </Form>
  );
}
