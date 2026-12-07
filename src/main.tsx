import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource/unbounded/500.css';
import '@fontsource/unbounded/700.css';
import '@fontsource/unbounded/800.css';
import '@fontsource/unbounded/900.css';
import '@fontsource-variable/onest';
import '@fontsource/martian-mono/400.css';
import '@fontsource/martian-mono/600.css';
import './styles.css';
import { App } from './App.tsx';
import { start } from './lib/socket.ts';

start();
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
