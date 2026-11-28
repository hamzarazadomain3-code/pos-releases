import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { Product, StockLedgerResult, StockLedgerType } from '../../../shared/types';
import { DateInput } from '../components/DateInput';
import { useListKeyboard } from '../hooks/useListKeyboard';
import { useKeyboardScope } from '../hooks/useKeyboardScope';
import { downloadBytes } from '../utils/download';

/**
 * Stock Transaction ledger (Phase 6, M6.B).
 *
 * The per-item stock history: 8 KPI cards (opening, purchase, purchase-return,
 * sale, sale-return, adjustment +, adjustment -, current), the movement rows
 * with their running balance, the type chips that filter the rows, the date
 * range, and an Excel export of what is on screen.
 *
 * Every number comes from the main process' `stockLedger:get`, which reads the
 * SAME `stock_movements` rows the Inventory screen reads — so this screen can
 * never disagree with the Inventory screen (Phase 0.4).
 */

const PAGE_SIZE = 100;

interface Chip {
  type: StockLedgerType;
  labelKey: string;
  tone: 'in' | 'out' | 'neutral';
}

const CHIPS: Chip[] = [
  { type: 'purchase', labelKey: 'stockLedger.purchases', tone: 'in' },
  { type: 'purchase_return', labelKey: 'stockLedger.purchaseReturn', tone: 'out' },
  { type: 'sale', labelKey: 'stockLedger.sales', tone: 'out' },
  { type: 'sale_return', labelKey: 'stockLedger.saleReturn', tone: 'in' },
  { type: 'adjustment_plus', labelKey: 'stockLedger.adjustmentPlus', tone: 'in' },
  { type: 'adjustment_minus', labelKey: 'stockLedger.adjustmentMinus', tone: 'out' },
];

const fmt = (n: number) =>
  Number(n ?? 0).toLocaleString(undefined, { maximumFractionDigits: 3 });

const signed = (n: number) => (Number(n) > 0 ? `+${fmt(n)}` : fmt(n));

export default function StockLedger() {
  const { t } = useTranslation();
  const [products, setProducts] = useState<Product[]>([]);
  const [productId, setProductId] = useState<number | ''>('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [activeTypes, setActiveTypes] = useState<StockLedgerType[]>([]);
  const [page, setPage] = useState(1);
  const [data, setData] = useState<StockLedgerResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const productRef = useRef<HTMLSelectElement>(null);

  const load = useCallback(async () => {
    if (!productId) {
      setData(null);
      return;
    }
    setLoading(true);
    setError('');
    try {
      const result = await window.api.stockLedger.get({
        productId: Number(productId),
        from: from || null,
        to: to || null,
        types: activeTypes.length ? activeTypes : null,
        page,
        pageSize: PAGE_SIZE,
      });
      setData(result);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setData(null);
    } finally {
      setLoading(false);
    }
  }, [productId, from, to, activeTypes, page]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const list = await window.api.inventory.list();
        if (cancelled) return;
        setProducts(list);
        if (list.length > 0) setProductId((current) => current || list[0].id);
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : String(e));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const rows = data?.rows ?? [];
  const listNav = useListKeyboard({ count: rows.length });

  useKeyboardScope({
    kind: 'page',
    label: 'Stock Transaction Ledger',
    actions: { search: () => productRef.current?.focus() },
    shortcuts: [
      { action: 'search', label: 'Focus the product filter' },
      { keys: '↑ / ↓', label: 'Move between movements' },
    ],
  });

  const toggleType = (type: StockLedgerType) => {
    setPage(1);
    setActiveTypes((current) =>
      current.includes(type) ? current.filter((t) => t !== type) : [...current, type]
    );
  };

  const kpiCards = useMemo(() => {
    const k = data?.kpis;
    if (!k) return [];
    // The flow cards carry a sign (+ / -) because a direction matters there.
    // Opening and Current Stock are a LEVEL, so they are shown plain.
    return [
      { label: t('stockLedger.opening'), value: k.opening, tone: 'neutral' as const, signed: false },
      { label: t('stockLedger.purchases'), value: k.purchase, tone: 'in' as const, signed: true },
      { label: t('stockLedger.purchaseReturn'), value: k.purchase_return, tone: 'out' as const, signed: true },
      { label: t('stockLedger.sales'), value: k.sale, tone: 'out' as const, signed: true },
      { label: t('stockLedger.saleReturn'), value: k.sale_return, tone: 'in' as const, signed: true },
      { label: t('stockLedger.adjustmentPlus'), value: k.adjustment_plus, tone: 'in' as const, signed: true },
      { label: t('stockLedger.adjustmentMinus'), value: k.adjustment_minus, tone: 'out' as const, signed: true },
      { label: t('stockLedger.currentStock'), value: k.current, tone: 'neutral' as const, signed: false },
    ];
  }, [data, t]);

  const exportExcel = async () => {
    if (!data || !productId) return;
    const product = products.find((p) => p.id === Number(productId));
    const header = ['Date', 'Type', 'Reason', 'Change', 'Balance', 'User', 'Branch'];
    const body = rows.map((r) => [
      String(r.date).slice(0, 19).replace('T', ' '),
      r.ref_type ?? '',
      r.reason ?? '',
      Number(r.change_qty),
      Number(r.balance),
      r.user_name ?? '',
      r.branch_name ?? '',
    ]);
    // A tiny, dependency-free CSV (the browser downloads it as a .csv; Excel
    // opens it directly). The shop's Excel button on the reports page is the
    // .xlsx path; this screen keeps its export dependency-free.
    const csv = [header, ...body]
      .map((line) =>
        line
          .map((cell) => {
            const s = String(cell ?? '');
            return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
          })
          .join(',')
      )
      .join('\r\n');
    const bytes = new TextEncoder().encode('﻿' + csv);
    downloadBytes(bytes, `stock-ledger-${(product?.name || 'product').replace(/[^a-z0-9]+/gi, '-')}.csv`, 'text/csv;charset=utf-8');
  };

  return (
    <div className="page">
      <div className="page-header">
        <h1>{t('stockLedger.title')}</h1>
        <div className="row-btns">
          <button className="btn btn-sm" onClick={load} disabled={!productId || loading}>
            {t('stockLedger.refresh')}
          </button>
          <button className="btn btn-sm" onClick={exportExcel} disabled={!productId || rows.length === 0}>
            {t('stockLedger.export')}
          </button>
        </div>
      </div>

      {/* the filter row */}
      <div className="form-row" style={{ marginBottom: 12 }}>
        <select
          ref={productRef}
          value={productId}
          onChange={(e) => {
            setPage(1);
            setProductId(e.target.value ? Number(e.target.value) : '');
          }}
        >
          <option value="">{t('stockLedger.product')}</option>
          {products.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
        <DateInput value={from} onChange={(v) => { setPage(1); setFrom(v); }} placeholder={t('stockLedger.from')} />
        <DateInput value={to} onChange={(v) => { setPage(1); setTo(v); }} placeholder={t('stockLedger.to')} />
        {(from || to) && (
          <button className="btn btn-sm" onClick={() => { setPage(1); setFrom(''); setTo(''); }}>
            {t('stockLedger.clearDates')}
          </button>
        )}
      </div>

      {error && <div className="alert alert-error">{error}</div>}

      {!productId ? (
        <div className="muted center">{t('stockLedger.pickProduct')}</div>
      ) : (
        <>
          {/* the 8 KPI cards */}
          <div className="ledger-kpi-grid" style={{ marginBottom: 12 }}>
            {kpiCards.map((card) => (
              <div key={card.label} className={`ledger-kpi ledger-kpi-${card.tone}`}>
                <span className="ledger-kpi-label">{card.label}</span>
                <span className="ledger-kpi-value">{card.signed ? signed(card.value) : fmt(card.value)}</span>
              </div>
            ))}
          </div>

          {/* the type chips */}
          <div className="ledger-chips" style={{ marginBottom: 12 }}>
            {CHIPS.map((chip) => (
              <button
                key={chip.type}
                className={`ledger-chip ledger-chip-${chip.tone} ${activeTypes.includes(chip.type) ? 'is-active' : ''}`}
                onClick={() => toggleType(chip.type)}
              >
                {t(chip.labelKey)}
              </button>
            ))}
            {activeTypes.length > 0 && (
              <button className="ledger-chip is-clear" onClick={() => { setPage(1); setActiveTypes([]); }}>
                {t('stockLedger.showAll')}
              </button>
            )}
          </div>

          {loading ? (
            <div className="muted center">Loading...</div>
          ) : rows.length === 0 ? (
            <div className="muted center">{t('stockLedger.noRows')}</div>
          ) : (
            <div {...listNav.getContainerProps()}>
              <table className="data-table">
                <thead>
                  <tr>
                    <th>{t('stockLedger.date')}</th>
                    <th>{t('stockLedger.type')}</th>
                    <th>{t('stockLedger.reason')}</th>
                    <th style={{ textAlign: 'right' }}>{t('stockLedger.change')}</th>
                    <th style={{ textAlign: 'right' }}>{t('stockLedger.balance')}</th>
                    <th>{t('stockLedger.user')}</th>
                    <th>{t('stockLedger.branch')}</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r, i) => (
                    <tr {...listNav.getRowProps(i)} key={r.id}>
                      <td>{String(r.date).slice(0, 19).replace('T', ' ')}</td>
                      <td>{r.ref_type ?? '—'}</td>
                      <td>{r.reason ?? '—'}</td>
                      <td style={{ textAlign: 'right', color: Number(r.change_qty) < 0 ? 'var(--danger)' : 'var(--success)' }}>
                        {signed(r.change_qty)}
                      </td>
                      <td style={{ textAlign: 'right', fontWeight: 600 }}>{fmt(r.balance)}</td>
                      <td>{r.user_name ?? '—'}</td>
                      <td>{r.branch_name ?? '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {/* pagination */}
          {data && data.total > PAGE_SIZE && (
            <div className="pagination" style={{ marginTop: 12 }}>
              <button
                className="btn btn-sm"
                disabled={data.page <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
              >
                Previous
              </button>
              <span className="muted">
                Page {data.page} of {Math.ceil(data.total / PAGE_SIZE)}
              </span>
              <button
                className="btn btn-sm"
                disabled={data.page >= Math.ceil(data.total / PAGE_SIZE)}
                onClick={() => setPage((p) => p + 1)}
              >
                Next
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
