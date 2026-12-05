import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { EmbeddedReport, LocaleProvider } from '@drp/react-sdk';
import { embedLocale } from './embed-locale';
import './fonts.css';
import '@drp/react-sdk/styles.css';
import './embed.css';

// ADR-028: the token arrives in the URL fragment (never sent to a server, never logged). Once read, it leaves the
// address bar so a copied link or a screenshot no longer carries it. It stays in memory only. The query string
// (`?lang=vi`, ADR-033 addendum) is kept, so a reload stays in the same language.
const clearFragment = () => globalThis.history?.replaceState(null, '', globalThis.location.pathname + globalThis.location.search);

const locale = embedLocale(globalThis.location.search);
document.documentElement.lang = locale;

createRoot(document.getElementById('root')!).render(<StrictMode><LocaleProvider locale={locale}><EmbeddedReport onTokenRead={clearFragment} /></LocaleProvider></StrictMode>);
