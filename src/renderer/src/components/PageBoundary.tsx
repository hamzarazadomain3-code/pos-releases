/**
 * Per-page crash boundary (Phase F — optimisation 15).
 *
 * Before this, ONE `<ErrorBoundary>` wrapped the whole page area, so a render
 * crash on Billing replaced every page with "Something went wrong" until the
 * app was restarted. The boundary is now keyed by the active page:
 *
 *   - a crash still leaves the sidebar, header and wallpaper intact;
 *   - navigating to another page remounts the boundary (fresh state);
 *   - "Try again" re-renders the page without a reload;
 *   - the error is logged to the DevTools console AND forwarded to the main
 *     process log, so a packaged build (where DevTools is closed) keeps the
 *     cause on disk (D98/D99).
 *
 * It is a class because React error boundaries require
 * `componentDidCatch`/`getDerivedStateFromError`. Text comes from i18n so the
 * fallback follows the shop's language; `i18n.t` is read at crash time, so a
 * language switch is reflected without re-mounting.
 */
import { Component, type ReactNode } from 'react';
import i18n from '../i18n';

interface Props {
  /** The route key — shown so the owner can say which screen failed. */
  page: string;
  children: ReactNode;
}

interface State {
  error: Error | null;
}

export default class PageBoundary extends Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: { componentStack?: string }): void {
    const stack = info && info.componentStack ? info.componentStack : '';
    console.error(`[page:${this.props.page}] crash:`, error.message, '\n', stack);
    try {
      // `window.api` is the preload bridge; a bridge failure must not mask the
      // crash we are trying to report.
      void window.api?.log?.rendererError(
        `[page:${this.props.page}] ${error.message}`,
        error.stack || stack
      );
    } catch {
      /* logging is best-effort */
    }
  }

  render() {
    if (this.state.error) {
      const t = i18n.t.bind(i18n);
      return (
        <div className="page">
          <div className="page-header">
            <h1>{t('errors.pageCrashedTitle')}</h1>
          </div>
          <div className="card">
            <p className="text-warn">
              <strong>{this.props.page}</strong>: {this.state.error.message}
            </p>
            <p className="muted">{t('errors.pageCrashedHint')}</p>
            <div className="row-btns">
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => this.setState({ error: null })}
              >
                {t('errors.tryAgain')}
              </button>
              <button type="button" className="btn" onClick={() => window.location.reload()}>
                {t('errors.reloadApp')}
              </button>
            </div>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
