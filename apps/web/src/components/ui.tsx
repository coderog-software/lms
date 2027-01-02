import {
  type ComponentProps,
  Fragment,
  type ReactNode,
  type SubmitEvent,
  useEffect,
  useId,
  useRef,
  useState,
} from 'react';
import { useTranslation } from 'react-i18next';
import { NavLink } from 'react-router';
import type { ApiError } from '../api';
import { textFor } from '../i18n';
import type { useMore } from '../hooks';
import { useApp } from '../session';

/** A screen with its title. Moves focus there, so a screen reader announces the new page. */
export function Page({
  title,
  first = false,
  children,
}: {
  title: string;
  /** The first page: its browser tab shows only the organization's name. */
  first?: boolean;
  children: ReactNode;
}) {
  const { name } = useApp();
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    document.title = first ? name : `${title} · ${name}`;
  }, [first, title, name]);
  useEffect(() => heading.current?.focus(), []);
  return (
    <>
      <h1 ref={heading} tabIndex={-1} className="text-2xl font-bold text-balance outline-none">
        {title}
      </h1>
      {children}
    </>
  );
}

export function Card({ title, children }: { title?: string; children: ReactNode }) {
  const id = useId();
  return (
    <section
      aria-labelledby={title ? id : undefined}
      className="mt-6 max-w-2xl rounded-lg border border-slate-200 bg-white p-5"
    >
      {title && (
        <h2 id={id} className="mb-3 text-lg font-semibold">
          {title}
        </h2>
      )}
      {children}
    </section>
  );
}

const CONTROL =
  'block min-h-11 w-full rounded border border-slate-500 bg-white px-3 text-base text-slate-900';

export function Field({
  label,
  hint,
  ...input
}: ComponentProps<'input'> & { label: string; hint?: string }) {
  const id = useId();
  return (
    <div className="mt-4">
      <label htmlFor={id} className="mb-1 block font-medium">
        {label}
      </label>
      <input
        id={id}
        className={`${CONTROL} ${input.type === 'file' ? 'py-2' : ''}`}
        aria-describedby={hint ? `${id}-hint` : undefined}
        {...input}
      />
      {hint && (
        <p id={`${id}-hint`} className="mt-1 text-sm text-slate-600">
          {hint}
        </p>
      )}
    </div>
  );
}

export function TextArea({
  label,
  hint,
  ...input
}: ComponentProps<'textarea'> & { label: string; hint?: string }) {
  const id = useId();
  return (
    <div className="mt-4">
      <label htmlFor={id} className="mb-1 block font-medium">
        {label}
      </label>
      <textarea
        id={id}
        dir="auto"
        className={`${CONTROL} py-2`}
        aria-describedby={hint ? `${id}-hint` : undefined}
        {...input}
      />
      {hint && (
        <p id={`${id}-hint`} className="mt-1 text-sm text-slate-600">
          {hint}
        </p>
      )}
    </div>
  );
}

export function Select({
  label,
  hint,
  children,
  ...select
}: ComponentProps<'select'> & { label: string; hint?: string }) {
  const id = useId();
  return (
    <div className="mt-4">
      <label htmlFor={id} className="mb-1 block font-medium">
        {label}
      </label>
      <select
        id={id}
        className={CONTROL}
        aria-describedby={hint ? `${id}-hint` : undefined}
        {...select}
      >
        {children}
      </select>
      {hint && (
        <p id={`${id}-hint`} className="mt-1 text-sm text-slate-600">
          {hint}
        </p>
      )}
    </div>
  );
}

export function Checkbox({ label, ...input }: ComponentProps<'input'> & { label: ReactNode }) {
  return (
    <label className="flex min-h-11 items-center gap-3">
      <input type="checkbox" className="size-5 shrink-0 accent-(--brand)" {...input} />
      <span>{label}</span>
    </label>
  );
}

export const buttonStyle = (kind: 'main' | 'plain') =>
  `inline-flex min-h-11 items-center justify-center rounded border px-4 font-medium disabled:opacity-60 ${
    kind === 'main'
      ? 'border-slate-700 bg-(--brand) text-(--brand-text)'
      : 'border-slate-500 bg-white text-slate-900 hover:bg-slate-100'
  }`;

export function Button({
  kind = 'plain',
  ...button
}: ComponentProps<'button'> & { kind?: 'main' | 'plain' }) {
  return <button type="button" className={buttonStyle(kind)} {...button} />;
}

/** Asks once more before something that is hard to undo. */
export function ConfirmButton({
  label,
  busy,
  onConfirm,
}: {
  label: string;
  busy: boolean;
  onConfirm: () => void;
}) {
  const { t } = useTranslation();
  const [asking, setAsking] = useState(false);
  if (!asking) return <Button onClick={() => setAsking(true)}>{label}</Button>;
  return (
    <span role="group" aria-label={label} className="inline-flex flex-wrap items-center gap-2">
      <span>{t('confirm.question')}</span>
      <Button
        kind="main"
        autoFocus
        disabled={busy}
        onClick={() => {
          setAsking(false);
          onConfirm();
        }}
      >
        {label}
      </Button>
      <Button onClick={() => setAsking(false)}>{t('cancel')}</Button>
    </span>
  );
}

export function Form({
  onSubmit,
  submit,
  busy,
  error,
  children,
}: {
  onSubmit: () => void;
  submit: string;
  busy: boolean;
  error: ApiError | null;
  children: ReactNode;
}) {
  return (
    <form
      onSubmit={(event: SubmitEvent<HTMLFormElement>) => {
        event.preventDefault();
        onSubmit();
      }}
    >
      {children}
      <ErrorMessage error={error} />
      <div className="mt-5">
        <Button type="submit" kind="main" disabled={busy}>
          {submit}
        </Button>
      </div>
    </form>
  );
}

export function ErrorMessage({ error }: { error: ApiError | null | undefined }) {
  const { t } = useTranslation();
  return (
    <div role="alert">
      {error && (
        <p className="mt-4 rounded border border-red-300 bg-red-50 p-3 text-red-900">
          {textFor('error', error.code, 'error.unknown')}
          {error.retryAfterSeconds !== undefined &&
            ` ${t('waitMinutes', { minutes: Math.ceil(error.retryAfterSeconds / 60) })}`}
          {error.detail && (
            <bdi className="mt-1 block break-words" lang="en">
              {error.detail}
            </bdi>
          )}
        </p>
      )}
    </div>
  );
}

export function Success({ children }: { children: ReactNode }) {
  return (
    <div role="status">
      {children && (
        <div className="mt-4 rounded border border-green-300 bg-green-50 p-3 text-green-900">
          {children}
        </div>
      )}
    </div>
  );
}

export function Loading() {
  const { t } = useTranslation();
  return (
    <p aria-busy className="mt-6 text-slate-600">
      {t('loading')}
    </p>
  );
}

/** What to show while something loads or after loading failed. */
export function LoadState({ error, reload }: { error: ApiError | undefined; reload: () => void }) {
  const { t } = useTranslation();
  if (!error) return <Loading />;
  return (
    <>
      <ErrorMessage error={error} />
      <div className="mt-3">
        <Button onClick={reload}>{t('tryAgain')}</Button>
      </div>
    </>
  );
}

/** Text to copy and hand to someone, such as a one-time link. */
export function CopyBox({ label, text }: { label: string; text: string }) {
  const { t } = useTranslation();
  const [copied, setCopied] = useState(false);
  return (
    <div className="mt-3">
      <textarea
        readOnly
        dir="ltr"
        aria-label={label}
        rows={Math.max(3, text.split('\n').length)}
        className="block w-full rounded border border-slate-500 bg-white p-2 font-mono text-sm text-slate-900"
        value={text}
        onFocus={(event) => event.target.select()}
      />
      {/* Browsers only allow copying over HTTPS or on localhost. */}
      {window.isSecureContext && (
        <div className="mt-2">
          <Button
            onClick={() => void navigator.clipboard.writeText(text).then(() => setCopied(true))}
          >
            {copied ? t('copied') : t('copy')}
          </Button>
        </div>
      )}
    </div>
  );
}

/** A few numbers, side by side. */
export function Totals({ items }: { items: [string, number][] }) {
  const { i18n } = useTranslation();
  const format = new Intl.NumberFormat(i18n.language);
  return (
    <dl className="mt-6 grid max-w-2xl grid-cols-[repeat(auto-fit,minmax(9rem,1fr))] gap-4">
      {items.map(([label, value]) => (
        <div
          key={label}
          className="flex flex-col-reverse justify-end rounded-lg border border-slate-200 bg-white p-4"
        >
          <dt className="text-sm text-slate-600">{label}</dt>
          <dd className="text-2xl font-semibold">{format.format(value)}</dd>
        </div>
      ))}
    </dl>
  );
}

/** Names with their values. */
export function Details({ items }: { items: [string, ReactNode][] }) {
  return (
    <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-2">
      {items.map(([label, value], index) => (
        <Fragment key={index}>
          <dt className="text-slate-600">{label}</dt>
          <dd className="min-w-0 break-words">
            <bdi>{value}</bdi>
          </dd>
        </Fragment>
      ))}
    </dl>
  );
}

/** The end of a long list. */
export function More({
  list,
}: {
  list: Pick<ReturnType<typeof useMore>, 'more'> & {
    data?: { nextCursor: string | null } | undefined;
  };
}) {
  const { t } = useTranslation();
  return (
    <>
      {list.data?.nextCursor && (
        <div className="mt-4">
          <Button disabled={list.more.busy} onClick={() => void list.more.run()}>
            {t('showMore')}
          </Button>
        </div>
      )}
      <ErrorMessage error={list.more.error} />
    </>
  );
}

export const LIST = 'mt-4 divide-y divide-slate-200 rounded-lg border border-slate-200 bg-white';

/** The parts of a group of pages. */
export function SectionMenu({ label, items }: { label: string; items: [string, string][] }) {
  return (
    <nav aria-label={label} className="mt-3 print:hidden">
      <ul className="flex flex-wrap gap-x-4">
        {items.map(([to, text]) => (
          <li key={to}>
            <NavLink
              to={to}
              end
              className="inline-flex min-h-11 items-center underline aria-[current=page]:font-semibold aria-[current=page]:no-underline"
            >
              {text}
            </NavLink>
          </li>
        ))}
      </ul>
    </nav>
  );
}

/** Buttons that filter a list. */
export function Filters<T extends string>({
  label,
  items,
  value,
  onChange,
}: {
  label: string;
  items: [T, string][];
  value: T;
  onChange: (value: T) => void;
}) {
  return (
    <div role="group" aria-label={label} className="mt-4 flex flex-wrap gap-2">
      {items.map(([key, text]) => (
        <button
          key={key}
          type="button"
          aria-pressed={key === value}
          onClick={() => onChange(key)}
          className="min-h-11 rounded border border-slate-500 bg-white px-3 hover:bg-slate-100 aria-pressed:border-slate-700 aria-pressed:bg-slate-700 aria-pressed:text-white"
        >
          {text}
        </button>
      ))}
    </div>
  );
}
