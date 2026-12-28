import type { Invoice } from '@coderog/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { useMore } from '../hooks';
import { InvoiceRow } from './InvoiceList';
import { Button, Checkbox, LIST, LoadState, More } from './ui';

/** Invoices of one student, with a way to pay the open ones. */
export function MyInvoices({ child }: { child?: string }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const list = useMore<Invoice>(`/learning/invoices?${child ? `studentId=${child}` : ''}`);
  const [left, setLeft] = useState<string[]>([]);
  if (!list.data) return <LoadState error={list.error} reload={list.reload} />;
  const { items } = list.data;
  if (items.length === 0) return <p className="mt-4">{t('noInvoices')}</p>;
  // Everything is chosen until someone leaves something out.
  const open = items.filter(({ state }) => state === 'open');
  const chosen = open.filter(({ id }) => !left.includes(id)).map(({ id }) => id);
  return (
    <>
      {open.length > 0 && (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void navigate(`/fees/pay?invoices=${chosen.join()}`);
          }}
        >
          {open.length > 1 && (
            <fieldset className="mt-4">
              <legend className="font-medium">{t('choosePayable')}</legend>
              {open.map((invoice) => (
                <Checkbox
                  key={invoice.id}
                  label={
                    <>
                      <bdi>{invoice.number}</bdi> · <bdi>{invoice.title}</bdi>
                    </>
                  }
                  checked={chosen.includes(invoice.id)}
                  onChange={({ target }) =>
                    setLeft(
                      target.checked
                        ? left.filter((id) => id !== invoice.id)
                        : [...left, invoice.id],
                    )
                  }
                />
              ))}
            </fieldset>
          )}
          <div className="mt-4">
            <Button type="submit" kind="main" disabled={chosen.length === 0}>
              {t('payNow')}
            </Button>
          </div>
        </form>
      )}
      <ul className={LIST}>
        {items.map((invoice) => (
          <InvoiceRow
            key={invoice.id}
            invoice={invoice}
            to={`/fees/${invoice.id}`}
            withStudent={false}
          />
        ))}
      </ul>
      <More list={list} />
    </>
  );
}
