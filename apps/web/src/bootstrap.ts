import type { Locale, Site } from '@coderog/contracts';

export interface Bootstrap {
  site: Site;
  locale: Locale;
}

/** Details the server placed in the page, which saves a request before the first paint. */
export function readBootstrap(): Bootstrap {
  const text = document.getElementById('bootstrap')?.textContent;
  if (!text) throw new Error('Open this page through the CodeROG server, not the Vite address.');
  return JSON.parse(text) as Bootstrap;
}
