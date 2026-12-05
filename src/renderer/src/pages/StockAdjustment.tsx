import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type {
  NavPage,
  Product,
  StockAdjustmentImportResult,
  StockAdjustmentPreview,
  StockAdjustmentRow,
} from '../../../shared/types';
import { STOCK_ADJUSTMENT_REASONS } from '../../../shared/stockAdjustment';
import { Modal } from '../components/Modal';
import { KeyboardInput } from '../components/KeyboardInput';
import { DateInput } from '../components/DateInput';
import { useListKeyboard } from '../hooks/useListKeyboard';
import { useKeyboardScope } from '../hooks/useKeyboardScope';
import { downloadBytes } from '../utils/download';
import { fileBytesFromResult } from '../../../shared/binaryTransfer';
import { toBase64Payload } from '../../../shared/binaryTransfer';

/**
 * Stock Adjustment — the screen.
 *
 * Two ways to correct the stock:
 *   1. a MANUAL adjustment (the modal): one product, a signed change, a
 *      reason and an optional batch / expiry / mfg date;
 *   2. an IMPORT: a CSV or XLSX file whose rows are previewed (with the
 *      problems shown inline) before anything is applied.
 *
 * The screen is a thin shell: every number and every rule comes from the
 * service (`src/main/services/stockAdjustment.ts`) and from the shared rule
 * book (`src/shared/stockAdjustment.ts`), so the desktop app and the web app
 * behave exactly the same — they run the same code.
 */

const fmt = (n: number) => Number(n ?? 0).toLocaleString(undefined, { maximumFractionDigits: 3 });
const signed = (n: number) => (Number(n) > 0 ? `+${fmt(n)}` : fmt(n));

export default function StockAdjustment({ onNavigate }: { onNavigate?: (page: NavPage) => void }) {
  const { t } = useTranslation();

  const [rows, setRows] = useState<StockAdjustmentRow[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [search, setSearch] = useState('');

  // the manual-adjustment modal
  const [adjustOpen, setAdjustOpen] = useState(false);
  const [form, setForm] = useState({
    product_id: '' as number | '',
    qty_change: '',
    reason: 'stock_count',
    batch_no: '',
    expiry_date: '',
    mfg_date: '',
    note: '',
  });
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState('');

  // the import preview
  const [preview, setPreview] = useState<StockAdjustmentPreview | null>(null);
  const [importing, setImporting] = useState(false);
  const [importResult, setImportResult] = useState<StockAdjustmentImportResult | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);

  const searchRef = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const list = await window.api.stockAdjustment.list({ limit: 300 });
      setRows(Array.isArray(list) ? list : []);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setRows([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    window.api.inventory
      .list()
      .then((list) => setProducts(Array.isArray(list) ? list : []))
      .catch(() => setProducts([]));
  }, []);

  const filteredRows = useMemo(() => {
    const needle = search.trim().toLowerCase();
    if (!needle) return rows;
    return rows.filter((r) =>
      `${r.product_name ?? ''} ${r.sku ?? ''} ${r.barcode ?? ''} ${r.reason ?? ''} ${r.username ?? ''}`
        .toLowerCase()
        .includes(needle)
    );
  }, [rows, search]);

  const listNav = useListKeyboard({ count: filteredRows.length });

  useKeyboardScope({
    kind: 'page',
    label: t('stockAdjustment.title'),
    actions: {
      search: () => searchRef.current?.focus(),
      new_record: () => openAdjust(),
    },
    shortcuts: [
      { action: 'search', label: t('stockAdjustment.searchPlaceholder') },
      { action: 'new_record', label: t('stockAdjustment.newAdjustment') },
    ],
  });

  function openAdjust() {
    setForm({
      product_id: '',
      qty_change: '',
      reason: 'stock_count',
      batch_no: '',
      expiry_date: '',
      mfg_date: '',
      note: '',
    });
    setFormError('');
    setAdjustOpen(true);
  }

  const selectedProduct = useMemo(
    () => products.find((p) => p.id === Number(form.product_id)) ?? null,
    [products, form.product_id]
  );

  async function saveAdjustment() {
    setFormError('');
    const productId = Number(form.product_id);
    if (!productId) {
      setFormError(t('stockAdjustment.errors.pickProduct'));
      return;
    }
    const qty = Number(form.qty_change);
    if (!Number.isFinite(qty) || qty === 0) {
      setFormError(t('stockAdjustment.errors.badQty'));
      return;
    }
    setSaving(true);
    try {
      await window.api.stockAdjustment.adjust({
        product_id: productId,
        qty_change: qty,
        reason: form.reason,
        note: form.note || null,
        batch_no: form.batch_no || null,
        expiry_date: form.expiry_date || null,
        mfg_date: form.mfg_date || null,
      });
      setAdjustOpen(false);
      setNotice(t('stockAdjustment.saved'));
      await load();
    } catch (e) {
      setFormError(e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  }

  async function handleImportFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setError('');
    setImportResult(null);
    try {
      const buf = await file.arrayBuffer();
      // Base64, not raw bytes: the web transport is JSON, where a Uint8Array
      // would arrive as a plain object and break the parser.
      const result = await window.api.stockAdjustment.previewImport(
        file.name,
        toBase64Payload(new Uint8Array(buf))
      );
      setPreview(result);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      if (fileRef.current) fileRef.current.value = '';
    }
  }

  async function applyImport() {
    if (!preview) return;
    setImporting(true);
    setError('');
    try {
      const result = await window.api.stockAdjustment.import({
        file_name: preview.file_name,
        rows: preview.rows.map((r) => ({ row: r.row, values: r.values })),
      });
      setImportResult(result);
      setPreview(null);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setImporting(false);
    }
  }

  async function saveTemplate() {
    try {
      const res = await window.api.stockAdjustment.saveTemplate();
      const bytes = fileBytesFromResult(res);
      if (bytes) {
        downloadBytes(bytes, 'stock-adjustment-template.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      } else if (res === true) {
        setNotice(t('stockAdjustment.templateSaved'));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  async function exportCsv() {
    try {
      const res = await window.api.stockAdjustment.exportCsv({ limit: 1000 });
      const bytes = fileBytesFromResult(res);
      if (bytes) {
        downloadBytes(bytes, 'stock-adjustments.csv', 'text/csv;charset=utf-8');
      } else if (res === true) {
        setNotice(t('stockAdjustment.exported'));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  return (
    <div className="page">
      <div className="page-header">
        <h1>{t('stockAdjustment.title')}</h1>
        <div className="row-btns">
          <button className="btn btn-sm btn-primary" onClick={openAdjust}>
            {t('stockAdjustment.newAdjustment')}
          </button>
          <button className="btn btn-sm" onClick={() => fileRef.current?.click()}>
            {t('stockAdjustment.import')}
          </button>
          <button className="btn btn-sm" onClick={saveTemplate}>
            {t('stockAdjustment.downloadTemplate')}
          </button>
          <button className="btn btn-sm" onClick={exportCsv} disabled={rows.length === 0}>
            {t('stockAdjustment.exportCsv')}
          </button>
          <button className="btn btn-sm" onClick={load} disabled={loading}>
            {t('stockAdjustment.refresh')}
          </button>
        </div>
      </div>

      <input
        ref={fileRef}
        type="file"
        accept=".csv,.xlsx,.xls"
        style={{ display: 'none' }}
        onChange={handleImportFileChange}
        data-testid="stock-adjustment-file"
      />

      {error && <div className="alert alert-error">{error}</div>}
      {notice && <div className="alert alert-ok">{notice}</div>}
      {importResult && (
        <div className={`alert ${importResult.failed ? 'alert-warn' : 'alert-ok'}`}>
          {t('stockAdjustment.importDone', {
            applied: importResult.applied,
            failed: importResult.failed,
          })}
          {importResult.errors.length > 0 && (
            <ul style={{ margin: '6px 0 0 18px' }}>
              {importResult.errors.slice(0, 20).map((er, i) => (
                <li key={`${er.row}-${i}`}>
                  {t('stockAdjustment.row')} {er.row}: {er.message}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      <div className="form-row" style={{ marginBottom: 12 }}>
        <input
          ref={searchRef}
          className="field-input"
          placeholder={t('stockAdjustment.searchPlaceholder')}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <span className="muted">
          {t('stockAdjustment.shown', { shown: filteredRows.length, total: rows.length })}
        </span>
      </div>

      {loading ? (
        <div className="muted center">{t('stockAdjustment.loading')}</div>
      ) : filteredRows.length === 0 ? (
        <div className="muted center">{t('stockAdjustment.empty')}</div>
      ) : (
        <div {...listNav.getContainerProps()}>
          <table className="data-table">
            <thead>
              <tr>
                <th>{t('stockAdjustment.date')}</th>
                <th>{t('stockAdjustment.product')}</th>
                <th style={{ textAlign: 'right' }}>{t('stockAdjustment.change')}</th>
                <th style={{ textAlign: 'right' }}>{t('stockAdjustment.stockBefore')}</th>
                <th style={{ textAlign: 'right' }}>{t('stockAdjustment.stockAfter')}</th>
                <th>{t('stockAdjustment.reason')}</th>
                <th>{t('stockAdjustment.batch')}</th>
                <th>{t('stockAdjustment.source')}</th>
                <th>{t('stockAdjustment.user')}</th>
              </tr>
            </thead>
            <tbody>
              {filteredRows.map((r, i) => (
                <tr {...listNav.getRowProps(i)} key={r.id}>
                  <td>{String(r.created_at ?? '').slice(0, 19).replace('T', ' ')}</td>
                  <td>
                    {r.product_name ?? '—'}
                    {r.sku ? ` (${r.sku})` : ''}
                  </td>
                  <td
                    style={{
                      textAlign: 'right',
                      color: Number(r.qty_change) < 0 ? 'var(--danger)' : 'var(--success)',
                      fontWeight: 600,
                    }}
                  >
                    {signed(r.qty_change)}
                  </td>
                  <td style={{ textAlign: 'right' }}>{fmt(r.stock_before)}</td>
                  <td style={{ textAlign: 'right' }}>{fmt(r.stock_after)}</td>
                  <td>{t(`stockAdjustment.reasons.${r.reason}`, { defaultValue: r.reason })}</td>
                  <td>{r.batch_no ?? '—'}</td>
                  <td>{r.source === 'import' ? t('stockAdjustment.sourceImport') : t('stockAdjustment.sourceManual')}</td>
                  <td>{r.username ?? '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* ── the manual adjustment ─────────────────────────────────────────── */}
      {adjustOpen && (
        <Modal
          onClose={() => setAdjustOpen(false)}
          onSubmit={saveAdjustment}
          title={t('stockAdjustment.newAdjustment')}
          className="modal-sm"
          shortcuts={[
            { action: 'save', label: t('stockAdjustment.save') },
          ]}
          actions={{ save: saveAdjustment }}
          footer={
            <>
              <button className="btn btn-primary" onClick={saveAdjustment} disabled={saving}>
                {t('stockAdjustment.save')}
              </button>
              <button className="btn" onClick={() => setAdjustOpen(false)}>
                {t('buttons.cancel')}
              </button>
            </>
          }
        >
          {formError && <div className="alert alert-error">{formError}</div>}
          <div className="form-group">
            <label>{t('stockAdjustment.product')}</label>
            <select
              className="field-select"
              value={form.product_id}
              onChange={(e) =>
                setForm({ ...form, product_id: e.target.value ? Number(e.target.value) : '' })
              }
              data-testid="stock-adjustment-product"
            >
              <option value="">{t('stockAdjustment.pickProduct')}</option>
              {products.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                  {p.sku ? ` (${p.sku})` : ''}
                </option>
              ))}
            </select>
            {selectedProduct && (
              <div className="muted" style={{ marginTop: 4 }}>
                {t('stockAdjustment.currentStock')}: {fmt(selectedProduct.stock_qty)}
              </div>
            )}
          </div>

          <div className="form-group">
            <label>{t('stockAdjustment.qtyChange')}</label>
            <KeyboardInput
              decimals
              value={form.qty_change}
              onChange={(e) => setForm({ ...form, qty_change: e.target.value })}
              placeholder={t('stockAdjustment.qtyChangePlaceholder')}
            />
            <div className="muted" style={{ marginTop: 4 }}>
              {t('stockAdjustment.qtyChangeHelp')}
            </div>
          </div>

          <div className="form-group">
            <label>{t('stockAdjustment.reason')}</label>
            <select
              className="field-select"
              value={form.reason}
              onChange={(e) => setForm({ ...form, reason: e.target.value })}
            >
              {STOCK_ADJUSTMENT_REASONS.map((r) => (
                <option key={r} value={r}>
                  {t(`stockAdjustment.reasons.${r}`)}
                </option>
              ))}
            </select>
          </div>

          <div className="form-group">
            <label>{t('stockAdjustment.batch')}</label>
            <input
              className="field-input"
              value={form.batch_no}
              onChange={(e) => setForm({ ...form, batch_no: e.target.value })}
              placeholder={t('stockAdjustment.batchPlaceholder')}
            />
          </div>

          <div className="form-row">
            <div className="form-group">
              <label>{t('stockAdjustment.expiry')}</label>
              <DateInput value={form.expiry_date} onChange={(v) => setForm({ ...form, expiry_date: v })} />
            </div>
            <div className="form-group">
              <label>{t('stockAdjustment.mfgDate')}</label>
              <DateInput value={form.mfg_date} onChange={(v) => setForm({ ...form, mfg_date: v })} />
            </div>
          </div>

          <div className="form-group">
            <label>{t('stockAdjustment.note')}</label>
            <input
              className="field-input"
              value={form.note}
              onChange={(e) => setForm({ ...form, note: e.target.value })}
            />
          </div>
        </Modal>
      )}

      {/* ── the import preview ────────────────────────────────────────────── */}
      {preview && (
        <Modal
          onClose={() => setPreview(null)}
          title={t('stockAdjustment.previewTitle', { file: preview.file_name })}
          className="modal-lg"
          footer={
            <>
              <button
                className="btn btn-primary"
                onClick={applyImport}
                disabled={importing || preview.valid === 0}
              >
                {t('stockAdjustment.applyValid', { count: preview.valid })}
              </button>
              <button className="btn" onClick={() => setPreview(null)}>
                {t('buttons.cancel')}
              </button>
            </>
          }
        >
          <div className="muted" style={{ marginBottom: 8 }}>
            {t('stockAdjustment.previewSummary', {
              total: preview.total,
              valid: preview.valid,
              invalid: preview.invalid,
            })}
          </div>
          <div style={{ maxHeight: '50vh', overflow: 'auto' }}>
            <table className="data-table">
              <thead>
                <tr>
                  <th>{t('stockAdjustment.row')}</th>
                  <th>{t('stockAdjustment.product')}</th>
                  <th style={{ textAlign: 'right' }}>{t('stockAdjustment.change')}</th>
                  <th>{t('stockAdjustment.reason')}</th>
                  <th>{t('stockAdjustment.batch')}</th>
                  <th>{t('stockAdjustment.problems')}</th>
                </tr>
              </thead>
              <tbody>
                {preview.rows.map((r) => (
                  <tr key={r.row} style={r.ok ? undefined : { background: 'var(--danger-soft, rgba(220,38,38,.08))' }}>
                    <td>{r.row}</td>
                    <td>
                      {r.product_name ?? '—'}
                      {r.sku ? ` (${r.sku})` : ''}
                    </td>
                    <td style={{ textAlign: 'right' }}>{r.qty_change === null ? '—' : signed(r.qty_change)}</td>
                    <td>{t(`stockAdjustment.reasons.${r.reason}`, { defaultValue: r.reason })}</td>
                    <td>{r.batch_no ?? '—'}</td>
                    <td style={{ color: r.ok ? 'var(--success)' : 'var(--danger)' }}>
                      {r.ok ? t('stockAdjustment.rowOk') : r.errors.join('; ')}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Modal>
      )}
    </div>
  );
}
