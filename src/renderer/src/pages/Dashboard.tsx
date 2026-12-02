import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { DailyStats, DailyTrendRowSimple, HourlyTrendRow, NavPage, TopProductRow } from '../../../shared/types';
import {
  sumPayables,
  sumReceivables,
} from '../../../shared/dashboardMath';
import { resolveDashboardRange, type DashboardRangeKey } from '../../../shared/dashboardMath';
import type { DashboardMetrics } from '../../../shared/types';
import { setPendingReportFilter } from '../utils/reportFilters';
import { formatMoney, getCurrencySymbol } from '../utils/currency';
import { toLocalDateString } from '../utils/dateUtils';
import { DateInput } from '../components/DateInput';

const COLORS = ['#8884d8', '#82ca9d', '#ffc658', '#ff7c7c', '#8dd1e1'];

const CardIcons = {
  sales: (
    <svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
      <line x1="12" y1="1" x2="12" y2="23" />
      <path d="M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6" />
    </svg>
  ),
  bills: (
    <svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
      <path d="M4 2v20l2-1 2 1 2-1 2 1 2-1 2 1 2-1 2 1V2l-2 1-2-1-2 1-2-1-2 1-2-1-2 1Z" />
      <path d="M8 10h8" />
      <path d="M8 14h4" />
    </svg>
  ),
  avg: (
    <svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
      <rect x="4" y="2" width="16" height="20" rx="2" />
      <line x1="8" y1="6" x2="16" y2="6" />
      <line x1="8" y1="10" x2="16" y2="10" />
      <line x1="8" y1="14" x2="12" y2="14" />
    </svg>
  ),
  orders: (
    <svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
      <path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z" />
      <polyline points="3.27 6.96 12 12.01 20.73 6.96" />
      <line x1="12" y1="22.08" x2="12" y2="12" />
    </svg>
  ),
  parties: (
    <svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
      <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" />
      <circle cx="9" cy="7" r="4" />
      <path d="M23 21v-2a4 4 0 0 0-3-3.87" />
      <path d="M16 3.13a4 4 0 0 1 0 7.75" />
    </svg>
  ),
  products: (
    <svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
      <path d="M20 7l-8-4-8 4m16 0l-8 4m8-4v10l-8 4m0-10L4 7m8 4v10M4 7v10l8 4" />
    </svg>
  ),
  outOfStock: (
    <svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z" />
      <polyline points="3.27 6.96 12 12.01 20.73 6.96" />
      <line x1="12" y1="22.08" x2="12" y2="12" />
    </svg>
  ),
  saleReturn: (
    <svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
      <path d="M3 9l9 7 9-7" />
      <path d="M9 22V4" />
    </svg>
  ),
  paymentIn: (
    <svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
      <path d="M12 2v20" />
      <path d="M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6" />
    </svg>
  ),
  paymentOut: (
    <svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
      <path d="M12 2v20" />
      <path d="M5 5H3.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H4" />
    </svg>
  ),
  payable: (
    <svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="12" cy="12" r="10" />
      <line x1="12" y1="8" x2="12" y2="12" />
      <line x1="12" y1="16" x2="12.01" y2="16" />
    </svg>
  ),
  receivable: (
    <svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
      <path d="M12 2v20" />
      <path d="M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6" />
    </svg>
  ),
  expense: (
    <svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
      <line x1="12" y1="1" x2="12" y2="23" />
      <path d="M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6" />
    </svg>
  ),
  lowStock: (
    <svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z" />
      <line x1="12" y1="9" x2="12" y2="13" />
      <line x1="12" y1="17" x2="12.01" y2="17" />
    </svg>
  ),
  negativeStock: (
    <svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z" />
      <polyline points="3.27 6.96 12 12.01 20.73 6.96" />
      <line x1="12" y1="22.08" x2="12" y2="12" />
    </svg>
  ),
  expiring: (
    <svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M6 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V6" />
      <path d="M10 2v4" />
      <path d="M14 2v4" />
      <path d="M18 2v4" />
    </svg>
  ),
};

const KPI_GRADIENTS = {
  sales: 'linear-gradient(135deg, #10b981, #059669)',
  totalSale: 'linear-gradient(135deg, #059669, #047857)',
  bills: 'linear-gradient(135deg, #3b82f6, #1d4ed8)',
  avg: 'linear-gradient(135deg, #8b5cf6, #6d28d9)',
  orders: 'linear-gradient(135deg, #3b82f6, #2563eb)',
  parties: 'linear-gradient(135deg, #2563eb, #1d4ed8)',
  products: 'linear-gradient(135deg, #8b5cf6, #7c3aed)',
  outOfStock: 'linear-gradient(135deg, #ef4444, #dc2626)',
  saleReturn: 'linear-gradient(135deg, #ef4444, #dc2626)',
  paymentIn: 'linear-gradient(135deg, #10b981, #059669)',
  paymentOut: 'linear-gradient(135deg, #ef4444, #dc2626)',
  payable: 'linear-gradient(135deg, #f97316, #ea580c)',
  receivable: 'linear-gradient(135deg, #ec4899, #db2777)',
  expense: 'linear-gradient(135deg, #ef4444, #dc2626)',
  lowStock: 'linear-gradient(135deg, #f97316, #ea580c)',
  negativeStock: 'linear-gradient(135deg, #dc2626, #b91c1c)',
  expiring: 'linear-gradient(135deg, #f59e0b, #d97706)',
};

const KPI_SHADOWS = {
  sales: '0 4px 12px rgba(16, 185, 129, 0.25)',
  totalSale: '0 4px 12px rgba(5, 150, 105, 0.25)',
  bills: '0 4px 12px rgba(59, 130, 246, 0.25)',
  avg: '0 4px 12px rgba(139, 92, 246, 0.25)',
  orders: '0 4px 12px rgba(59, 130, 246, 0.25)',
  parties: '0 4px 12px rgba(37, 99, 235, 0.25)',
  products: '0 4px 12px rgba(139, 92, 246, 0.25)',
  outOfStock: '0 4px 12px rgba(239, 68, 68, 0.25)',
  saleReturn: '0 4px 12px rgba(239, 68, 68, 0.25)',
  paymentIn: '0 4px 12px rgba(16, 185, 129, 0.25)',
  paymentOut: '0 4px 12px rgba(239, 68, 68, 0.25)',
  payable: '0 4px 12px rgba(249, 115, 22, 0.25)',
  receivable: '0 4px 12px rgba(236, 72, 153, 0.25)',
  expense: '0 4px 12px rgba(239, 68, 68, 0.25)',
  lowStock: '0 4px 12px rgba(249, 115, 22, 0.25)',
  negativeStock: '0 4px 12px rgba(220, 38, 38, 0.25)',
  expiring: '0 4px 12px rgba(245, 158, 11, 0.25)',
};

function hoursSinceBackup(iso: string | null): number | null {
  if (!iso) return null;
  const then = new Date(iso).getTime();
  if (Number.isNaN(then)) return null;
  return Math.floor((Date.now() - then) / 3600000);
}

export default function Dashboard({ onNavigate }: { onNavigate?: (page: NavPage) => void }) {
  const { t } = useTranslation();
  const [salesData, setSalesData] = useState<(HourlyTrendRow | DailyTrendRowSimple)[]>([]);
  const [topProducts, setTopProducts] = useState<TopProductRow[]>([]);
  const [dailyStats, setDailyStats] = useState<DailyStats>({
    total_sales: 0,
    bill_count: 0,
    avg_bill: 0,
  });
  const [lowStockCount, setLowStockCount] = useState(0);
  const [outOfStockCount, setOutOfStockCount] = useState(0);
  const [todayExpenses, setTodayExpenses] = useState(0);
  const [negativeStockCount, setNegativeStockCount] = useState(0);
  const [expiringCount, setExpiringCount] = useState(0);
  const [totalProducts, setTotalProducts] = useState(0);
  const [totalParties, setTotalParties] = useState(0);
  const [saleReturnAmount, setSaleReturnAmount] = useState(0);
  const [paymentInAmount, setPaymentInAmount] = useState(0);
  const [paymentOutAmount, setPaymentOutAmount] = useState(0);
  const [payableBalance, setPayableBalance] = useState(0);
  const [receivableBalance, setReceivableBalance] = useState(0);
  const [reorderCount, setReorderCount] = useState(0);
  const [notice, setNotice] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  // Phase D — backup status banner
  const [backupStatus, setBackupStatus] = useState<{ enabled: boolean; lastBackup: string | null; nextRun: string | null } | null>(null);
  const [isOwner, setIsOwner] = useState(false);
  const [backupRunning, setBackupRunning] = useState(false);

  // ── Phase E — the business overview (range + branch + % change) ──────────
  const [rangeKey, setRangeKey] = useState<DashboardRangeKey>('today');
  const [customFrom, setCustomFrom] = useState('');
  const [customTo, setCustomTo] = useState('');
  const [branchId, setBranchId] = useState<number | null>(null);
  const [branches, setBranches] = useState<{ id: number; name: string }[]>([]);
  const [multiBranch, setMultiBranch] = useState(false);
  const [metrics, setMetrics] = useState<DashboardMetrics | null>(null);
  const [metricsBusy, setMetricsBusy] = useState(false);

  const range = useMemo(
    () => resolveDashboardRange(rangeKey, toLocalDateString(new Date()), customFrom, customTo),
    [rangeKey, customFrom, customTo]
  );

  /** A short label for the selected range (used by the older KPI cards). */
  const periodLabel =
    range.from === range.to ? t('dashboardCards.today') : t('dashboardCards.rangeDays', { days: range.days });

  useEffect(() => {
    // The branch filter only appears when the shop actually runs branches.
    window.api.admin.features
      .isEnabled('multi_branch')
      .then(async (enabled) => {
        setMultiBranch(!!enabled);
        if (!enabled) return;
        const rows = await window.api.branches.list().catch(() => []);
        setBranches((rows || []).map((b: any) => ({ id: b.id, name: b.name })));
      })
      .catch(() => setMultiBranch(false));
  }, []);

  /** Open a report with the dashboard's period already applied. */
  const openReport = (page: NavPage, tab?: string) => {
    setPendingReportFilter({
      page,
      from: range.from,
      to: range.to,
      branchId,
      tab,
    });
    onNavigate?.(page);
  };

  const loadData = useCallback(async () => {
    setMetricsBusy(true);
    try {
      const from = range.from;
      const to = range.to;
      // Use hourly trend for a single day, daily trend for a longer range
      const trendPromise = range.from === range.to
        ? window.api.reports.getDailySalesTrend(from, to)
        : window.api.reports.getDailySalesTrendDaily(from, to);

      // Phase E — the period numbers come from ONE payload (the main process
      // adds them up in the database). The dashboard used to pull every sale
      // row of the period into the renderer, twice, just to add them up here.
      const payload = await window.api.reports.metrics({
        from,
        to,
        prevFrom: range.prevFrom,
        prevTo: range.prevTo,
        branchId,
      });
      setMetrics(payload);
      setDailyStats({
        total_sales: payload.sales.value,
        bill_count: payload.bills.value,
        avg_bill: payload.avgBill.value,
      });
      setTopProducts(payload.topProducts);
      setSaleReturnAmount(payload.saleReturns);
      setPaymentInAmount(payload.cashCollected);
      setTodayExpenses(payload.expenses.value);
      setPaymentOutAmount(payload.expenses.value);

      const [trendRaw, lowStock, inventory, parties, suppliers, expiring, reorderCountRaw] = await Promise.all([
        trendPromise,
        window.api.inventory.lowStock().catch(() => []),
        window.api.inventory.list().catch(() => []),
        window.api.customers.list().catch(() => []),
        window.api.purchases.suppliers().catch(() => []),
        window.api.reports.expiringSoon(30).catch(() => []),
        window.api.reorder?.count?.().catch(() => 0) ?? Promise.resolve(0),
      ]);

      const trend = trendRaw as (HourlyTrendRow | DailyTrendRowSimple)[];
      setSalesData(trend);
      setLowStockCount(lowStock.length);
      setOutOfStockCount(inventory.filter((p: any) => p.stock_qty <= 0).length);
      setNegativeStockCount(inventory.filter((p: any) => p.stock_qty < 0).length);
      setTotalProducts(inventory.filter((p: any) => p.active !== 0).length);
      setTotalParties(parties.filter((p: any) => p.active !== 0).length);
      setExpiringCount(expiring.length);

      // Receivable = customers owe the shop. Payable = shop owes suppliers.
      const receivableTotal = sumReceivables(parties);
      setReceivableBalance(receivableTotal);

      const payableTotal = sumPayables(suppliers);
      setPayableBalance(payableTotal);

      setReorderCount(Number(reorderCountRaw) || 0);

      // Phase D — load backup status
      try {
        const status = await window.api.backup.getStatus();
        setBackupStatus(status);
      } catch { /* banner silently hides on error */ }

      setLoaded(true);
    } catch (e) {
      setNotice(e instanceof Error ? e.message : String(e));
    } finally {
      setMetricsBusy(false);
    }
  }, [range, branchId]);

  useEffect(() => {
    loadData();
    const interval = setInterval(() => loadData(), 60000);
    return () => clearInterval(interval);
  }, [loadData]);

  useEffect(() => {
    window.api.auth.currentUser()
      .then((u) => setIsOwner(u?.role === 'owner'))
      .catch(() => setIsOwner(false));
  }, []);

  const fmt = (n: number) => n.toLocaleString(undefined, { maximumFractionDigits: 2 });

  const KpiCard = ({ label, value, icon, gradient, shadow, isNegative }: {
    label: string;
    value: string | number;
    icon: React.ReactNode;
    gradient: string;
    shadow: string;
    isNegative?: boolean;
  }) => (
    <div
      className="billten-kpi-card"
      style={{
        background: gradient,
        boxShadow: shadow,
      }}
    >
      <div className="billten-kpi-icon">{icon}</div>
      <div className="billten-kpi-label">{label}</div>
      <div className="billten-kpi-value" style={{ color: isNegative ? '#fff' : '#fff' }}>
        {value}
      </div>
    </div>
  );

  /**
   * Phase E — one overview card: the number, the % change against the
   * previous period, and a link to the report that produced it.
   */
  const OverviewCard = ({
    label,
    value,
    change,
    onClick,
    invert,
  }: {
    label: string;
    value: string | number;
    change: number | null;
    onClick: () => void;
    invert?: boolean;
  }) => {
    const known = change !== null;
    const up = known && (change as number) > 0;
    const flat = known && (change as number) === 0;
    const good = invert ? !up : up;
    const color = !known || flat ? '#64748b' : good ? '#16a34a' : '#dc2626';
    const arrow = flat ? '—' : up ? '▲' : '▼';
    return (
      <button
        type="button"
        onClick={onClick}
        className="panel"
        style={{
          textAlign: 'left',
          cursor: 'pointer',
          padding: 10,
          border: '1px solid var(--border)',
          borderRadius: 8,
        }}
      >
        <div className="muted small">{label}</div>
        <div style={{ fontSize: 20, fontWeight: 700 }}>{value}</div>
        <div className="small" style={{ color }}>
          {known ? `${arrow} ${Math.abs(change as number)}%` : t('dashboardCards.changeNA')}
          <span className="muted"> · {t('dashboardCards.vsPrevious')}</span>
        </div>
      </button>
    );
  };

  return (
    <div className="page">
      <div className="page-header">
        <h1>Dashboard</h1>
        <div className="toolbar">
          <button className="btn btn-sm" onClick={() => { loadData(); }}>
            Refresh
          </button>
        </div>
      </div>

      {notice && (
        <div className="notice" onClick={() => setNotice(null)}>
          {notice}
        </div>
      )}

      <div style={{ display: 'flex', gap: 8, marginBottom: 12, alignItems: 'center', flexWrap: 'wrap' }}>
        <span className="muted small">{t('dashboardCards.range')}:</span>
        {(['today', '7d', '30d', 'custom'] as DashboardRangeKey[]).map((p) => (
          <button
            key={p}
            className={`btn btn-sm ${rangeKey === p ? 'btn-primary' : ''}`}
            onClick={() => setRangeKey(p)}
          >
            {p === 'today'
              ? t('dashboardCards.today')
              : p === '7d'
                ? t('dashboardCards.last7')
                : p === '30d'
                  ? t('dashboardCards.last30')
                  : t('dashboardCards.custom')}
          </button>
        ))}
        {rangeKey === 'custom' && (
          <>
            {/* The shared date field — never the browser's native date
                widget: the app draws its own themed calendar (and the audit
                suite forbids the OS widget). */}
            <DateInput value={customFrom} onChange={(v) => setCustomFrom(v)} />
            <DateInput value={customTo} onChange={(v) => setCustomTo(v)} />
          </>
        )}
        {multiBranch && branches.length > 0 && (
          <label style={{ display: 'inline-flex', gap: 6, alignItems: 'center' }}>
            <span className="muted small">{t('dashboardCards.branch')}:</span>
            <select
              value={branchId ?? ''}
              onChange={(e) => setBranchId(e.target.value ? Number(e.target.value) : null)}
            >
              <option value="">{t('dashboardCards.allBranches')}</option>
              {branches.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
          </label>
        )}
        <button className="btn btn-sm" onClick={() => { loadData(); }} disabled={metricsBusy}>
          {t('dashboardCards.refresh')}
        </button>
      </div>

      {multiBranch && branchId != null && (
        <p className="muted small" style={{ marginTop: -6, marginBottom: 10 }}>
          {t('dashboardCards.branchScopeNote')}
        </p>
      )}

      {reorderCount > 0 && (
        <div
          className="notice"
          role="button"
          tabIndex={0}
          style={{ cursor: 'pointer', borderLeft: '4px solid #f59e0b', marginBottom: 12 }}
          onClick={() => onNavigate?.('reorder')}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              onNavigate?.('reorder');
            }
          }}
        >
          {t('reorder.dashboardBanner', { count: reorderCount })}
        </div>
      )}

      {/* Phase D — Backup status banner */}
      {backupStatus && backupStatus.enabled && (
        <div
          className="notice"
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 12,
            borderLeft: `4px solid ${(hoursSinceBackup(backupStatus.lastBackup) ?? 999) > 48 ? '#dc2626' : '#16a34a'}`,
            marginBottom: 12,
          }}
        >
          <span
            role="button"
            tabIndex={0}
            style={{ cursor: 'pointer', flex: 1 }}
            onClick={() => onNavigate?.('settings')}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                onNavigate?.('settings');
              }
            }}
          >
            {backupStatus.lastBackup
              ? t('dashboard.backupLast', { hours: hoursSinceBackup(backupStatus.lastBackup) ?? 0 })
              : t('dashboard.backupNever')}
            {backupStatus.nextRun && (
              <span className="muted small" style={{ marginLeft: 8 }}>
                {t('dashboard.backupNext', { next: new Date(backupStatus.nextRun).toLocaleString() })}
              </span>
            )}
          </span>
          {isOwner && (
            <button
              className="btn btn-sm btn-primary"
              disabled={backupRunning}
              onClick={async (e) => {
                e.stopPropagation();
                try {
                  setBackupRunning(true);
                  setNotice(null);
                  const result = await window.api.backup.runNow();
                  setNotice(t('backup.completed', { path: result.localPath }));
                  setBackupStatus(await window.api.backup.getStatus());
                } catch (err) {
                  setNotice(err instanceof Error ? err.message : String(err));
                } finally {
                  setBackupRunning(false);
                }
              }}
            >
              {backupRunning ? t('backup.running') : t('backup.runNow')}
            </button>
          )}
        </div>
      )}

      {/* Phase E — the business overview: one payload, every card links to its report */}
      <div className="panel" style={{ marginBottom: 12 }}>
        <div className="panel-title">{t('dashboardCards.title')}</div>
        <p className="muted small">{t('dashboardCards.hint')}</p>
        {metrics ? (
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))',
              gap: 10,
            }}
          >
            <OverviewCard
              label={t('dashboardCards.sales')}
              value={formatMoney(metrics.sales.value)}
              change={metrics.sales.change}
              onClick={() => openReport('reports', 'sales')}
            />
            <OverviewCard
              label={t('dashboardCards.grossProfit')}
              value={formatMoney(metrics.grossProfit.value)}
              change={metrics.grossProfit.change}
              onClick={() => openReport('reports', 'profitability')}
            />
            <OverviewCard
              label={t('dashboardCards.cashDrawer')}
              value={metrics.drawer.isOpen ? formatMoney(metrics.drawer.expected) : t('dashboardCards.drawerClosed')}
              change={null}
              onClick={() => openReport('shifts')}
            />
            <OverviewCard
              label={t('dashboardCards.udhaarGiven')}
              value={formatMoney(metrics.udhaarGiven.value)}
              change={metrics.udhaarGiven.change}
              invert
              onClick={() => openReport('udhaar')}
            />
            <OverviewCard
              label={t('dashboardCards.udhaarReceived')}
              value={formatMoney(metrics.udhaarReceived.value)}
              change={metrics.udhaarReceived.change}
              onClick={() => openReport('udhaar')}
            />
            <OverviewCard
              label={t('dashboardCards.expenses')}
              value={formatMoney(metrics.expenses.value)}
              change={metrics.expenses.change}
              invert
              onClick={() => openReport('reports', 'expenses')}
            />
            <OverviewCard
              label={t('dashboardCards.bills')}
              value={metrics.bills.value}
              change={metrics.bills.change}
              onClick={() => openReport('reports', 'sales')}
            />
            <OverviewCard
              label={t('dashboardCards.udhaarDue')}
              value={formatMoney(metrics.udhaarDue)}
              change={null}
              onClick={() => openReport('udhaar')}
            />
            <OverviewCard
              label={t('dashboardCards.udhaarOverdue')}
              value={formatMoney(metrics.udhaarOverdue)}
              change={null}
              onClick={() => openReport('udhaar')}
            />
            <OverviewCard
              label={t('dashboardCards.lowStock')}
              value={metrics.lowStock}
              change={null}
              onClick={() => openReport('inventory')}
            />
            <OverviewCard
              label={t('dashboardCards.expiring30')}
              value={metrics.expiring30}
              change={null}
              onClick={() => openReport('inventory')}
            />
            <OverviewCard
              label={t('dashboardCards.expiring60')}
              value={metrics.expiring60}
              change={null}
              onClick={() => openReport('inventory')}
            />
            <OverviewCard
              label={t('dashboardCards.backup')}
              value={
                metrics.backup.lastBackup
                  ? t('dashboardCards.backupHours', { hours: hoursSinceBackup(metrics.backup.lastBackup) ?? 0 })
                  : t('dashboardCards.backupNever')
              }
              change={null}
              onClick={() => openReport('settings')}
            />
          </div>
        ) : (
          <p className="muted">{metricsBusy ? t('dashboardCards.loading') : t('dashboardCards.empty')}</p>
        )}
        {metrics && (
          <p className="muted small" style={{ marginTop: 8 }}>
            {t('dashboardCards.rangeSummary', {
              from: range.from,
              to: range.to,
              prevFrom: range.prevFrom,
              prevTo: range.prevTo,
            })}
          </p>
        )}
      </div>

      {/* Row 1: Sales & Revenue Metrics (Green) */}
      <div className="billten-kpi-grid-row1" data-guide-id="dashboard.today">
        <KpiCard
          label={t('dashboardLegacy.sales', { period: periodLabel })}
          value={formatMoney(dailyStats.total_sales)}
          icon={CardIcons.sales}
          gradient={KPI_GRADIENTS.sales}
          shadow={KPI_SHADOWS.sales}
        />
        <KpiCard
          label={t('dashboardLegacy.totalSale', { period: periodLabel })}
          value={formatMoney(dailyStats.total_sales)}
          icon={CardIcons.sales}
          gradient={KPI_GRADIENTS.totalSale}
          shadow={KPI_SHADOWS.totalSale}
        />
        <KpiCard
          label={t('dashboardLegacy.orders', { period: periodLabel })}
          value={dailyStats.bill_count}
          icon={CardIcons.bills}
          gradient={KPI_GRADIENTS.bills}
          shadow={KPI_SHADOWS.bills}
        />
        <KpiCard
          label={t('dashboardLegacy.avgBill', { period: periodLabel })}
          value={formatMoney(dailyStats.avg_bill)}
          icon={CardIcons.avg}
          gradient={KPI_GRADIENTS.avg}
          shadow={KPI_SHADOWS.avg}
        />
      </div>

      {/* Row 2: Customer & Product Metrics (Blue/Purple) */}
      <div className="billten-kpi-grid-row2" data-guide-id="dashboard.cards">
        <KpiCard
          label={t('dashboardLegacy.totalParties')}
          value={totalParties}
          icon={CardIcons.parties}
          gradient={KPI_GRADIENTS.parties}
          shadow={KPI_SHADOWS.parties}
        />
        <KpiCard
          label={t('dashboardLegacy.totalProducts')}
          value={totalProducts}
          icon={CardIcons.products}
          gradient={KPI_GRADIENTS.products}
          shadow={KPI_SHADOWS.products}
        />
        <KpiCard
          label={t('dashboardLegacy.outOfStock')}
          value={outOfStockCount}
          icon={CardIcons.outOfStock}
          gradient={KPI_GRADIENTS.outOfStock}
          shadow={KPI_SHADOWS.outOfStock}
        />
        <KpiCard
          label={t('dashboardLegacy.saleReturn', { period: periodLabel })}
          value={formatMoney(saleReturnAmount)}
          icon={CardIcons.saleReturn}
          gradient={KPI_GRADIENTS.saleReturn}
          shadow={KPI_SHADOWS.saleReturn}
        />
      </div>

      {/* Row 3: Payment & Balance Metrics */}
      <div className="billten-kpi-grid-row3">
        <KpiCard
          label={t('dashboardLegacy.cashIn', { period: periodLabel })}
          value={formatMoney(paymentInAmount)}
          icon={CardIcons.paymentIn}
          gradient={KPI_GRADIENTS.paymentIn}
          shadow={KPI_SHADOWS.paymentIn}
        />
        <KpiCard
          label={t('dashboardLegacy.cashOut', { period: periodLabel })}
          value={formatMoney(paymentOutAmount)}
          icon={CardIcons.paymentOut}
          gradient={KPI_GRADIENTS.paymentOut}
          shadow={KPI_SHADOWS.paymentOut}
        />
        <KpiCard
          label={t('dashboardLegacy.totalPayable')}
          value={formatMoney(payableBalance)}
          icon={CardIcons.payable}
          gradient={KPI_GRADIENTS.payable}
          shadow={KPI_SHADOWS.payable}
        />
        <KpiCard
          label={t('dashboardLegacy.totalReceivable')}
          value={formatMoney(receivableBalance)}
          icon={CardIcons.receivable}
          gradient={KPI_GRADIENTS.receivable}
          shadow={KPI_SHADOWS.receivable}
        />
      </div>

      {/* Row 4: Expense & Stock Alerts */}
      <div className="billten-kpi-grid-row4">
        <KpiCard
          label={t('dashboardLegacy.expense', { period: periodLabel })}
          value={formatMoney(todayExpenses)}
          icon={CardIcons.expense}
          gradient={KPI_GRADIENTS.expense}
          shadow={KPI_SHADOWS.expense}
        />
        <KpiCard
          label={t('dashboardLegacy.lowStockItems')}
          value={lowStockCount}
          icon={CardIcons.lowStock}
          gradient={KPI_GRADIENTS.lowStock}
          shadow={KPI_SHADOWS.lowStock}
        />
        <KpiCard
          label={t('dashboardLegacy.negativeStock')}
          value={negativeStockCount}
          icon={CardIcons.negativeStock}
          gradient={KPI_GRADIENTS.negativeStock}
          shadow={KPI_SHADOWS.negativeStock}
        />
        <KpiCard
          label={t('dashboardLegacy.expiringProducts')}
          value={expiringCount}
          icon={CardIcons.expiring}
          gradient={KPI_GRADIENTS.expiring}
          shadow={KPI_SHADOWS.expiring}
        />
      </div>

      <div className="panel">
        <div className="panel-title">
          {range.from === range.to
            ? t('dashboardLegacy.hourlyTrend', { period: periodLabel })
            : t('dashboardLegacy.dailyTrend', { period: periodLabel })}
        </div>
        {salesData.length > 0 && salesData.some((r) => r.amount > 0) ? (
          <div style={{ width: '100%', height: 300 }}>
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={salesData}>
                <CartesianGrid strokeDasharray="3 3" />
                <XAxis dataKey={range.from === range.to ? 'hour' : 'date'} interval={range.from === range.to ? 2 : undefined} />
                <YAxis />
                <Tooltip />
                <Legend />
                <Line type="monotone" dataKey="amount" stroke="#8884d8" strokeWidth={2} name={t('dashboardLegacy.salesLegend', { currency: getCurrencySymbol() })} />
              </LineChart>
            </ResponsiveContainer>
          </div>
        ) : (
          <p className="muted">
            {loaded
              ? t('dashboardLegacy.noSalesYet', { period: periodLabel.toLowerCase() })
              : t('dashboardLegacy.loading')}
          </p>
        )}
      </div>

      <div className="panel">
        <div className="panel-title">{t('dashboardLegacy.topProducts', { period: periodLabel })}</div>
        {topProducts.length > 0 ? (
          <>
            <div style={{ width: '100%', height: 300 }}>
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={topProducts}>
                  <CartesianGrid strokeDasharray="3 3" />
                  <XAxis dataKey="name" interval={0} tick={{ fontSize: 11 }} />
                  <YAxis />
                  <Tooltip />
                  <Legend />
                  <Bar dataKey="qty_sold" name={t('dashboardLegacy.qtySold')} fill="#82ca9d" />
                </BarChart>
              </ResponsiveContainer>
            </div>
            <div style={{ width: '100%', height: 300 }}>
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie
                    data={topProducts}
                    dataKey="qty_sold"
                    nameKey="name"
                    cx="50%"
                    cy="50%"
                    outerRadius={100}
                    label={(e: any) => (e.name ? String(e.name).slice(0, 12) : '')}
                  >
                    {topProducts.map((_, idx) => (
                      <Cell key={idx} fill={COLORS[idx % COLORS.length]} />
                    ))}
                  </Pie>
                  <Tooltip />
                  <Legend />
                </PieChart>
              </ResponsiveContainer>
            </div>
          </>
        ) : (
          <p className="muted">
            {loaded
              ? t('dashboardLegacy.noSalesYet', { period: periodLabel.toLowerCase() })
              : t('dashboardLegacy.loading')}
          </p>
        )}
      </div>
    </div>
  );
}