import {
  type ComponentProps,
  type ReactNode,
  type SubmitEvent,
  useEffect,
  useId,
  useRef,
  useState,
} from 'react';
import { useTranslation } from 'react-i18next';
import type { ApiError } from '../api';
import { textFor } from '../i18n';
import { useSite } from '../session';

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
  const site = useSite();
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    document.title = first ? site.name : `${title} · ${site.name}`;
  }, [first, title, site.name]);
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
        className={CONTROL}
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
  children,
  ...select
}: ComponentProps<'select'> & { label: string }) {
  const id = useId();
  return (
    <div className="mt-4">
      <label htmlFor={id} className="mb-1 block font-medium">
        {label}
      </label>
      <select id={id} className={CONTROL} {...select}>
        {children}
      </select>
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
  return <p className="mt-6 text-slate-600">{t('loading')}</p>;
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

export function useDateTime(): (iso: string) => string {
  const { i18n } = useTranslation();
  const format = new Intl.DateTimeFormat(i18n.language, {
    dateStyle: 'medium',
    timeStyle: 'short',
  });
  return (iso) => format.format(new Date(iso));
}
