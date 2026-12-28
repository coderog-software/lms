import type { Branch, BranchList } from '@coderog/contracts';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

type State = { status: 'loading' } | { status: 'failed' } | { status: 'ready'; branches: Branch[] };

export function Branches() {
  const { t, i18n } = useTranslation();
  const [state, setState] = useState<State>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const abort = new AbortController();
    fetch('/api/v1/site/branches', { signal: abort.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error(`Status ${response.status}`);
        const { items } = (await response.json()) as BranchList;
        setState({ status: 'ready', branches: items });
      })
      .catch(() => {
        if (!abort.signal.aborted) setState({ status: 'failed' });
      });
    return () => abort.abort();
  }, [attempt]);

  const now = new Date();
  return (
    <section aria-labelledby="branches" className="mt-10">
      <h2 id="branches" className="text-xl font-semibold">
        {t('branches')}
      </h2>
      <div aria-live="polite">
        {state.status === 'loading' && <p className="mt-3 text-slate-600">{t('loading')}</p>}
        {state.status === 'failed' && (
          <p className="mt-3">
            {t('loadFailed')}{' '}
            <button
              type="button"
              className="min-h-11 px-2 underline"
              onClick={() => {
                setState({ status: 'loading' });
                setAttempt(attempt + 1);
              }}
            >
              {t('tryAgain')}
            </button>
          </p>
        )}
      </div>
      {state.status === 'ready' && (
        <ul className="mt-4 grid gap-4 sm:grid-cols-2">
          {state.branches.map((branch) => (
            <li
              key={branch.id}
              className="rounded-lg border border-slate-200 bg-white p-4 text-start"
            >
              <h3 className="font-semibold">
                <bdi>{branch.name}</bdi>
              </h3>
              <p className="text-slate-700">
                {branch.countryCode &&
                  new Intl.DisplayNames(i18n.language, { type: 'region' }).of(branch.countryCode)}
              </p>
              <p className="mt-2 text-sm text-slate-600">
                {t('localTime', {
                  time: new Intl.DateTimeFormat(i18n.language, {
                    weekday: 'short',
                    hour: 'numeric',
                    minute: '2-digit',
                    timeZone: branch.timeZone,
                  }).format(now),
                })}
              </p>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
