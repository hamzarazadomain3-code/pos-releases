import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { isBrowserReserved } from '../../../../shared/shortcuts';
import type { ShortcutRow } from '../../../../shared/types';

export default function ShortcutKeys() {
  const { t } = useTranslation();
  const platform = window.api.app.platform;
  const [shortcuts, setShortcuts] = useState<ShortcutRow[]>([]);
  const [editing, setEditing] = useState<string | null>(null);
  const [editValue, setEditValue] = useState('');
  const [search, setSearch] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [newAction, setNewAction] = useState('');
  const [newKey, setNewKey] = useState('');

  /**
   * The browser claims some chords before the page sees them (F5, F12,
   * Ctrl+R, ...). Saving one in the web app would silently do nothing, so the
   * form refuses it with a bilingual explanation. The desktop build keeps the
   * full keyboard and is not restricted.
   */
  const refuseReserved = (value: string): boolean => {
    if (platform !== 'web' || !isBrowserReserved(value)) return false;
    setNotice(t('shortcuts.browserReserved', { combo: value.trim() }));
    return true;
  };

  const addShortcut = async () => {
    if (!newAction.trim() || !newKey.trim()) { setNotice('Enter an action and a key'); return; }
    if (refuseReserved(newKey)) return;
    setBusy(true);
    setNotice(null);
    try {
      await window.api.admin.shortcuts.add(newAction.trim(), newKey.trim());
      await load();
      setNewAction(''); setNewKey('');
      setNotice('Shortcut added');
      setTimeout(() => setNotice(null), 2000);
    } catch (e) {
      setNotice(e instanceof Error ? e.message : String(e));
    }
    setBusy(false);
  };

  const load = async () => {
    try {
      const s = await window.api.admin.shortcuts.getAll();
      setShortcuts(s);
    } catch (e) {
      setNotice(e instanceof Error ? e.message : String(e));
    }
  };

  useEffect(() => { load(); }, []);

  const filtered = shortcuts.filter(
    (s) =>
      s.action.toLowerCase().includes(search.toLowerCase()) ||
      s.description?.toLowerCase().includes(search.toLowerCase()) ||
      s.shortcut_key.toLowerCase().includes(search.toLowerCase())
  );

  const startEdit = (action: string, currentKey: string) => {
    setEditing(action);
    setEditValue(currentKey);
  };

  const saveShortcut = async (action: string) => {
    if (refuseReserved(editValue)) return;
    setBusy(true);
    setNotice(null);
    try {
      await window.api.admin.shortcuts.update(action, editValue);
      await load();
      setEditing(null);
      setNotice('Shortcut updated');
      setTimeout(() => setNotice(null), 2000);
    } catch (e) {
      setNotice(e instanceof Error ? e.message : String(e));
    }
    setBusy(false);
  };

  const resetAll = async () => {
    if (!confirm('Reset all shortcuts to defaults?')) return;
    setBusy(true);
    try {
      await window.api.admin.shortcuts.reset();
      await load();
      setNotice('All shortcuts reset to defaults');
      setTimeout(() => setNotice(null), 2000);
    } catch (e) {
      setNotice(e instanceof Error ? e.message : String(e));
    }
    setBusy(false);
  };

  const toggleActive = async (row: ShortcutRow) => {
    setBusy(true);
    setNotice(null);
    try {
      const next = !row.is_active;
      await window.api.admin.shortcuts.setActive(row.action, next);
      await load();
      setNotice(next ? t('shortcuts.enabledNotice') : t('shortcuts.disabledNotice'));
      setTimeout(() => setNotice(null), 2000);
    } catch (e) {
      setNotice(e instanceof Error ? e.message : String(e));
    }
    setBusy(false);
  };

  return (
    <div className="admin-sub-page">
      <div className="admin-sub-header">
        <h2>Keyboard Shortcuts</h2>
        <div className="admin-sub-actions">
          <input
            className="search-input"
            placeholder="Search shortcuts..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <button className="btn" onClick={resetAll} disabled={busy}>Reset to Defaults</button>
        </div>
      </div>

      {platform === 'web' && (
        <div className="notice" style={{ background: '#eff6ff', color: '#1e40af' }}>
          {t('shortcuts.webNote')}
        </div>
      )}

      {notice && <div className="notice" onClick={() => setNotice(null)}>{notice}</div>}

      <div className="shortcut-add-row">
        <input
          className="search-input shortcut-add-action"
          placeholder="New action (e.g. nudge_left)"
          value={newAction}
          onChange={(e) => setNewAction(e.target.value)}
        />
        <input
          className="shortcut-input shortcut-add-key"
          placeholder="e.g. Alt+N"
          value={newKey}
          onChange={(e) => setNewKey(e.target.value)}
        />
        <button className="btn" disabled={busy} onClick={addShortcut}>+ Add Shortcut</button>
      </div>

      <div className="shortcut-list">
        {filtered.map((s) => (
          <div key={s.action} className="shortcut-row">
            <div className="shortcut-info">
              <span className="shortcut-action">
                {s.description || s.action}
                {!s.is_active && (
                  <span className="badge" style={{ marginLeft: 8, background: '#fee2e2', color: '#991b1b' }}>
                    {t('shortcuts.disabled')}
                  </span>
                )}
              </span>
              <span className="shortcut-key-label">{s.action}</span>
            </div>
            <div className="shortcut-controls">
              {editing === s.action ? (
                <>
                  <input
                    className="shortcut-input"
                    value={editValue}
                    onChange={(e) => setEditValue(e.target.value)}
                    onKeyDown={(e) => e.key === 'Enter' && saveShortcut(s.action)}
                    autoFocus
                  />
                  <button className="btn btn-primary btn-sm" disabled={busy} onClick={() => saveShortcut(s.action)}>
                    Save
                  </button>
                  <button className="btn btn-sm" onClick={() => setEditing(null)}>Cancel</button>
                </>
              ) : (
                <>
                  <kbd
                    className="shortcut-display"
                    style={!s.is_active ? { opacity: 0.45, textDecoration: 'line-through' } : undefined}
                  >
                    {s.shortcut_key}
                  </kbd>
                  <button className="btn btn-sm" onClick={() => startEdit(s.action, s.shortcut_key)}>
                    Edit
                  </button>
                  <button className="btn btn-sm" disabled={busy} onClick={() => toggleActive(s)}>
                    {s.is_active ? t('shortcuts.disable') : t('shortcuts.enable')}
                  </button>
                </>
              )}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
