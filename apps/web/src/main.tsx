import type { ReactNode } from 'react';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { readBootstrap } from './bootstrap';
import { startTranslation } from './i18n';
import './styles.css';

const bootstrap = readBootstrap();

/** Each kind of address downloads only its own interface. */
async function start(): Promise<ReactNode> {
  switch (bootstrap.kind) {
    case 'site': {
      const { App } = await import('./App');
      return <App site={bootstrap.site} />;
    }
    case 'platform': {
      const { PlatformApp } = await import('./platform/PlatformApp');
      return <PlatformApp platform={bootstrap.platform} />;
    }
    case 'unavailable': {
      const { Unavailable } = await import('./Unavailable');
      return <Unavailable reason={bootstrap.reason} />;
    }
  }
}

const [content] = await Promise.all([start(), startTranslation(bootstrap.locale)]);
createRoot(document.getElementById('root')!).render(<StrictMode>{content}</StrictMode>);
