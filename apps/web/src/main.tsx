import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './styles.css';
import { App } from '@twist/app';
import { clientKind } from '@twist/platform';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App client={clientKind()} />
  </StrictMode>,
);
