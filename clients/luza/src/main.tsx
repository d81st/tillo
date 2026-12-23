import { lazy, Suspense } from 'solid-js';
import { render } from 'solid-js/web';
import '@fontsource/dela-gothic-one/cyrillic-400.css';
import '@fontsource/dela-gothic-one/latin-400.css';
import '@fontsource-variable/golos-text/wght.css';
import './style.css';

const Guest = lazy(() => import('./guest'));
const Staff = lazy(() => import('./staff'));

render(() => <Suspense>{location.pathname.replace(/\/$/, '') === '/smena' ? <Staff /> : <Guest />}</Suspense>, document.getElementById('root')!);
