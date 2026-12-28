import { useState } from 'react';
import { useTranslation } from 'react-i18next';

interface Column {
  /** Such as 2027-03. */
  month: string;
  value: number | null;
}

/** The next round number above, so that the scale is easy to read. */
function top(values: number[]): number {
  const most = Math.max(2, ...values);
  const size = 10 ** Math.floor(Math.log10(most));
  return [1, 2, 4, 5, 10]
    .map((step) => step * size)
    .find((step) => step >= most && step % 2 === 0)!;
}

/**
 * One number for each month, as columns. The same numbers are in the table below the charts, which
 * is what keyboards and screen readers use.
 */
export function MonthChart({
  title,
  items,
  percent = false,
}: {
  title: string;
  items: Column[];
  percent?: boolean;
}) {
  const { i18n } = useTranslation();
  const [pointed, setPointed] = useState<number | null>(null);
  const number = new Intl.NumberFormat(
    i18n.language,
    percent ? { style: 'percent', maximumFractionDigits: 1 } : {},
  );
  const text = (value: number) => number.format(percent ? value / 100 : value);
  const monthName = (month: string, style: 'long' | 'short') =>
    new Intl.DateTimeFormat(i18n.language, {
      month: style,
      ...(style === 'long' && { year: 'numeric' }),
      timeZone: 'UTC',
    }).format(new Date(`${month}-01T00:00:00Z`));
  const max = percent ? 100 : top(items.map(({ value }) => value ?? 0));
  const shown = items[pointed ?? items.length - 1];
  // Twelve names do not fit side by side on a phone.
  const every = Math.ceil(items.length / 6);
  return (
    <figure className="rounded-lg border border-slate-200 bg-white p-4">
      <figcaption>
        <h3 className="font-medium">{title}</h3>
        {shown && (
          <p>
            <strong className="text-xl">{shown.value === null ? '–' : text(shown.value)}</strong>{' '}
            <span className="text-sm text-slate-600">{monthName(shown.month, 'long')}</span>
          </p>
        )}
      </figcaption>
      <div
        aria-hidden="true"
        className="mt-4 grid grid-cols-[auto_1fr] gap-x-2 text-xs text-slate-600"
      >
        <div className="relative h-32">
          {/* Gives the column its width. */}
          <span className="invisible">{text(max)}</span>
          {[max, max / 2, 0].map((line, index) => (
            <span
              key={line}
              className="absolute end-0 -translate-y-1/2 tabular-nums"
              style={{ top: `${index * 50}%` }}
            >
              {text(line)}
            </span>
          ))}
        </div>
        <div className="relative h-32" onPointerLeave={() => setPointed(null)}>
          {[0, 50, 100].map((line) => (
            <div
              key={line}
              className={`absolute inset-x-0 border-t ${line === 100 ? 'border-slate-400' : 'border-slate-200'}`}
              style={{ top: `${line}%` }}
            />
          ))}
          <div className="absolute inset-0 flex">
            {items.map(({ month, value }, index) => (
              <div
                key={month}
                onPointerEnter={() => setPointed(index)}
                onPointerDown={() => setPointed(index)}
                className="flex flex-1 items-end justify-center"
              >
                {value !== null && value > 0 && (
                  <div
                    className={`w-3/5 max-w-6 rounded-t ${pointed === index ? 'bg-[#1a5cab]' : 'bg-[#257de0]'}`}
                    style={{ height: `max(2px, ${(100 * value) / max}%)` }}
                  />
                )}
              </div>
            ))}
          </div>
        </div>
        <span />
        <div className="mt-1 flex">
          {items.map(({ month }, index) => (
            <span key={month} className="flex flex-1 justify-center">
              <span className="w-0 text-center whitespace-nowrap">
                <span className="inline-block -translate-x-1/2 rtl:translate-x-1/2">
                  {index % every === 0 && monthName(month, 'short')}
                </span>
              </span>
            </span>
          ))}
        </div>
      </div>
    </figure>
  );
}
