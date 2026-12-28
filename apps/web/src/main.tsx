import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { readBootstrap } from './bootstrap';
import { startTranslation } from './i18n';
import './styles.css';

const { site, locale } = readBootstrap();
await startTranslation(locale);

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App site={site} />
  </StrictMode>,
);
