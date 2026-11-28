import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  REPORT_TABS,
  defaultColumnsFor,
  visibleColumns,
} from '../../../shared/reportToolkit';
import type { ReportTab } from '../../../shared/reportToolkit';

/**
 * The Billten report toolkit bar (Phase 6, M6.B).
 *
 * Every report tab gets the same three controls:
 *   - a COLUMN PICKER (which columns of this tab are shown),
 *   - the PAPER the report prints on,
 *   - the EXPORT format.
 *
 * The pick is per user and lives in `localStorage` (a presentation choice, not
 * shop data). The model that decides the columns is the SHARED pure one
 * (`src/shared/reportToolkit.ts`), so the picker and the tables can never
 * disagree about what a column is.
 */

const STORAGE_KEY = 'pos_report_toolkit';

export interface ReportToolkitState {
  enabled: boolean;
  paper: string;
  export: string;
  columns: Record<string, string[]>;
}

function readState(): ReportToolkitState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { enabled: true, paper: 'a4', export: 'excel', columns: {} };
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') throw new Error('bad');
    return {
      enabled: parsed.enabled !== false,
      paper: typeof parsed.paper === 'string' ? parsed.paper : 'a4',
      export: typeof parsed.export === 'string' ? parsed.export : 'excel',
      columns: parsed.columns && typeof parsed.columns === 'object' ? parsed.columns : {},
    };
  } catch {
    return { enabled: true, paper: 'a4', export: 'excel', columns: {} };
  }
}

function writeState(state: ReportToolkitState) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    /* private mode — the pick simply does not persist */
  }
}

/** The hook every report screen uses to ask "is this column shown?". */
export function useReportToolkit() {
  const [state, setState] = useState<ReportToolkitState>(() => readState());

  useEffect(() => {
    const onStorage = () => setState(readState());
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  const update = useCallback((next: ReportToolkitState) => {
    setState(next);
    writeState(next);
  }, []);

  /** the visible column keys for a tab (the saved pick, or the defaults) */
  const columnsFor = useCallback(
    (tab: string) => visibleColumns(tab as ReportTab, state.columns[tab]),
    [state]
  );

  /** is a column shown on this tab? (a column the tab does not define is shown) */
  const shows = useCallback(
    (tab: string, key: string) => {
      const defs = defaultColumnsFor(tab as ReportTab);
      if (!defs.some((d) => d.key === key)) return true;
      return columnsFor(tab).some((c) => c.key === key);
    },
    [columnsFor]
  );

  return { state, update, columnsFor, shows };
}

interface Props {
  tab: string;
  toolkit: ReturnType<typeof useReportToolkit>;
}

export default function ReportToolkitBar({ tab, toolkit }: Props) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const { state, update, columnsFor } = toolkit;

  const defs = useMemo(() => defaultColumnsFor(tab as ReportTab), [tab]);
  const visible = useMemo(() => columnsFor(tab), [columnsFor, tab]);

  if (!state.enabled) return null;

  const toggleColumn = (key: string) => {
    const next = visible.some((c) => c.key === key)
      ? visible.filter((c) => c.key !== key).map((c) => c.key)
      : [...visible.map((c) => c.key), key];
    // keep the tab's own column order
    const ordered = defs.map((d) => d.key).filter((k) => next.includes(k));
    update({ ...state, columns: { ...state.columns, [tab]: ordered } });
  };

  return (
    <span className="report-toolkit" style={{ display: 'inline-flex', gap: 6, alignItems: 'center' }}>
      {defs.length > 0 && (
        <>
          <button className="btn btn-sm" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
            {t('reportToolkit.columns')}
          </button>
          {open && (
            <span className="report-toolkit-panel">
              {defs.map((d) => (
                <label key={d.key} className="report-toolkit-check">
                  <input
                    type="checkbox"
                    checked={visible.some((c) => c.key === d.key)}
                    onChange={() => toggleColumn(d.key)}
                  />
                  <span>{t(`reportToolkit.column.${d.key}`)}</span>
                </label>
              ))}
              <button className="btn btn-sm" onClick={() => setOpen(false)}>
                {t('reportToolkit.done')}
              </button>
            </span>
          )}
        </>
      )}
      <select
        className="btn btn-sm"
        value={state.paper}
        onChange={(e) => update({ ...state, paper: e.target.value })}
        title={t('reportToolkit.paper')}
      >
        <option value="a4">A4</option>
        <option value="a5">A5</option>
        <option value="thermal80">80 mm</option>
        <option value="thermal58">58 mm</option>
      </select>
      <select
        className="btn btn-sm"
        value={state.export}
        onChange={(e) => update({ ...state, export: e.target.value })}
        title={t('reportToolkit.exportFormat')}
      >
        <option value="excel">Excel</option>
        <option value="pdf">PDF</option>
        <option value="print">Print</option>
      </select>
    </span>
  );
}

export { REPORT_TABS };
