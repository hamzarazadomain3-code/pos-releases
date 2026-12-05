import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type {
  NavPage,
  ReorderCreateResult,
  ReorderSettings,
  ReorderSuggestion,
  Supplier,
  WarehouseRow,
} from '../../../shared/types';
import { formatMoney } from '../utils/currency';
import { toLocalDateString } from '../utils/dateUtils';
import { useListKeyboard } from '../hooks/useListKeyboard';
import { useKeyboardScope } from '../hooks/useKeyboardScope';

/**
 * Phase B — Smart Reorder.
 *
 * The screen is a thin shell over `reorder:list` / `reorder:createOrders`:
 * every number comes from the service (one formula, `shared/reorderMath.ts`),
 * and a confirmed selection becomes draft purchase orders through the
 * EXISTING purchase service. No duplicate SQL, no duplicate PO logic.
 */
export default function Reorder({ onNavigate }: { onNavigate?: (page: NavPage) => void }) {
  const { t } = useTranslation();

  const [rows, setRows] = useState<ReorderSuggestion[]>([]);
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [settings, setSettings] = useState<ReorderSettings | null>(null);
  const [isOwner, setIsOwner] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [search, setSearch] = useState('');
  const [supplierFilter, setSupplierFilter] = useState(0);
  const [categoryFilter, setCategoryFilter] = useState('');
  const [onlyBelow, setOnlyBelow] = useState(true);
  const [warehouses, setWarehouses] = useState<WarehouseRow[]>([]);
  const [warehouseId, setWarehouseId] = useState(0);

  const [qty, setQty] = useState<Record<number, number>>({});
  const [selected, setSelected] = useState<Set<number>>(new Set());

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [list, supplierRows, settingRows, me] = await Promise.all([
        window.api.reorder.list({ limit: 1000, warehouseId }),
        window.api.purchases.suppliers().catch(() => [] as Supplier[]),
        window.api.reorder.settings(),
        window.api.auth.currentUser().catch(() => null),
      ]);
      setRows(Array.isArray(list) ? list : []);
      setSuppliers(Array.isArray(supplierRows) ? supplierRows : []);
      setSettings(settingRows);
      setIsOwner((me as { role?: string } | null)?.role === 'owner');
      const nextQty: Record<number, number> = {};
      for (const row of list as ReorderSuggestion[]) {
        // A flagged product with no sales history has a 0 formula suggestion;
        // fall back to its manual reorder qty so the owner can still order it.
        nextQty[row.product_id] =
          row.suggested_qty > 0 ? row.suggested_qty : (row.reorder_qty ?? 0);
      }
      setQty(nextQty);
      setSelected(new Set());
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setRows([]);
    } finally {
      setLoading(false);
    }
  }, [warehouseId]);

  useEffect(() => {
    void load();
  }, [load]);

  // The warehouses are only needed when the owner turned the warehouse scope
  // on — otherwise the page never asks for them.
  useEffect(() => {
    if (!settings?.scope_warehouse) return;
    void window.api.warehouses
      .list()
      .then((list) => setWarehouses(Array.isArray(list) ? list : []))
      .catch(() => setWarehouses([]));
  }, [settings?.scope_warehouse]);

  const categories = useMemo(() => {
    const set = new Set<string>();
    for (const row of rows) if (row.category_name) set.add(row.category_name);
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [rows]);

  const filtered = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return rows.filter((row) => {
      if (onlyBelow && !row.needs_reorder) return false;
      if (supplierFilter && row.supplier_id !== supplierFilter) return false;
      if (categoryFilter && row.category_name !== categoryFilter) return false;
      if (!needle) return true;
      const haystack = `${row.name} ${row.sku ?? ''} ${row.barcode ?? ''}`.toLowerCase();
      return haystack.includes(needle);
    });
  }, [rows, onlyBelow, supplierFilter, categoryFilter, search]);

  const selectable = useMemo(
    () => filtered.filter((row) => row.needs_reorder),
    [filtered]
  );

  const selectedRows = useMemo(
    () => filtered.filter((row) => selected.has(row.product_id) && (qty[row.product_id] ?? 0) > 0),
    [filtered, selected, qty]
  );

  const selectedCost = useMemo(
    () => selectedRows.reduce((sum, row) => sum + (qty[row.product_id] ?? 0) * row.last_cost, 0),
    [selectedRows, qty]
  );

  /**
   * The header checkbox speaks about the SELECTION, not about the orderable
   * rows: a selected row whose quantity is still 0 is selected (it is ticked)
   * but cannot be ordered yet. Reading the checkbox from `selectedRows` made
   * "select all" untick itself and the second click re-select instead of
   * clearing.
   */
  const allSelected = selectable.length > 0 && selectable.every((row) => selected.has(row.product_id));

  const toggleRow = (id: number) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleAll = () => {
    if (allSelected) {
      setSelected(new Set());
    } else {
      setSelected(new Set(selectable.map((row) => row.product_id)));
    }
  };

  const createOrders = async () => {
    if (selectedRows.length === 0) return;
    setError(null);
    setNotice(null);
    try {
      const result: ReorderCreateResult = await window.api.reorder.createOrders(
        selectedRows.map((row) => ({
          product_id: row.product_id,
          qty: Number(qty[row.product_id]) || 0,
        })),
        { status: 'draft' }
      );
      const created = result.created.length;
      const skipped = result.skipped.length + result.failed.length;
      setNotice(
        skipped > 0
          ? t('reorder.createMixed', { created, skipped })
          : t('reorder.createDone', { created })
      );
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const saveSettings = async () => {
    if (!settings) return;
    setError(null);
    setNotice(null);
    try {
      const next = await window.api.reorder.setSettings(settings);
      setSettings(next);
      setNotice(t('reorder.settingsSaved'));
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const exportCsv = () => {
    const header = [
      t('reorder.product'),
      'SKU',
      t('reorder.stock'),
      t('reorder.avgPerDay'),
      t('reorder.daysLeft'),
      t('reorder.onOrder'),
      t('reorder.suggested'),
      t('reorder.supplier'),
      t('reorder.lastCost'),
      t('reorder.reasonLabel'),
    ];
    const cell = (value: unknown) => {
      const text = String(value ?? '');
      return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
    };
    const lines = filtered.map((row) =>
      [
        row.name,
        row.sku ?? '',
        row.stock_qty,
        row.avg_daily_sales,
        row.days_left ?? '',
        row.on_order_qty,
        row.suggested_qty,
        row.supplier_name ?? '',
        row.last_cost,
        t(`reorder.reason.${row.reason}`),
      ]
        .map(cell)
        .join(',')
    );
    const blob = new Blob([`${header.map(cell).join(',')}\n${lines.join('\n')}`], {
      type: 'text/csv;charset=utf-8',
    });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    // The shop's LOCAL date — `toISOString()` is UTC and would name the file
    // after the wrong day for every shop east of Greenwich in the evening.
    anchor.download = `reorder-${toLocalDateString(new Date())}.csv`;
    anchor.click();
    URL.revokeObjectURL(url);
  };

  const reasonText = (row: ReorderSuggestion) => {
    const key = `reorder.reason.${row.reason}`;
    const label = t(key);
    return label === key ? row.reason : label;
  };

  const reasonColor = (row: ReorderSuggestion) => {
    if (row.reason === 'negative') return '#b91c1c';
    if (row.reason === 'expiring_soon') return '#b45309';
    if (row.reason === 'no_data') return '#6b7280';
    if (row.needs_reorder) return '#0369a1';
    return '#15803d';
  };

  const searchRef = useRef<HTMLInputElement>(null);

  const listNav = useListKeyboard({
    count: filtered.length,
    // Enter on the highlighted row picks it — the list keyboard must DO
    // something on this page, not only move a highlight.
    onOpen: (index) => {
      const row = filtered[index];
      if (row && row.needs_reorder) toggleRow(row.product_id);
    },
  });

  useKeyboardScope({
    kind: 'page',
    label: t('reorder.title'),
    actions: {
      search: () => searchRef.current?.focus(),
      // Ctrl+N is the app-wide "primary action" key. On this page the primary
      // action is turning the ticked suggestions into draft purchase orders.
      new_record: () => void createOrders(),
    },
    shortcuts: [
      { action: 'search', label: t('reorder.searchPlaceholder') },
      { action: 'new_record', label: t('reorder.createOrders') },
      { keys: '↑ / ↓', label: t('reorder.keyboardMove') },
    ],
  });

  return (
    <div className="page">
      <div className="page-header">
        <h1>{t('reorder.title')}</h1>
        <div className="row-btns">
          <button className="btn btn-sm" onClick={() => void load()} disabled={loading}>
            {t('reorder.refresh')}
          </button>
          <button className="btn btn-sm" onClick={exportCsv} disabled={filtered.length === 0}>
            {t('reorder.exportCsv')}
          </button>
          <button className="btn btn-sm" onClick={() => onNavigate?.('purchases')}>
            {t('reorder.openPurchases')}
          </button>
        </div>
      </div>

      {error && <div className="notice" style={{ color: 'var(--danger, #b91c1c)' }}>{error}</div>}
      {notice && <div className="notice" style={{ color: 'var(--ok, #15803d)' }}>{notice}</div>}

      {settings && (
        <div className="panel" style={{ marginBottom: 12 }}>
          <div className="panel-title">{t('reorder.settingsTitle')}</div>
          <div className="form-row" style={{ display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'end' }}>
            {(
              [
                ['window_days', 'reorder.windowDays'],
                ['safety_days', 'reorder.safetyDays'],
                ['cover_days', 'reorder.coverDays'],
                ['default_lead_days', 'reorder.defaultLeadDays'],
              ] as const
            ).map(([key, label]) => (
              <label key={key} style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                <span className="small muted">{t(label)}</span>
                <input
                  type="number"
                  min={key === 'window_days' ? 1 : 0}
                  max={365}
                  value={settings[key]}
                  disabled={!isOwner}
                  onChange={(e) =>
                    setSettings((prev) =>
                      prev ? { ...prev, [key]: Number(e.target.value) || 0 } : prev
                    )
                  }
                  style={{ width: 110 }}
                />
              </label>
            ))}
            {isOwner && (
              <button className="btn btn-primary" onClick={() => void saveSettings()}>
                {t('reorder.saveSettings')}
              </button>
            )}
          </div>
          <label
            style={{ display: 'flex', gap: 6, alignItems: 'center', marginTop: 10 }}
          >
            <input
              type="checkbox"
              checked={settings.scope_branch}
              disabled={!isOwner}
              onChange={(e) =>
                setSettings((prev) =>
                  prev ? { ...prev, scope_branch: e.target.checked } : prev
                )
              }
            />
            <span className="small muted">{t('reorder.scopeBranch')}</span>
          </label>
          <label
            style={{ display: 'flex', gap: 6, alignItems: 'center', marginTop: 10 }}
          >
            <input
              type="checkbox"
              checked={settings.scope_warehouse}
              disabled={!isOwner}
              onChange={(e) =>
                setSettings((prev) =>
                  prev ? { ...prev, scope_warehouse: e.target.checked } : prev
                )
              }
            />
            <span className="small muted">{t('reorder.scopeWarehouse')}</span>
          </label>
          {settings.scope_branch && (
            <div className="small muted">{t('reorder.scopeBranchOn')}</div>
          )}
          {!isOwner && <div className="small muted">{t('reorder.ownerOnly')}</div>}
        </div>
      )}

      <div className="form-row" style={{ display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'center', marginBottom: 12 }}>
        <input
          ref={searchRef}
          type="search"
          placeholder={t('reorder.searchPlaceholder')}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          style={{ minWidth: 220 }}
        />
        <select value={supplierFilter} onChange={(e) => setSupplierFilter(Number(e.target.value))}>
          <option value={0}>{t('reorder.allSuppliers')}</option>
          {suppliers.map((supplier) => (
            <option key={supplier.id} value={supplier.id}>
              {supplier.name}
            </option>
          ))}
        </select>
        <select value={categoryFilter} onChange={(e) => setCategoryFilter(e.target.value)}>
          <option value="">{t('reorder.allCategories')}</option>
          {categories.map((category) => (
            <option key={category} value={category}>
              {category}
            </option>
          ))}
        </select>
        <label style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
          <input type="checkbox" checked={onlyBelow} onChange={(e) => setOnlyBelow(e.target.checked)} />
          <span>{t('reorder.onlyBelow')}</span>
        </label>
        {settings?.scope_warehouse && (
          <select
            value={warehouseId}
            onChange={(e) => setWarehouseId(Number(e.target.value))}
            aria-label={t('reorder.warehouse')}
          >
            <option value={0}>{t('reorder.allWarehouses')}</option>
            {warehouses.map((warehouse) => (
              <option key={warehouse.id} value={warehouse.id}>
                {warehouse.name}
              </option>
            ))}
          </select>
        )}
        <span className="small muted">
          {t('reorder.shown', { shown: filtered.length, total: rows.length })}
        </span>
      </div>

      <div className="panel">
        <div className="table-wrap" style={{ overflowX: 'auto' }} {...listNav.getContainerProps()}>
          <table className="data-table">
            <thead>
              <tr>
                <th>
                  <input
                    type="checkbox"
                    checked={allSelected}
                    onChange={toggleAll}
                    disabled={selectable.length === 0}
                    aria-label={t('reorder.selectAll')}
                  />
                </th>
                <th>{t('reorder.product')}</th>
                <th style={{ textAlign: 'right' }}>{t('reorder.stock')}</th>
                <th style={{ textAlign: 'right' }}>{t('reorder.avgPerDay')}</th>
                <th style={{ textAlign: 'right' }}>{t('reorder.daysLeft')}</th>
                <th style={{ textAlign: 'right' }}>{t('reorder.onOrder')}</th>
                <th style={{ textAlign: 'right' }}>{t('reorder.reorderPoint')}</th>
                <th style={{ textAlign: 'right' }}>{t('reorder.suggested')}</th>
                <th>{t('reorder.supplier')}</th>
                <th style={{ textAlign: 'right' }}>{t('reorder.lastCost')}</th>
                <th>{t('reorder.reasonLabel')}</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((row, i) => (
                <tr {...listNav.getRowProps(i)} key={row.product_id}>
                  <td>
                    <input
                      type="checkbox"
                      checked={selected.has(row.product_id)}
                      disabled={!row.needs_reorder}
                      onChange={() => toggleRow(row.product_id)}
                      aria-label={`${t('reorder.select')} ${row.name}`}
                    />
                  </td>
                  <td>
                    <div style={{ fontWeight: 600 }}>{row.name}</div>
                    <div className="small muted">{row.sku || row.barcode || '—'}</div>
                  </td>
                  <td style={{ textAlign: 'right' }}>{row.stock_qty}</td>
                  <td style={{ textAlign: 'right' }}>{row.avg_daily_sales}</td>
                  <td style={{ textAlign: 'right' }}>{row.days_left ?? '—'}</td>
                  <td style={{ textAlign: 'right' }}>{row.on_order_qty}</td>
                  <td style={{ textAlign: 'right' }}>{row.reorder_point}</td>
                  <td style={{ textAlign: 'right' }}>
                    <input
                      type="number"
                      min={0}
                      step="any"
                      value={qty[row.product_id] ?? row.suggested_qty}
                      disabled={!row.needs_reorder}
                      onChange={(e) =>
                        setQty((prev) => ({ ...prev, [row.product_id]: Number(e.target.value) || 0 }))
                      }
                      style={{ width: 90, textAlign: 'right' }}
                    />
                  </td>
                  <td>{row.supplier_name ?? <span className="muted">{t('reorder.noSupplier')}</span>}</td>
                  <td style={{ textAlign: 'right' }}>{formatMoney(row.last_cost)}</td>
                  <td>
                    <span
                      className="badge"
                      style={{
                        color: reasonColor(row),
                        border: `1px solid ${reasonColor(row)}`,
                        borderRadius: 10,
                        padding: '1px 8px',
                        fontSize: 11,
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {reasonText(row)}
                    </span>
                    {row.expiring_qty > 0 && (
                      <div className="small muted">
                        {t('reorder.expiringQty', { qty: row.expiring_qty })}
                      </div>
                    )}
                  </td>
                </tr>
              ))}
              {!loading && filtered.length === 0 && (
                <tr>
                  <td colSpan={11} className="muted center" style={{ padding: 24 }}>
                    {t('reorder.empty')}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        <div
          style={{
            display: 'flex',
            gap: 16,
            alignItems: 'center',
            justifyContent: 'flex-end',
            paddingTop: 12,
            flexWrap: 'wrap',
          }}
        >
          <span className="small muted">
            {t('reorder.selectedSummary', { count: selectedRows.length, cost: formatMoney(selectedCost) })}
          </span>
          <button
            className="btn btn-primary"
            onClick={() => void createOrders()}
            disabled={selectedRows.length === 0}
          >
            {t('reorder.createOrders')}
          </button>
        </div>
      </div>
    </div>
  );
}
