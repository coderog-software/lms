import { useCallback, useEffect, useRef, useState } from 'react';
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
