import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { download } from '../api';
import { useAction } from '../hooks';
import { today } from './money';
import { Button, ErrorMessage, Field, Form } from './ui';

/** Saves a file for Excel and other spreadsheets. */
export function ExportButton({ label, path }: { label: string; path: string }) {
  const { run, busy, error } = useAction(() => download(path));
  return (
    <div className="mt-4">
      <Button disabled={busy} onClick={() => void run()}>
        {label}
      </Button>
      <ErrorMessage error={error} />
    </div>
  );
}

/** The same for a period of at most a year. `path` ends with a question mark or an ampersand. */
export function ExportPeriod({ label, path }: { label: string; path: string }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [from, setFrom] = useState(() => `${today().slice(0, 7)}-01`);
  const [to, setTo] = useState(today);
  const { run, ...state } = useAction(() => download(`${path}from=${from}&to=${to}`));
  if (!open) {
    return (
      <div className="mt-4">
        <Button onClick={() => setOpen(true)}>{label}</Button>
      </div>
    );
  }
  return (
    <section
      aria-label={label}
      className="mt-4 max-w-2xl rounded border border-slate-200 bg-slate-50 p-4"
    >
      <p>{t('exportHint')}</p>
      <Form onSubmit={() => void run()} submit={label} {...state}>
        <div className="grid gap-x-4 sm:grid-cols-2">
          <Field
            label={t('firstDay')}
            type="date"
            value={from}
            max={to}
            onChange={(event) => setFrom(event.target.value)}
            required
          />
          <Field
            label={t('lastDay')}
            type="date"
            value={to}
            min={from}
            onChange={(event) => setTo(event.target.value)}
            required
          />
        </div>
      </Form>
    </section>
  );
}
