import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api, ApiError } from './api';

const asApiError = (error: unknown) =>
  error instanceof ApiError ? error : new ApiError('unknown');

/** Loads something when the page opens or the path changes. */
export function useLoad<T>(path: string) {
  const [state, setState] = useState<{ path: string; data?: T; error?: ApiError }>({ path });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const abort = new AbortController();
    api<T>('GET', path, undefined, abort.signal)
      .then((data) => setState({ path, data }))
      .catch((error: unknown) => {
        if (!abort.signal.aborted) setState({ path, error: asApiError(error) });
      });
    return () => abort.abort();
  }, [path, attempt]);

  const reload = useCallback(() => setAttempt((value) => value + 1), []);
  const setData = useCallback((data: T) => setState({ path, data }), [path]);
  // Never show one page's data under another page's address.
  const current = state.path === path ? state : { path };
  return { data: current.data, error: current.error, reload, setData };
}

/** Runs a change, one at a time, and keeps its error for the form to show. */
export function useAction<A extends unknown[]>(work: (...args: A) => Promise<void>) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const running = useRef(false);

  const run = async (...args: A) => {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setError(null);
    try {
      await work(...args);
    } catch (problem) {
      setError(asApiError(problem));
    } finally {
      running.current = false;
      setBusy(false);
    }
  };
  return { run, busy, error };
}

/** A list that arrives in parts. `path` ends with its query, even an empty one. */
export function useMore<Item>(path: string) {
  type List = { items: Item[]; nextCursor: string | null };
  const list = useLoad<List>(path);
  const more = useAction(async () => {
    if (!list.data?.nextCursor) return;
    const next = await api<List>('GET', `${path}&cursor=${list.data.nextCursor}`);
    list.setData({
      ...list.data,
      items: [...list.data.items, ...next.items],
      nextCursor: next.nextCursor,
    });
  });
  return { ...list, more };
}

/** The secret of a one-time link. It is after the #, where servers never see it. */
export function useLinkToken(): string {
  const [token] = useState(() => location.hash.slice(1));
  useEffect(() => {
    // Keeps the secret out of the browser history.
    if (location.hash) history.replaceState(history.state, '', location.pathname);
  }, []);
  return token;
}

export function useDateTime(): (iso: string) => string {
  const { i18n } = useTranslation();
  const format = new Intl.DateTimeFormat(i18n.language, {
    dateStyle: 'medium',
    timeStyle: 'short',
  });
  return (iso) => format.format(new Date(iso));
}

/** Points alone, or as a part of the most that is possible. */
export function usePoints(): (points: number, max?: number) => string {
  const { t, i18n } = useTranslation();
  const format = new Intl.NumberFormat(i18n.language, { maximumFractionDigits: 2 });
  return (points, max) =>
    max === undefined
      ? t('pointsCount', { points: format.format(points) })
      : t('pointsOf', { points: format.format(points), max: format.format(max) });
}

/** A number from 0 to 100, such as `72.5%`. Nothing to count: a dash. */
export function usePercentage(): (value: number | null) => string {
  const { i18n } = useTranslation();
  const format = new Intl.NumberFormat(i18n.language, {
    style: 'percent',
    maximumFractionDigits: 1,
  });
  return (value) => (value === null ? '–' : format.format(value / 100));
}
