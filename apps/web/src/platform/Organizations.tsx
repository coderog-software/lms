import type { Organization, OrganizationStatus } from '@coderog/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useSearchParams } from 'react-router';
import { Button, buttonStyle, Field, LoadState, More, Page, Select } from '../components/ui';
import { useMore } from '../hooks';

export default function Organizations() {
  const { t } = useTranslation();
  const [params, setParams] = useSearchParams();
  const [text, setText] = useState(params.get('search') ?? '');
  const [status, setStatus] = useState(params.get('status') ?? '');
  const query = new URLSearchParams({
    search: params.get('search') ?? '',
    ...(params.get('status') ? { status: params.get('status')! } : {}),
  });
  const list = useMore<Organization>(`/organizations?${query}`);
  const statuses: OrganizationStatus[] = ['active', 'suspended'];
  return (
    <Page title={t('organizations')}>
      <div className="mt-2 flex flex-wrap items-end justify-between gap-3">
        <form
          role="search"
          className="flex flex-wrap items-end gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            setParams({ ...(text ? { search: text } : {}), ...(status ? { status } : {}) });
          }}
        >
          <Field
            label={t('nameOrAddress')}
            type="search"
            value={text}
            onChange={(event) => setText(event.target.value)}
          />
          <Select
            label={t('status')}
            value={status}
            onChange={(event) => setStatus(event.target.value)}
          >
            <option value="">{t('all')}</option>
            {statuses.map((value) => (
              <option key={value} value={value}>
                {t(`status.${value}`)}
              </option>
            ))}
          </Select>
          <Button type="submit">{t('search')}</Button>
        </form>
        <Link to="/organizations/new" className={buttonStyle('main')}>
          {t('addOrganization')}
        </Link>
      </div>
      {!list.data ? (
        <LoadState error={list.error} reload={list.reload} />
      ) : list.data.items.length === 0 ? (
        <p className="mt-6">{t('nothingFound')}</p>
      ) : (
        <ul className="mt-6 divide-y divide-slate-200 rounded-lg border border-slate-200 bg-white">
          {list.data.items.map((item) => (
            <li key={item.id} className="p-4">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <Link
                  to={`/organizations/${item.id}`}
                  className="min-w-0 py-1 font-semibold break-words underline"
                >
                  <bdi>{item.name}</bdi>
                </Link>
                <span className="text-sm text-slate-600">{t(`status.${item.status}`)}</span>
              </div>
              <p className="text-sm break-all text-slate-600">
                <bdi dir="ltr">{new URL(item.url).host}</bdi>
              </p>
            </li>
          ))}
        </ul>
      )}
      <More list={list} />
    </Page>
  );
}
