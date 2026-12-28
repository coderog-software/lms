import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router';
import { ExportPeriod } from '../../components/Export';
import { InvoiceList } from '../../components/InvoiceList';
import { FinanceMenu } from '../../components/money';
import { Button, Field, Filters, Page } from '../../components/ui';

const SHOW = ['all', 'open', 'overdue', 'paid', 'void'] as const;

export default function Invoices() {
  const { t } = useTranslation();
  const [params, setParams] = useSearchParams();
  const search = params.get('search') ?? '';
  const show = SHOW.find((item) => item === params.get('show')) ?? 'all';
  const [text, setText] = useState(search);
  const change = (next: { search?: string; show?: string }) => {
    const { search: words, show: state } = { search, show, ...next };
    setParams({ ...(words && { search: words }), ...(state !== 'all' && { show: state }) });
  };
  return (
    <Page title={t('invoices')}>
      <FinanceMenu />
      <form
        role="search"
        className="flex flex-wrap items-end gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          change({ search: text });
        }}
      >
        <Field
          label={t('nameOrNumber')}
          type="search"
          value={text}
          onChange={(event) => setText(event.target.value)}
        />
        <Button type="submit">{t('search')}</Button>
      </form>
      <Filters
        label={t('status')}
        items={SHOW.map((item) => [item, item === 'all' ? t('all') : t(`invoiceState.${item}`)])}
        value={show}
        onChange={(value) => change({ show: value })}
      />
      <InvoiceList query={`show=${show}&search=${encodeURIComponent(search)}`} withStudent />
      <ExportPeriod label={t('exportFile')} path="/exports/invoices?" />
    </Page>
  );
}
