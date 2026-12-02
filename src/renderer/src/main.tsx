import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import './tokens.css';
import './styles.css';
import './restaurant.css';
import './i18n';
import { ThemeProvider } from './context/ThemeContext';

/**
 * Phase F (D99) — errors that no React boundary can see (event handlers,
 * timers, rejected promises) still reach the rotating app log. Best-effort:
 * a broken bridge must never stop the app from starting.
 */
function reportRendererError(message: string, stack?: string): void {
  try {
    void window.api?.log?.rendererError(message, stack);
  } catch {
    /* logging is best-effort */
  }
}

window.addEventListener('error', (event) => {
  reportRendererError(event.message || 'Unknown renderer error', event.error?.stack);
});
window.addEventListener('unhandledrejection', (event) => {
  const reason = event.reason as { message?: string; stack?: string } | undefined;
  reportRendererError(
    `Unhandled rejection: ${reason?.message ?? String(event.reason)}`,
    reason?.stack
  );
});

ReactDOM.createRoot(document.getElementById('root') as HTMLElement).render(
  <React.StrictMode>
    <ThemeProvider>
      <App />
    </ThemeProvider>
  </React.StrictMode>
);
