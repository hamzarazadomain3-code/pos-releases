import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Modal } from './Modal';
import { useActiveScope } from '../keyboard/useActiveScope';
import {
  GLOBAL_SHORTCUTS,
  actionsForScreen,
  resolveActionKey,
  type ScreenId,
} from '../keyboard/shortcuts';
import { guideLanguageForUiLanguage } from '../../../shared/clientGuide';

interface Row {
  id?: string;
  keys: string;
  label: string;
}

export function KeyboardHelp({
  shortcutMap,
  screen,
  onClose,
}: {
  shortcutMap: Record<string, string>;
  screen?: ScreenId;
  onClose: () => void;
}) {
  const { t, i18n } = useTranslation();
  const scope = useActiveScope();
  const [search, setSearch] = useState('');
  const [guideError, setGuideError] = useState('');
  const isUrdu = i18n.language === 'ur';

  /**
   * Open the client guide (the PDF). On the desktop this opens the bundled
   * file with the OS PDF reader; in the browser it opens the website copy.
   * It is offered to EVERY role — a cashier may need the same manual.
   */
  const openClientGuide = async () => {
    setGuideError('');
    try {
      const result = await window.api.app.openClientGuide(
        guideLanguageForUiLanguage(i18n.language),
      );
      if (!result?.ok) {
        setGuideError(
          result?.reason === 'missing' ? t('clientGuide.missing') : t('clientGuide.failed'),
        );
      }
    } catch {
      setGuideError(t('clientGuide.failed'));
    }
  };

  // The navigation block is the same on every screen, so it is translated
  // once here instead of by each page.
  const navigationRows = useMemo<Row[]>(
    () => [
      { keys: '↑ / ↓', label: t('keyboard.navMove') },
      { keys: 'Home / End', label: t('keyboard.navFirstLast') },
      { keys: 'PgUp / PgDn', label: t('keyboard.navPage') },
      { keys: 'Enter', label: t('keyboard.navOpen') },
      { keys: 'Delete', label: t('keyboard.navDelete') },
      { keys: t('keyboard.navTypeKey'), label: t('keyboard.navType') },
    ],
    [t],
  );

  const screenRows = useMemo<Row[]>(() => {
    const rows: Row[] = [];
    const seen = new Set<string>();

    // 1) What the page itself declared (possibly already translated).
    for (const s of scope?.shortcuts ?? []) {
      const keys = s.action ? resolveActionKey(s.action, shortcutMap) : s.keys ?? '';
      if (!keys) continue;
      const dedupe = s.action ? `action:${s.action}` : `${keys}|${s.label}`;
      if (seen.has(dedupe)) continue;
      seen.add(dedupe);
      rows.push({ id: s.action, keys, label: s.label });
    }

    // 2) The shared registry for this screen. This is what gives Billing
    //    (which deliberately registers no scope) a complete F1 list.
    if (screen) {
      for (const a of actionsForScreen(screen)) {
        if (a.global || a.screens.includes('global')) continue;
        if (seen.has(`action:${a.id}`)) continue;
        const keys = resolveActionKey(a.id, shortcutMap);
        if (!keys) continue;
        seen.add(`action:${a.id}`);
        rows.push({
          id: a.id,
          keys,
          label: isUrdu && a.labelUr ? a.labelUr : a.label,
        });
      }
    }
    return rows;
  }, [scope, shortcutMap, screen, isUrdu]);

  const globalRows = useMemo<Row[]>(
    () =>
      GLOBAL_SHORTCUTS.map((g) => ({
        id: g.id,
        keys: resolveActionKey(g.id, shortcutMap),
        label: isUrdu && g.labelUr ? g.labelUr : g.label,
      })).filter((r) => r.keys),
    [shortcutMap, isUrdu],
  );

  const query = search.trim().toLowerCase();
  const matches = (rows: Row[]) =>
    query
      ? rows.filter(
          (r) =>
            r.keys.toLowerCase().includes(query) || r.label.toLowerCase().includes(query),
        )
      : rows;

  const shownScreen = matches(screenRows);
  const shownGlobal = matches(globalRows);
  const shownNav = matches(navigationRows);
  const anyShown = shownScreen.length + shownGlobal.length + shownNav.length > 0;

  return (
    <Modal
      onClose={onClose}
      title={t('keyboard.title')}
      className="kb-help"
      label={t('keyboard.ariaLabel')}
    >
      <div className="modal-content">
        <input
          className="search-input kb-help-search"
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder={t('keyboard.searchPlaceholder')}
          aria-label={t('keyboard.searchPlaceholder')}
          autoFocus
          style={{ width: '100%', marginBottom: 12 }}
        />

        {shownScreen.length > 0 && (
          <>
            <div className="kb-help-heading">
              {scope?.label || t('keyboard.thisScreen')}
            </div>
            <ShortcutList rows={shownScreen} />
          </>
        )}

        {!query && screenRows.length === 0 && (
          <p className="muted small">{t('keyboard.noPageKeys')}</p>
        )}

        {shownGlobal.length > 0 && (
          <>
            <div className="kb-help-heading">{t('keyboard.everywhere')}</div>
            <ShortcutList rows={shownGlobal} />
          </>
        )}

        {shownNav.length > 0 && (
          <>
            <div className="kb-help-heading">{t('keyboard.navigation')}</div>
            <ShortcutList rows={shownNav} />
          </>
        )}

        {!anyShown && <p className="muted small">{t('keyboard.noResults')}</p>}

        <p className="muted small" style={{ marginTop: 12 }}>
          {t('keyboard.hint')}
        </p>

        {/* The client guide: the same PDF the Help menu opens. */}
        <div className="kb-help-guide">
          <button
            type="button"
            className="btn btn-ghost"
            onClick={() => void openClientGuide()}
            data-testid="keyboard-help-open-client-guide"
          >
            {t('clientGuide.open')}
          </button>
          <span className="muted small">{t('clientGuide.hint')}</span>
        </div>
        {guideError && (
          <div className="notice error" role="alert">
            {guideError}
          </div>
        )}
      </div>
    </Modal>
  );
}

function ShortcutList({ rows }: { rows: Row[] }) {
  return (
    <div className="kb-help-list">
      {rows.map((r, i) => (
        <div className="kb-help-row" key={`${r.id ?? r.keys}-${r.label}-${i}`}>
          <kbd className="kb-help-key">{r.keys}</kbd>
          <span>{r.label}</span>
        </div>
      ))}
    </div>
  );
}
