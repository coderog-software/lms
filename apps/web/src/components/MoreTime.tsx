import type { Attempt } from '@coderog/contracts';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../api';
import { useAction } from '../hooks';
import { Button, Form, Select } from './ui';

const DAY = 1440;
const CHOICES = [5, 10, 15, 30, 60, 120, DAY, 3 * DAY, 7 * DAY, 14 * DAY];

/** Gives one student more time, also after the work was handed in. */
export function MoreTime({
  submissionId,
  name,
  days,
  handedIn,
  onDone,
}: {
  submissionId: string;
  name: string;
  /** Start with days rather than minutes. */
  days: boolean;
  handedIn: boolean;
  onDone: (attempt: Attempt) => void;
}) {
  const { t, i18n } = useTranslation();
  const [open, setOpen] = useState(false);
  const [minutes, setMinutes] = useState(days ? DAY : 10);
  const { run, ...state } = useAction(async () => {
    onDone(await api<Attempt>('POST', `/submissions/${submissionId}/extension`, { minutes }));
    setOpen(false);
  });
  const length = (value: number) => {
    const [unit, size] =
      value >= DAY
        ? (['day', DAY] as const)
        : value >= 60
          ? (['hour', 60] as const)
          : (['minute', 1] as const);
    return new Intl.NumberFormat(i18n.language, {
      style: 'unit',
      unit,
      unitDisplay: 'long',
    }).format(value / size);
  };
  return (
    <>
      <Button aria-expanded={open} onClick={() => setOpen(!open)}>
        {t(handedIn ? 'giveBack' : 'moreTime')}
        <span className="sr-only">: {name}</span>
      </Button>
      {open && (
        <div className="mt-2 basis-full rounded border border-slate-200 bg-slate-50 p-4">
          {handedIn && <p>{t('giveBackHint')}</p>}
          <Form onSubmit={() => void run()} submit={t('moreTime')} {...state}>
            <Select
              label={t('extraTime')}
              value={minutes}
              onChange={(event) => setMinutes(Number(event.target.value))}
            >
              {CHOICES.map((value) => (
                <option key={value} value={value}>
                  {length(value)}
                </option>
              ))}
            </Select>
          </Form>
        </div>
      )}
    </>
  );
}
