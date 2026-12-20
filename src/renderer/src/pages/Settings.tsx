import { useEffect, useState } from 'react';
import { Trans, useTranslation } from 'react-i18next';
import type {
  ActivityRow,
  BackupSchedule,
  Currency,
  CurrencySettings,
  ExchangeRate,
  PrinterInfo,
  PrinterSettingsSnapshot,
  ScalePluMapping,
  SettingsMap,
  TrialStatus,
  WhatsAppStatus,
} from '../../../shared/types';
import { todayIso } from '../../../shared/calendarGrid';
import {
  resolveWebPrintSettings,
  WEB_PRINT_SETTING_KEYS,
  type WebPrintSettings,
} from '../../../shared/webPrintDocument';
import { useTheme } from '../context/ThemeContext';
import { formatTimestamp, formatDateTimeAdmin } from '../utils/dateUtils';
import { Modal } from '../components/Modal';
import { DateInput } from '../components/DateInput';
import { KeyboardInput } from '../components/KeyboardInput';
import { ImageField } from '../components/ImageField';
import { useKeyboardScope } from '../hooks/useKeyboardScope';
import { previewLabels } from '../utils/previewLabels';
import ReceiptDesigner from './ReceiptDesigner';

export default function Settings() {
  // Phase 4, item 4 — the printer + receipt-template surface is bilingual
  // (English + Urdu), like the Purchases surface became in Phase 3.
  const { t } = useTranslation();
  const { theme, density, highContrast, setTheme, setDensity, setHighContrast } = useTheme();
  const [settings, setSettings] = useState<SettingsMap>({});
  // Null = not a trial, so the panel is hidden entirely for licensed shops.
  const [trial, setTrial] = useState<TrialStatus | null>(null);
  const [activity, setActivity] = useState<ActivityRow[]>([]);
  const [notice, setNotice] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [backupPath, setBackupPath] = useState<string | null>(null);
  // Phase D — the automatic-backup schedule + encryption controls.
  const [backupSchedule, setBackupSchedule] = useState<BackupSchedule | null>(null);
  const [backupStatus, setBackupStatus] = useState<{
    lastBackup: string | null;
    nextRun: string | null;
    passphraseSet: boolean;
  } | null>(null);
  const [backupPassphrase, setBackupPassphrase] = useState('');
  const [backupBusy, setBackupBusy] = useState(false);
  const [version, setVersion] = useState('');
  const [updateState, setUpdateState] = useState<string>('idle');
  const [updateDetail, setUpdateDetail] = useState<string>('');
  const [waStatus, setWaStatus] = useState<WhatsAppStatus | null>(null);
  const [waQr, setWaQr] = useState<string | null>(null);
  const [waTestPhone, setWaTestPhone] = useState('');
  const [waTestText, setWaTestText] = useState('Test message from Rokar POS ✓');
  const [waBusy, setWaBusy] = useState(false);
  const [waConnecting, setWaConnecting] = useState(false);
  const [pluMappings, setPluMappings] = useState<ScalePluMapping[]>([]);
  // Phase 4, item 4.13 — the backend sends `paper` + `contentMm` (the
  // printable width in mm). The old type asked for a `width` field that does
  // not exist, so the panel showed "Width: undefined".
  const [receiptTemplates, setReceiptTemplates] = useState<Array<{ id: string; name: string; description: string; paper: string; contentMm: number }>>([]);
  const [selectedTemplate, setSelectedTemplate] = useState<string>('standard');
  const [designerOpen, setDesignerOpen] = useState(false);
  const [printers, setPrinters] = useState<PrinterInfo[]>([]);
  const [printSettings, setPrintSettings] = useState<PrinterSettingsSnapshot | null>(null);
  const [printBusy, setPrintBusy] = useState(false);
  const [previewBusy, setPreviewBusy] = useState(false);
  const [branches, setBranches] = useState<Array<{ id: number; name: string }>>([]);

  // Phase H — customer display + invoice verification QR.
  const [customerDisplayEnabled, setCustomerDisplayEnabled] = useState(false);
  const [qrVerifyBaseUrl, setQrVerifyBaseUrl] = useState('https://verify.rokarpos.com/inv/');
  const [receiptShowVerifyQr, setReceiptShowVerifyQr] = useState(true);

  // Phase I — currencies / rates (owner-only; the whole card is hidden for a
  // cashier because the IPC calls are owner-gated).
  const [currencies, setCurrencies] = useState<Currency[]>([]);
  const [currencySettings, setCurrencySettings] = useState<CurrencySettings | null>(null);
  const [exchangeRates, setExchangeRates] = useState<ExchangeRate[]>([]);
  const [rateFrom, setRateFrom] = useState('USD');
  const [rateTo, setRateTo] = useState('PKR');
  const [rateValue, setRateValue] = useState('');
  const [rateDate, setRateDate] = useState(todayIso());
  const [currencyBusy, setCurrencyBusy] = useState(false);

  useEffect(() => {
    window.api.settings.getAll().then(setSettings).catch((e) => setNotice(e.message));
    window.api.backup.getSchedule().then(setBackupSchedule).catch(() => undefined);
    window.api.backup.getStatus().then(setBackupStatus).catch(() => undefined);
    window.api.activity.list(100).then(setActivity).catch((e) => setNotice(e.message));
    window.api.app.getVersion().then(setVersion).catch(() => undefined);
    const off = window.api.updater.onStatus((s) => {
      setUpdateState(s.state);
      setUpdateDetail(s.detail ?? '');
    });
    window.api.updater.getState().then(setUpdateState).catch(() => undefined);
    window.api.whatsapp.getStatus().then(setWaStatus).catch(() => setWaStatus(null));
    const offQr = window.api.whatsapp.onQr((qr) => setWaQr(qr));
    const offWaStatus = window.api.whatsapp.onStatus((s) => {
      setWaStatus({ connected: s.connected, phone: s.phone ?? null, qr: null, error: s.error ?? null });
      if (s.connected) setWaQr(null);
    });
    const poll = setInterval(async () => {
      try {
        const s = await window.api.whatsapp.getStatus();
        setWaStatus(s);
        // Only set QR if a NEW one is received; don't clear existing QR on null
        if (s.qr) setWaQr(s.qr);
        if (s.connected) setWaQr(null);
      } catch {
        // ignore transient failures
      }
    }, 10000); // Less frequent polling (10s) to reduce noise
    return () => {
      clearInterval(poll);
      off();
      offQr();
      offWaStatus();
    };
  }, []);

  useEffect(() => {
    window.api.scaleBarcode.listPluMappings().then(setPluMappings).catch(() => setPluMappings([]));
    window.api.receipt.getTemplates().then(setReceiptTemplates).catch(() => setReceiptTemplates([]));
    window.api.admin.settings.get('receipt_template').then((v) => {
      if (v) setSelectedTemplate(v);
    }).catch(() => undefined);
    window.api.branches.list().then(setBranches).catch(() => setBranches([]));
    window.api.printing.getPrinters().then(setPrinters).catch(() => setPrinters([]));
    window.api.printing.getPrinterSettings().then(setPrintSettings).catch(() => undefined);
    // Poll the countdown rather than reading it once: the whole point of showing
    // "N of 15 days left" is that it moves. Cheap — it is a local settings read.
    const loadTrial = () =>
      window.api.licensing
        .trialStatus()
        .then((t) => setTrial(t.isTrial ? t : null))
        .catch(() => setTrial(null));
    loadTrial();
    const trialPoll = setInterval(loadTrial, 60_000);
    return () => clearInterval(trialPoll);
  }, []);

  useEffect(() => {
    window.api.admin.settings.get('enable_customer_display').then((v) => setCustomerDisplayEnabled(v === 'true' || v === '1')).catch(() => undefined);
    window.api.admin.settings.get('qr_verify_base_url').then((v) => { if (v) setQrVerifyBaseUrl(v); }).catch(() => undefined);
    window.api.admin.settings.get('receipt_show_verify_qr').then((v) => setReceiptShowVerifyQr(v !== 'false')).catch(() => undefined);

    Promise.all([window.api.currency.settings(), window.api.currency.list(), window.api.currency.rates()])
      .then(([cfg, list, rates]) => {
        setCurrencySettings(cfg);
        setCurrencies(list);
        setExchangeRates(rates.slice(0, 20));
        const base = list.find((c) => c.is_base === 1)?.code ?? cfg.base_currency;
        setRateFrom(list.find((c) => c.is_active === 1 && c.code !== base)?.code ?? 'USD');
        setRateTo(base);
      })
      .catch(() => {
        // A cashier cannot manage currencies; the card simply stays empty.
      });
  }, []);

  async function saveCustomerDisplay() {
    try {
      await window.api.admin.settings.set('enable_customer_display', customerDisplayEnabled ? 'true' : 'false');
      await window.api.admin.settings.set('qr_verify_base_url', qrVerifyBaseUrl.trim());
      await window.api.admin.settings.set('receipt_show_verify_qr', receiptShowVerifyQr ? 'true' : 'false');
      if (customerDisplayEnabled) await window.api.customerDisplay.ensure();
      else await window.api.customerDisplay.clear();
      setNotice('Customer display and QR settings saved.');
    } catch (e) {
      setNotice(e instanceof Error ? e.message : String(e));
    }
  }

  async function reloadCurrency() {
    const [cfg, list, rates] = await Promise.all([
      window.api.currency.settings(),
      window.api.currency.list(),
      window.api.currency.rates(),
    ]);
    setCurrencySettings(cfg);
    setCurrencies(list);
    setExchangeRates(rates.slice(0, 20));
  }

  async function saveCurrencySettings(patch: Partial<CurrencySettings>) {
    setCurrencyBusy(true);
    try {
      const res = await window.api.currency.updateSettings(patch);
      if (!res.ok) throw new Error(res.message || 'Could not save currency settings');
      await reloadCurrency();
      setNotice('Currency settings saved.');
    } catch (e) {
      setNotice(e instanceof Error ? e.message : String(e));
    } finally {
      setCurrencyBusy(false);
    }
  }

  async function saveRate() {
    setCurrencyBusy(true);
    try {
      const res = await window.api.currency.setRate({
        from_code: rateFrom,
        to_code: rateTo,
        rate: Number(rateValue),
        date: rateDate,
      });
      if (!res.ok) throw new Error(res.message || 'Could not save the exchange rate');
      setRateValue('');
      await reloadCurrency();
      setNotice(`Rate saved: 1 ${rateFrom} = ${rateValue} ${rateTo}`);
    } catch (e) {
      setNotice(e instanceof Error ? e.message : String(e));
    } finally {
      setCurrencyBusy(false);
    }
  }

  async function toggleCurrency(code: string, active: boolean) {
    setCurrencyBusy(true);
    try {
      const res = await window.api.currency.update(code, { is_active: active ? 1 : 0 });
      if (!res.ok) throw new Error(res.message || 'Could not update the currency');
      await reloadCurrency();
    } catch (e) {
      setNotice(e instanceof Error ? e.message : String(e));
    } finally {
      setCurrencyBusy(false);
    }
  }

  async function saveShop() {
    for (const [k, v] of Object.entries(settings)) {
      await window.api.settings.set(k, v);
    }
    setSaved(true);
    setTimeout(() => setSaved(false), 2000);
  }

  const actionLabel = (a: string) =>
    ({
      sale_created: 'Sale created',
      sale_voided: 'Sale voided',
      payment_received: 'Payment received',
      stock_adjust: 'Stock adjusted',
      product_created: 'Product created',
      product_updated: 'Product updated',
      product_deleted: 'Product deleted',
    }[a] ?? a);

  useKeyboardScope({
    kind: 'page',
    label: 'Settings',
    actions: {
      save: () => { saveShop(); },
    },
    shortcuts: [{ action: 'save', label: 'Save shop information' }],
  });

  // ── Receipt printing on web (web build only; the desktop prints silently) ──
  const isWeb = window.api.app.platform === 'web';
  const webPrint: WebPrintSettings = printSettings?.webPrint ?? resolveWebPrintSettings({});
  const saveWebPrint = async (
    key: string,
    value: string,
    patch: Partial<WebPrintSettings>
  ): Promise<void> => {
    setPrintSettings((s) =>
      s ? { ...s, webPrint: { ...(s.webPrint ?? resolveWebPrintSettings({})), ...patch } } : s
    );
    try {
      const ok = await window.api.admin.settings.set(key, value);
      if (ok !== true) setNotice(t('printing.webPrint.noticeFailed'));
      else setNotice(t('printing.webPrint.noticeSaved'));
    } catch (e) {
      setNotice(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <div className="page">
      <div className="page-header">
        <h1>Settings</h1>
      </div>

      {notice && (
        <div className="notice" onClick={() => setNotice(null)}>
          {notice}
        </div>
      )}

      <div className="settings-grid">
        <div className="panel">
          <div className="panel-title">Shop Information</div>
          <div className="settings-form">
            {(
              [
                ['shop_name', 'Shop Name'],
                ['shop_address', 'Address'],
                ['shop_phone', 'Phone'],
                ['shop_whatsapp', 'WhatsApp'],
                ['receipt_footer', 'Receipt Footer'],
                ['currency', 'Currency Symbol'],
              ] as [string, string][]
              ).map(([key, label]) => (
                <label className="field" key={key}>
                  <span>{label}</span>
                  {key === 'shop_address' ? (
                    <textarea
                      value={settings[key] ?? ''}
                      onChange={(e) => setSettings({ ...settings, [key]: e.target.value })}
                      placeholder={'Street, City, Area\nOne line per printed line'}
                      rows={3}
                      style={{ width: '100%' }}
                    />
                  ) : (
                    <input
                      value={settings[key] ?? ''}
                      onChange={(e) => setSettings({ ...settings, [key]: e.target.value })}
                    />
                  )}
                </label>
              ))}
              <label className="field">
                <span>Expiry warning window (days)</span>
                <KeyboardInput
                  type="text"
                  decimals
                  value={settings.expiry_warning_days ?? '30'}
                  onChange={(e) => setSettings({ ...settings, expiry_warning_days: e.target.value })}
                />
                <span className="muted small">Items expiring within this many days show in the "Expiring Soon" dashboard widget (default 30).</span>
              </label>
              <label className="field">
                <span>Shop Logo</span>
                <ImageField
                  value={settings.shop_logo ?? ''}
                  onChange={(v) => setSettings({ ...settings, shop_logo: v })}
                  maxDim={512}
                  buttonText="Upload from PC"
                  previewClassName="logo-preview"
                  hint="Shows on printed documents only (receipts, invoices, purchase orders and credit slips) — never in the app's own screens. Upload, then click Save."
                />
              </label>
            <div className="modal-actions">
              <button className="btn btn-primary" onClick={saveShop}>
                {saved ? 'Saved!' : 'Save'}
              </button>
            </div>
          </div>
        </div>

        {/* Shop Profile (Extended) */}

        {/* -- Billing Settings -- */}
        <div className="panel">
          <div className="panel-title">Billing</div>
          <div className="settings-form">
            <p className="muted small" style={{ marginBottom: 12 }}>
              Configure how the till handles out-of-stock products and price floors.
            </p>
            <label className="field">
              <span>Allow selling when out of stock</span>
              <select
                value={settings.allow_negative_stock ?? "warn"}
                onChange={(e) => setSettings({ ...settings, allow_negative_stock: e.target.value })}
              >
                <option value="yes">Yes -- allow without warning</option>
                <option value="warn">Warn then allow (default)</option>
                <option value="no">No -- block the sale</option>
              </select>
              <span className="muted small">
                Yes = silently allow negative stock. Warn = show amber badge + toast but let the bill save. No = current blocking behaviour.
              </span>
            </label>
            <label className="field">
              <span>Max negative qty per product (0 = unlimited)</span>
              <KeyboardInput
                type="text"
                decimals
                value={settings.max_negative_qty ?? "0"}
                onChange={(e) => setSettings({ ...settings, max_negative_qty: e.target.value })}
              />
              <span className="muted small">When negative stock is allowed, cap how far below zero a product can go. 0 = no limit.</span>
            </label>
            <label className="field">
              <span>Price floor protection</span>
              <select
                value={settings.price_floor_enabled ?? "true"}
                onChange={(e) => setSettings({ ...settings, price_floor_enabled: e.target.value })}
              >
                <option value="true">Enabled -- block selling below cost</option>
                <option value="false">Disabled -- allow selling below cost</option>
              </select>
              <span className="muted small">If enabled, the till warns when an item's price is below its cost price. Owner/Manager can override with PIN.</span>
            </label>
            <label className="field">
              <span>Business day starts at</span>
              <select
                value={String(settings.business_day_start_hour ?? '0')}
                onChange={(e) => setSettings({ ...settings, business_day_start_hour: e.target.value })}
              >
                {Array.from({ length: 24 }, (_, h) => (
                  <option key={h} value={String(h)}>
                    {String(h).padStart(2, '0')}:00 {h === 0 ? '(midnight)' : ''}
                  </option>
                ))}
              </select>
              <span className="muted small">
                Sales History and Dashboard “Today” use this boundary. 00:00 is the normal calendar day;
                set 04:00 if the shop closes after midnight and the late bills belong to the previous day.
              </span>
            </label>
            <label className="field">
              <span>Shop timezone</span>
              <select
                value={String(settings.shop_timezone ?? 'Asia/Karachi')}
                onChange={(e) => setSettings({ ...settings, shop_timezone: e.target.value })}
              >
                <option value="Asia/Karachi">Asia/Karachi (PKT, UTC+5)</option>
                <option value="Asia/Dubai">Asia/Dubai (GST, UTC+4)</option>
                <option value="Asia/Riyadh">Asia/Riyadh (AST, UTC+3)</option>
                <option value="Asia/Kolkata">Asia/Kolkata (IST, UTC+5:30)</option>
                <option value="UTC">UTC (UTC+0)</option>
              </select>
              <span className="muted small">
                Used for all local-day boundaries (Dashboard Today, Returns, Sales History).
                Change only if the shop is outside Pakistan.
              </span>
            </label>
            <label className="field">
              <span>Esc refresh / double-Esc to Billing</span>
              <select
                value={settings.escape_refresh_enabled === 'false' || settings.escape_refresh_enabled === '0' ? 'false' : 'true'}
                onChange={(e) => setSettings({ ...settings, escape_refresh_enabled: e.target.value })}
              >
                <option value="true">Enabled (default)</option>
                <option value="false">Disabled</option>
              </select>
              <span className="muted small">
                With nothing open, Esc reloads the current page (the bill is never touched);
                pressing Esc twice in a row jumps to Billing and focuses the product search.
              </span>
            </label>
            <label className="field">
              <span>Double-Esc window (ms)</span>
              <KeyboardInput
                type="text"
                decimals
                value={settings.escape_double_tap_window_ms ?? '400'}
                onChange={(e) => setSettings({ ...settings, escape_double_tap_window_ms: e.target.value })}
              />
              <span className="muted small">
                How long the second Esc may follow the first (300-800 ms, default 400).
              </span>
            </label>
            <label className="field">
              <span>Page to open after login</span>
              <select
                value={
                  settings.page_after_login === 'dashboard' ||
                  settings.page_after_login === 'last' ||
                  settings.page_after_login === 'auto'
                    ? settings.page_after_login
                    : 'billing'
                }
                onChange={(e) => setSettings({ ...settings, page_after_login: e.target.value })}
              >
                <option value="billing">Billing (default)</option>
                <option value="dashboard">Dashboard</option>
                <option value="last">Last page</option>
                <option value="auto">Follow the role (cashier: Billing, owner/manager: Dashboard)</option>
              </select>
              <span className="muted small">
                Which page opens after signing in. A page the signed-in role may not open is never
                shown — the choice falls back to the role's own page.
              </span>
            </label>
            <label className="field">
              <span>After picking a product, jump to quantity</span>
              <select
                value={settings.jump_to_qty_after_pick === 'false' || settings.jump_to_qty_after_pick === '0' ? 'false' : 'true'}
                onChange={(e) => setSettings({ ...settings, jump_to_qty_after_pick: e.target.value })}
              >
                <option value="true">Enabled (default)</option>
                <option value="false">Disabled</option>
              </select>
              <span className="muted small">
                When ON, picking a product from the search dropdown (Enter or click) focuses its quantity field
                with the text selected. Type the quantity and press Enter to confirm, Esc to cancel.
                Scanner/barcode picks keep focus in the search box.
              </span>
            </label>
            <div className="modal-actions">
              <button className="btn btn-primary" onClick={saveShop}>
                {saved ? 'Saved!' : 'Save'}
              </button>
            </div>
          </div>
        </div>

        {/* -- Inventory & Purchases -- */}
        <div className="panel">
          <div className="panel-title">Inventory & Purchases</div>
          <div className="settings-form">
            <p className="muted small" style={{ marginBottom: 12 }}>
              How the Purchase Order screen behaves. The order itself always reads the inventory master
              data live — these settings only decide what it warns about and what it suggests.
            </p>
            <label className="field">
              <span>Warn when the cost moves by more than (%)</span>
              <KeyboardInput
                type="text"
                decimals
                value={settings.po_cost_change_warn_pct ?? "10"}
                onChange={(e) => setSettings({ ...settings, po_cost_change_warn_pct: e.target.value })}
                data-testid="set-po-cost-warn"
              />
              <span className="muted small">
                A purchase cost that differs from the last purchase cost by more than this shows a warning
                chip on the row (old → new and the % change). 10 = the default.
              </span>
            </label>
            <label className="field">
              <span>Minimum margin on a purchase row (%) — 0 = off</span>
              <KeyboardInput
                type="text"
                decimals
                value={settings.po_min_margin_pct ?? "0"}
                onChange={(e) => setSettings({ ...settings, po_min_margin_pct: e.target.value })}
                data-testid="set-po-min-margin"
              />
              <span className="muted small">
                When the new cost puts the row's margin under this, the row warns and offers an updated
                sale price. It never changes a sale price by itself.
              </span>
            </label>
            <label className="field">
              <span>Auto-suggest low-stock items</span>
              <select
                value={settings.po_auto_suggest_low_stock === '0' ? "0" : "1"}
                onChange={(e) => setSettings({ ...settings, po_auto_suggest_low_stock: e.target.value })}
                data-testid="set-po-auto-suggest"
              >
                <option value="1">Enabled — offer the low-stock items (default)</option>
                <option value="0">Disabled — the owner picks them</option>
              </select>
              <span className="muted small">
                The low-stock items are always offered by the button — this only decides whether the
                Purchase Order offers them by itself when it opens.
              </span>
            </label>
            <label className="field">
              <span>Default "paid now" method</span>
              <select
                value={settings.po_default_payment_method === 'bank' ? "bank" : "cash"}
                onChange={(e) => setSettings({ ...settings, po_default_payment_method: e.target.value })}
                data-testid="set-po-payment-method"
              >
                <option value="cash">Cash (leaves the open shift)</option>
                <option value="bank">Bank</option>
              </select>
              <span className="muted small">
                The method the Purchase Order starts with for the amount paid right now.
              </span>
            </label>
            <label className="field">
              <span>Receiving updates the product&apos;s cost price</span>
              <select
                value={settings.po_update_cost_price === '0' ? "0" : "1"}
                onChange={(e) => setSettings({ ...settings, po_update_cost_price: e.target.value })}
                data-testid="set-po-update-cost"
              >
                <option value="1">Enabled — the cost price follows the last purchase (default)</option>
                <option value="0">Disabled — the cost price is left alone</option>
              </select>
              <span className="muted small">
                When disabled, receiving a purchase leaves the product's cost price as it is and the
                receipt says so. A sale price is NEVER changed by a purchase.
              </span>
            </label>
            <div className="modal-actions">
              <button className="btn btn-primary" onClick={saveShop}>
                {saved ? 'Saved!' : 'Save'}
              </button>
            </div>
          </div>
        </div>

        {/* Shop Profile (Extended) */}

<div className="panel">
          <div className="panel-title">Shop Profile</div>
          <div className="settings-form">
            <p className="muted small" style={{ marginBottom: 12 }}>
              Extended shop profile for receipts, invoices, and reports. Fields marked with * are required.
            </p>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: 16 }}>
              <div className="form-group" style={{ gridColumn: '1 / -1' }}>
                <label>Shop Name *</label>
                <input
                  value={settings.shop_name ?? ''}
                  onChange={(e) => setSettings({ ...settings, shop_name: e.target.value })}
                  placeholder="e.g. Ahmed General Store"
                />
              </div>

              <div className="form-group">
                <label>Shop Name (Urdu)</label>
                <input
                  value={settings.shop_name_urdu ?? ''}
                  onChange={(e) => setSettings({ ...settings, shop_name_urdu: e.target.value })}
                  placeholder="Urdu name (optional)"
                  dir="rtl"
                />
              </div>

              <div className="form-group" style={{ gridColumn: '1 / -1' }}>
                <label>Address</label>
                <textarea
                  value={settings.shop_address ?? ''}
                  onChange={(e) => setSettings({ ...settings, shop_address: e.target.value })}
                  placeholder="Street, City, Area"
                  rows={3}
                  style={{ width: '100%' }}
                />
              </div>

              <div className="form-group">
                <label>Phone</label>
                <input
                  value={settings.shop_phone ?? ''}
                  onChange={(e) => setSettings({ ...settings, shop_phone: e.target.value })}
                  placeholder="e.g. 0300-1234567"
                />
              </div>

              <div className="form-group">
                <label>WhatsApp</label>
                <input
                  value={settings.shop_whatsapp ?? ''}
                  onChange={(e) => setSettings({ ...settings, shop_whatsapp: e.target.value })}
                  placeholder="e.g. 0300-1234567"
                />
              </div>

              <div className="form-group">
                <label>Email</label>
                <input
                  value={settings.shop_email ?? ''}
                  onChange={(e) => setSettings({ ...settings, shop_email: e.target.value })}
                  placeholder="e.g. shop@example.com"
                  type="email"
                />
              </div>

              <div className="form-group">
                <label>Website</label>
                <input
                  value={settings.shop_website ?? ''}
                  onChange={(e) => setSettings({ ...settings, shop_website: e.target.value })}
                  placeholder="e.g. www.myshop.com"
                />
              </div>

              <div className="form-group">
                <label>NTN</label>
                <input
                  value={settings.shop_ntn ?? ''}
                  onChange={(e) => setSettings({ ...settings, shop_ntn: e.target.value })}
                  placeholder="National Tax Number"
                />
              </div>

              <div className="form-group">
                <label>STRN</label>
                <input
                  value={settings.shop_strn ?? ''}
                  onChange={(e) => setSettings({ ...settings, shop_strn: e.target.value })}
                  placeholder="Sales Tax Registration Number"
                />
              </div>

              <div className="form-group">
                <label>Currency</label>
                <select
                  value={settings.currency ?? 'Rs'}
                  onChange={(e) => setSettings({ ...settings, currency: e.target.value })}
                >
                  <option value="Rs">Rs (Pakistani Rupee)</option>
                  <option value="$">$ (US Dollar)</option>
                  <option value="€">€ (Euro)</option>
                </select>
              </div>

              <div className="form-group">
                <label>Currency Position</label>
                <select
                  value={settings.currency_position ?? 'before'}
                  onChange={(e) => setSettings({ ...settings, currency_position: e.target.value as 'before' | 'after' })}
                >
                  <option value="before">Before amount (Rs 100)</option>
                  <option value="after">After amount (100 Rs)</option>
                </select>
              </div>

              <div className="form-group">
                <label>Date Format</label>
                <select
                  value={settings.date_format ?? 'dd/mm/yyyy'}
                  onChange={(e) => setSettings({ ...settings, date_format: e.target.value })}
                >
                  <option value="dd/mm/yyyy">DD/MM/YYYY</option>
                  <option value="MM/DD/YYYY">MM/DD/YYYY</option>
                  <option value="YYYY-MM-DD">YYYY-MM-DD</option>
                </select>
              </div>

              <div className="form-group">
                <label>Language</label>
                <select
                  value={settings.language ?? 'en'}
                  onChange={(e) => setSettings({ ...settings, language: e.target.value as 'en' | 'ur' })}
                >
                  <option value="en">English</option>
                  <option value="ur">اردو (Urdu)</option>
                </select>
              </div>

              <div className="form-group" style={{ gridColumn: '1 / -1' }}>
                <label>Receipt Footer</label>
                <textarea
                  value={settings.receipt_footer ?? ''}
                  onChange={(e) => setSettings({ ...settings, receipt_footer: e.target.value })}
                  placeholder="e.g. Thank you for shopping with us!"
                  rows={2}
                  style={{ width: '100%' }}
                />
              </div>

              <div className="form-group" style={{ gridColumn: '1 / -1' }}>
                <label>Terms & Conditions</label>
                <textarea
                  value={settings.receipt_terms_text ?? ''}
                  onChange={(e) => setSettings({ ...settings, receipt_terms_text: e.target.value })}
                  placeholder="Terms & conditions (optional)"
                  rows={2}
                  style={{ width: '100%' }}
                />
              </div>

              <div className="form-group" style={{ gridColumn: '1 / -1' }}>
                <label>Return Policy</label>
                <textarea
                  value={settings.receipt_return_policy ?? ''}
                  onChange={(e) => setSettings({ ...settings, receipt_return_policy: e.target.value })}
                  placeholder="Return policy (optional)"
                  rows={2}
                  style={{ width: '100%' }}
                />
              </div>

              <div className="form-group" style={{ gridColumn: '1 / -1' }}>
                <label>Thank You Message</label>
                <textarea
                  value={settings.receipt_thank_you ?? ''}
                  onChange={(e) => setSettings({ ...settings, receipt_thank_you: e.target.value })}
                  placeholder="Thank you message (optional)"
                  rows={2}
                  style={{ width: '100%' }}
                />
              </div>

              <div className="form-group" style={{ gridColumn: '1 / -1' }}>
                <label>Software Credit</label>
                <input
                  value={settings.receipt_software_by ?? ''}
                  onChange={(e) => setSettings({ ...settings, receipt_software_by: e.target.value })}
                  placeholder="Software credit text (optional)"
                />
                <span className="muted small">Leave empty to hide the software credit line on receipts.</span>
              </div>

              <div className="form-group">
                <label>Receipt Language</label>
                <select
                  value={settings.receipt_language ?? 'en'}
                  onChange={(e) => setSettings({ ...settings, receipt_language: e.target.value })}
                >
                  <option value="en">English</option>
                  <option value="ur">اردو (Urdu)</option>
                </select>
              </div>

              <div className="form-group">
                <label>
                  <input
                    type="checkbox"
                    checked={settings.receipt_show_items_summary === 'true'}
                    onChange={(e) => setSettings({ ...settings, receipt_show_items_summary: e.target.checked ? 'true' : 'false' })}
                  />
                  <span>Show items summary (Items: N, Qty: X)</span>
                </label>
              </div>

              <div className="form-group">
                <label>
                  <input
                    type="checkbox"
                    checked={settings.receipt_show_payment_method === 'true'}
                    onChange={(e) => setSettings({ ...settings, receipt_show_payment_method: e.target.checked ? 'true' : 'false' })}
                  />
                  <span>Show payment method on receipt</span>
                </label>
              </div>

              <div className="form-group">
                <label>
                  <input
                    type="checkbox"
                    checked={settings.receipt_show_tax_on_receipt === 'true'}
                    onChange={(e) => setSettings({ ...settings, receipt_show_tax_on_receipt: e.target.checked ? 'true' : 'false' })}
                  />
                  <span>Show tax on receipt</span>
                </label>
              </div>

              <div className="form-group">
                <label>
                  <input
                    type="checkbox"
                    checked={settings.receipt_show_software_credit === 'true'}
                    onChange={(e) => setSettings({ ...settings, receipt_show_software_credit: e.target.checked ? 'true' : 'false' })}
                  />
                  <span>Show software credit on receipt</span>
                </label>
              </div>

              <div className="form-group">
                <label>Show payment method on receipt</label>
                <select
                  value={settings.receipt_show_payment_method ?? 'true'}
                  onChange={(e) => setSettings({ ...settings, receipt_show_payment_method: e.target.value })}
                >
                  <option value="true">Yes</option>
                  <option value="false">No</option>
                </select>
              </div>

              {/* Branch Address Overrides */}
              <div style={{ gridColumn: '1 / -1', marginTop: '8px', padding: '12px', background: '#f8f9fa', borderRadius: '6px' }}>
                <h4 style={{ margin: '0 0 8px' }}>Branch Address Overrides</h4>
                <p className="muted small" style={{ marginBottom: 8 }}>Set custom address per branch for receipts printed at that location.</p>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 8 }}>
                  {branches.length > 0 ? (
                    branches.map((branch: any) => (
                      <div key={branch.id} className="form-group">
                        <label>{branch.name} Address Override</label>
                        <input
                          value={settings[`branch_${branch.id}_address`] ?? ''}
                          onChange={(e) => setSettings({ ...settings, [`branch_${branch.id}_address`]: e.target.value })}
                          placeholder={`Address override for ${branch.name}`}
                        />
                      </div>
                    ))
                  ) : (
                    <p className="muted small">No branches configured. Add branches in the Branches page first.</p>
                  )}
                </div>
              </div>
            </div>
            <div className="modal-actions">
              <button className="btn btn-primary" onClick={saveShop}>
                {saved ? 'Saved!' : 'Save'}
              </button>
            </div>
          </div>
        </div>

        <div className="panel">
          <div className="panel-title">{t('printing.panelTitle')}</div>
          <div className="settings-form">
            <p className="muted small">
              <Trans
                i18nKey="printing.panelHint"
                components={{ strong: <strong />, em: <em /> }}
              />
            </p>

            {(['receipt', 'invoice', 'label'] as const).map((slot) => {
              const printerKey = `${slot}Printer` as const;
              const paperKey = `${slot}Paper` as const;
              const title = t(`printing.slots.${slot}`);
              const currentPrinter = printSettings?.[printerKey] ?? 'auto';
              const currentPaper = printSettings?.[paperKey] ?? '';
              const paperOptions =
                slot === 'receipt'
                  ? Object.entries(printSettings?.papers ?? {}).filter(([k]) => k.startsWith('thermal'))
                  : slot === 'invoice'
                    ? Object.entries(printSettings?.papers ?? {}).filter(([k]) => k === 'a4' || k === 'a5')
                    : Object.entries(printSettings?.labelSizes ?? {});
              // The receipt slot only offers THERMAL papers, so a shop whose
              // stored value is 'a4' (a restored backup, or a legacy setting)
              // used to see an EMPTY dropdown and never learned why every
              // receipt printed as a full page. Show the real value, flagged.
              const receiptPaperIsWrong =
                slot === 'receipt' && !!currentPaper && !currentPaper.startsWith('thermal');
              return (
                <div
                  key={slot}
                  style={{
                    border: '1px solid #e2e8f0',
                    borderRadius: '6px',
                    padding: '10px 12px',
                    marginBottom: '10px',
                  }}
                >
                  <div style={{ fontWeight: 600, marginBottom: '8px' }}>{title}</div>
                  <div style={{ display: 'flex', gap: '12px', flexWrap: 'wrap' }}>
                    <label className="field" style={{ flex: '1 1 260px' }}>
                      <span>{t('printing.field.printer')}</span>
                      <select
                        value={currentPrinter}
                        onChange={async (e) => {
                          const v = e.target.value;
                          setPrintSettings((s) => (s ? { ...s, [printerKey]: v } : s));
                          const r = await window.api.printing.setPrinter(slot, v);
                          if (!r.ok) setNotice(r.message);
                          else setNotice(t('printing.notice.printerSaved', { title }));
                        }}
                      >
                        <option value="auto">{t('printing.printer.askEveryTime')}</option>
                        <option value="default">{t('printing.printer.systemDefault')}</option>
                        {printers.map((p) => (
                          <option key={p.name} value={p.name}>
                            {p.displayName}
                            {p.isDefault ? t('printing.printer.windowsDefault') : ''}
                            {p.isVirtual ? t('printing.printer.fileOutput') : ''}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="field" style={{ flex: '0 1 220px' }}>
                      <span>{t('printing.field.paper')}</span>
                      <select
                        value={currentPaper}
                        onChange={async (e) => {
                          const v = e.target.value;
                          setPrintSettings((s) => (s ? { ...s, [paperKey]: v } : s));
                          const r = await window.api.printing.setPaper(slot, v);
                          if (!r.ok) setNotice(r.message);
                          else setNotice(t('printing.notice.paperSaved', { title }));
                        }}
                      >
                        {receiptPaperIsWrong && (
                          // Keep the stored value VISIBLE — an empty dropdown
                          // hid the real cause of "my receipt prints on A4".
                          <option value={currentPaper}>
                            {currentPaper === 'a4'
                              ? t('printing.paper.wrongA4')
                              : `${currentPaper} (${t('printing.paper.unknown')})`}
                          </option>
                        )}
                        {paperOptions.map(([k, v]) => {
                          const spec = v as { label?: string; w?: number; h?: number; widthMm?: number; contentMm?: number };
                          const detail =
                            spec.w != null
                              ? `${spec.w} × ${spec.h}mm`
                              : `${spec.widthMm}mm paper / ${spec.contentMm}mm printable`;
                          return (
                            <option key={k} value={k}>
                              {spec.label ?? k} ({detail})
                            </option>
                          );
                        })}
                      </select>
                    </label>
                  </div>
                  {receiptPaperIsWrong && (
                    <div
                      style={{
                        marginTop: '8px',
                        padding: '8px 10px',
                        border: '1px solid #f59e0b',
                        borderRadius: '6px',
                        background: '#fffbeb',
                        color: '#92400e',
                        fontSize: 12,
                      }}
                    >
                      <div style={{ marginBottom: '6px' }}>{t('printing.paper.wrongHint')}</div>
                      <button
                        className="btn btn-sm"
                        onClick={async () => {
                          // This button only renders for the RECEIPT slot, so
                          // `receiptPaper` is the right key here.
                          setPrintSettings((s) => (s ? { ...s, receiptPaper: 'thermal80' } : s));
                          const r = await window.api.printing.setPaper('receipt', 'thermal80');
                          if (!r.ok) setNotice(r.message);
                          else setNotice(t('printing.notice.paperSaved', { title: t('printing.slots.receipt') }));
                        }}
                      >
                        {t('printing.paper.set80')}
                      </button>
                    </div>
                  )}
                  {slot === 'label' && (
                    <div style={{ marginTop: '8px' }}>
                      <label className="field" style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                        <span>{t('printing.field.media')}</span>
                        <select
                          value={printSettings?.labelLayout ?? 'roll'}
                          onChange={async (e) => {
                            const v = e.target.value;
                            setPrintSettings((s) => (s ? { ...s, labelLayout: v as 'roll' | 'sheet' } : s));
                            await window.api.printing.setLabelLayout(v);
                          }}
                          style={{ width: 'auto' }}
                        >
                          <option value="roll">{t('printing.media.roll')}</option>
                          <option value="sheet">{t('printing.media.sheet')}</option>
                        </select>
                      </label>
                      <label className="field" style={{ display: 'flex', alignItems: 'center', gap: '6px', marginTop: '6px' }}>
                        <span>{t('printing.field.barcodeDpi')}</span>
                        <select
                          value={printSettings?.barcodeDpi ?? 203}
                          onChange={async (e) => {
                            const n = parseInt(e.target.value) || 203;
                            setPrintSettings((s) => (s ? { ...s, barcodeDpi: n } : s));
                            const r = await window.api.admin.settings.set('barcode_dpi', String(n));
                            if (r !== true) setNotice(t('printing.notice.barcodeDpiFailed'));
                          }}
                          style={{ width: 'auto' }}
                        >
                          <option value={203}>{t('printing.dpi.d203')}</option>
                          <option value={300}>{t('printing.dpi.d300')}</option>
                        </select>
                        <span className="muted small">{t('printing.dpi.hint')}</span>
                      </label>
                    </div>
                  )}
                </div>
              );
            })}

            <label
              className="field"
              style={{ display: 'flex', alignItems: 'center', gap: '8px', marginTop: '10px' }}
            >
              <input
                type="checkbox"
                checked={printSettings?.printMode === 'dialog'}
                onChange={async (e) => {
                  const v = e.target.checked ? 'dialog' : 'silent';
                  setPrintSettings((s) => (s ? { ...s, printMode: v } : s));
                  try {
                    const r = await window.api.admin.settings.set('print_mode', v);
                    if (r !== true) setNotice(t('printing.notice.printModeFailed'));
                    else
                      setNotice(
                        v === 'dialog'
                          ? t('printing.notice.alwaysAsk')
                          : t('printing.notice.useChosen')
                      );
                  } catch (err) {
                    setNotice(err instanceof Error ? err.message : String(err));
                  }
                }}
                style={{ width: 'auto' }}
              />
              <span>
                {t('printing.field.alwaysAsk')}
                <span className="muted small"> {t('printing.field.alwaysAskHint')}</span>
              </span>
            </label>

            <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', marginTop: '4px' }}>
              <button
                className="btn"
                onClick={async () => {
                  setPrintBusy(true);
                  setNotice(null);
                  try {
                    const r = await window.api.printing.printTestSheet('receipt');
                    setNotice(r.ok ? r.message : r.message);
                  } catch (e) {
                    setNotice(e instanceof Error ? e.message : String(e));
                  } finally {
                    setPrintBusy(false);
                  }
                }}
                disabled={printBusy}
              >
                {printBusy ? t('printing.test.sending') : t('printing.test.receipt')}
              </button>
              <button
                className="btn"
                onClick={async () => {
                  setPrintBusy(true);
                  setNotice(null);
                  try {
                    const r = await window.api.printing.printTestSheet('a4');
                    setNotice(r.message);
                  } catch (e) {
                    setNotice(e instanceof Error ? e.message : String(e));
                  } finally {
                    setPrintBusy(false);
                  }
                }}
                disabled={printBusy}
              >
                {t('printing.test.a4')}
              </button>
            </div>
            <p className="muted small" style={{ marginTop: '6px' }}>
              {t('printing.test.hint')}
            </p>
            <p className="muted small">
              <Trans
                i18nKey="printing.drawerHint"
                components={{ strong: <strong /> }}
              />
            </p>
          </div>
        </div>

        {isWeb && (
          <div className="panel" data-testid="settings-web-print">
            <div className="panel-title">{t('printing.webPrint.panelTitle')}</div>
            <div className="settings-form">
              <p className="muted small">{t('printing.webPrint.hint')}</p>
              <div style={{ display: 'flex', gap: '12px', flexWrap: 'wrap' }}>
                <label className="field" style={{ flex: '0 1 200px' }}>
                  <span>{t('printing.webPrint.width')}</span>
                  <select
                    value={webPrint.widthMm}
                    onChange={(e) => {
                      const n = Number(e.target.value);
                      const widthMm = n === 58 ? 58 : n === 72 ? 72 : 80;
                      const spec = resolveWebPrintSettings({ width: String(widthMm) });
                      void saveWebPrint(WEB_PRINT_SETTING_KEYS.width, String(widthMm), {
                        widthMm: spec.widthMm,
                        contentMm: spec.contentMm,
                        padMm: spec.padMm,
                        sideMarginMm: spec.sideMarginMm,
                      });
                    }}
                  >
                    <option value={58}>{t('printing.webPrint.width58')}</option>
                    <option value={72}>{t('printing.webPrint.width72')}</option>
                    <option value={80}>{t('printing.webPrint.width80')}</option>
                  </select>
                </label>
                <label className="field" style={{ flex: '0 1 200px' }}>
                  <span>{t('printing.webPrint.bottomFeed')}</span>
                  <input
                    type="number"
                    min={0}
                    max={30}
                    step={1}
                    value={webPrint.bottomFeedMm}
                    onChange={(e) => {
                      const n = Number(e.target.value);
                      const feed = Number.isFinite(n) ? Math.max(0, Math.min(30, n)) : 6;
                      void saveWebPrint(WEB_PRINT_SETTING_KEYS.bottomFeed, String(feed), {
                        bottomFeedMm: feed,
                      });
                    }}
                  />
                </label>
              </div>
              <label className="field" style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <input
                  type="checkbox"
                  checked={webPrint.sheetMode}
                  onChange={(e) => {
                    const mode = e.target.checked ? 'sheet' : 'roll';
                    void saveWebPrint(WEB_PRINT_SETTING_KEYS.paperMode, mode, {
                      sheetMode: e.target.checked,
                    });
                  }}
                  style={{ width: 'auto' }}
                />
                <span>{t('printing.webPrint.fixedSheet')}</span>
              </label>
              {webPrint.sheetMode && (
                <label className="field" style={{ flex: '0 1 240px' }}>
                  <span>{t('printing.webPrint.sheetPaper')}</span>
                  <select
                    value={webPrint.sheetPaper}
                    onChange={(e) => {
                      const sheet =
                        e.target.value === 'a5' || e.target.value === 'label' ? e.target.value : 'a4';
                      const spec = resolveWebPrintSettings({ sheetPaper: sheet });
                      void saveWebPrint(WEB_PRINT_SETTING_KEYS.sheetPaper, sheet, {
                        sheetPaper: spec.sheetPaper,
                        sheetWidthMm: spec.sheetWidthMm,
                        sheetHeightMm: spec.sheetHeightMm,
                      });
                    }}
                  >
                    <option value="a4">{t('printing.webPrint.sheetA4')}</option>
                    <option value="a5">{t('printing.webPrint.sheetA5')}</option>
                    <option value="label">{t('printing.webPrint.sheetLabel')}</option>
                  </select>
                </label>
              )}
              <div>
                <button
                  className="btn"
                  data-testid="web-print-test"
                  disabled={printBusy}
                  onClick={async () => {
                    setPrintBusy(true);
                    setNotice(null);
                    try {
                      const r = await window.api.printing.printWebTest();
                      setNotice(r.message);
                    } catch (e) {
                      setNotice(e instanceof Error ? e.message : String(e));
                    } finally {
                      setPrintBusy(false);
                    }
                  }}
                >
                  {printBusy ? t('printing.test.sending') : t('printing.webPrint.testPrint')}
                </button>
                <p className="muted small" style={{ marginTop: '6px' }}>
                  {t('printing.webPrint.testHint')}
                </p>
              </div>
            </div>
          </div>
        )}

        <div className="panel">
          <div className="panel-title">{t('printing.template.panelTitle')}</div>
          <div className="settings-form">
            <p className="muted small">
              {t('printing.template.hint')}
            </p>
            <label className="field">
              <span>{t('printing.field.template')}</span>
              <select
                value={selectedTemplate}
                onChange={(e) => setSelectedTemplate(e.target.value)}
              >
                {receiptTemplates.map((tpl) => (
                  <option key={tpl.id} value={tpl.id}>{tpl.name} — {tpl.description}</option>
                ))}
              </select>
            </label>
            {receiptTemplates.filter((tpl) => tpl.id === selectedTemplate).map((tpl) => {
              // The printed layout follows the roll in the printer: the 58mm
              // layout on an 80mm roll is widened to the full-width 80mm layout,
              // so show the width that will actually print.
              const widened = tpl.id === 'thermal' && printSettings?.receiptPaper === 'thermal80';
              const widthMm = widened
                ? printSettings?.papers?.thermal80?.contentMm ?? tpl.contentMm
                : tpl.contentMm;
              return (
                <div key={tpl.id} className="muted small" style={{ marginTop: 4 }}>
                  {t('printing.template.width', { width: widthMm })}
                </div>
              );
            })}
            <div className="modal-actions">
              <button
                className="btn btn-primary"
                onClick={async () => {
                  try {
                    await window.api.admin.settings.set('receipt_template', selectedTemplate);
                    setNotice(t('printing.template.saved'));
                  } catch (e) {
                    setNotice(e instanceof Error ? e.message : String(e));
                  }
                }}
              >
                {t('printing.template.save')}
              </button>
              <button
                className="btn"
                disabled={previewBusy}
                onClick={async () => {
                  setPreviewBusy(true);
                  try {
                    // Preview renders the EXACT HTML the printer builds, so a
                    // template choice can be verified before it is saved.
                    const sales = await window.api.sales.list(
                      undefined, undefined, false, undefined, undefined, undefined,
                      undefined, undefined, undefined, undefined, 'date', 'desc'
                    );
                    const sale = sales && sales[0];
                    if (!sale) {
                      setNotice(t('printing.template.noSale'));
                      return;
                    }
                    await window.api.printing.previewReceipt(sale.id, selectedTemplate, {
                      labels: previewLabels(t),
                    });
                  } catch (e) {
                    setNotice(e instanceof Error ? e.message : String(e));
                  } finally {
                    setPreviewBusy(false);
                  }
                }}
              >
                {previewBusy ? t('printing.template.opening') : t('printing.template.preview')}
              </button>
              <button className="btn" onClick={() => setDesignerOpen(true)}>
                {t('printing.template.designer')}
              </button>
            </div>
          </div>
        </div>

        <div className="panel" data-testid="settings-appearance">
          <div className="panel-title">Appearance</div>
          <div className="settings-form">
            <label className="field">
              <span>Theme</span>
              <div style={{ display: 'flex', gap: 8 }}>
                <button
                  data-testid="theme-light"
                  className={`btn btn-sm ${theme === 'light' ? 'btn-primary' : ''}`}
                  onClick={() => setTheme('light')}
                >
                  ☀ Light
                </button>
                <button
                  data-testid="theme-dark"
                  className={`btn btn-sm ${theme === 'dark' ? 'btn-primary' : ''}`}
                  onClick={() => setTheme('dark')}
                >
                  ☾ Dark
                </button>
              </div>
              <span className="muted small">
                Applied app-wide and remembered on this device. Follows your OS choice until you pick one.
              </span>
            </label>
            <label className="field">
              <span>Density</span>
              <div style={{ display: 'flex', gap: 8 }}>
                <button
                  data-testid="density-comfortable"
                  className={`btn btn-sm ${density === 'comfortable' ? 'btn-primary' : ''}`}
                  onClick={() => setDensity('comfortable')}
                >
                  Comfortable
                </button>
                <button
                  data-testid="density-compact"
                  className={`btn btn-sm ${density === 'compact' ? 'btn-primary' : ''}`}
                  onClick={() => setDensity('compact')}
                >
                  Compact
                </button>
              </div>
              <span className="muted small">Compact fits more rows on a small screen.</span>
            </label>
            <label className="field" style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <input
                data-testid="high-contrast"
                type="checkbox"
                checked={highContrast}
                onChange={(e) => setHighContrast(e.target.checked)}
              />
              <span>High contrast</span>
            </label>
            <span className="muted small">Stronger borders and no shadows for bright shop lighting.</span>
          </div>
        </div>

        <div className="panel" data-testid="settings-customer-display">
          <div className="panel-title">Customer Display &amp; QR</div>
          <div className="settings-form">
            <label className="field" style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <input
                data-testid="customer-display-enabled"
                type="checkbox"
                checked={customerDisplayEnabled}
                onChange={(e) => setCustomerDisplayEnabled(e.target.checked)}
              />
              <span>Show a live customer display on the second screen</span>
            </label>
            <p className="muted small" style={{ marginTop: 0 }}>
              The second window shows the live cart, total and a thank-you screen. It stays closed while this is off.
            </p>
            <label className="field">
              <span>Invoice verification URL</span>
              <input
                data-testid="qr-verify-url"
                value={qrVerifyBaseUrl}
                onChange={(e) => setQrVerifyBaseUrl(e.target.value)}
                placeholder="https://verify.rokarpos.com/inv/"
              />
            </label>
            <label className="field" style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <input
                data-testid="receipt-verify-qr"
                type="checkbox"
                checked={receiptShowVerifyQr}
                onChange={(e) => setReceiptShowVerifyQr(e.target.checked)}
              />
              <span>Print a verification QR on receipts and e-receipt PDFs</span>
            </label>
            <p className="muted small">
              QR images are generated on this device, so verification works offline. The URL is only opened when the
              customer scans the code.
            </p>
            <button className="btn btn-primary" data-testid="save-customer-display" onClick={saveCustomerDisplay}>
              Save display &amp; QR settings
            </button>
          </div>
        </div>

        <div className="panel" data-testid="settings-currency">
          <div className="panel-title">Multi-Currency</div>
          <div className="settings-form">
            <label className="field" style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <input
                data-testid="multi-currency-enabled"
                type="checkbox"
                checked={currencySettings?.enable_multi_currency === 1}
                disabled={currencyBusy || !currencySettings}
                onChange={(e) => saveCurrencySettings({ enable_multi_currency: e.target.checked ? 1 : 0 })}
              />
              <span>Enable multi-currency</span>
            </label>
            <p className="muted small" style={{ marginTop: 0 }}>
              Reports and ledgers stay in the base currency. Exchange rates are manual and date-based; the till keeps
              using the base currency until a document currency is chosen at billing.
            </p>
            {currencySettings && (
              <label className="field">
                <span>Base currency</span>
                <select
                  data-testid="base-currency"
                  value={currencySettings.base_currency}
                  disabled={currencyBusy}
                  onChange={(e) => saveCurrencySettings({ base_currency: e.target.value })}
                >
                  {currencies.filter((c) => c.is_active === 1).map((c) => (
                    <option key={c.code} value={c.code}>{c.code} — {c.name}</option>
                  ))}
                </select>
              </label>
            )}
            <div className="field">
              <span>Currencies</span>
              <div className="data-table-wrap">
                <table className="data-table">
                  <thead>
                    <tr><th>Code</th><th>Name</th><th>Symbol</th><th>Active</th></tr>
                  </thead>
                  <tbody>
                    {currencies.map((c) => (
                      <tr key={c.code}>
                        <td>{c.code}{c.is_base === 1 ? ' (base)' : ''}</td>
                        <td>{c.name}</td>
                        <td>{c.symbol}</td>
                        <td>
                          <input
                            type="checkbox"
                            checked={c.is_active === 1}
                            disabled={currencyBusy || c.is_base === 1}
                            onChange={(e) => toggleCurrency(c.code, e.target.checked)}
                          />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
            <div className="inline-row">
              <input
                data-testid="rate-from"
                value={rateFrom}
                onChange={(e) => setRateFrom(e.target.value.toUpperCase().slice(0, 3))}
                placeholder="USD"
                style={{ width: 70 }}
              />
              <span className="muted">→</span>
              <input
                data-testid="rate-to"
                value={rateTo}
                onChange={(e) => setRateTo(e.target.value.toUpperCase().slice(0, 3))}
                placeholder="PKR"
                style={{ width: 70 }}
              />
              <input
                data-testid="rate-value"
                value={rateValue}
                onChange={(e) => setRateValue(e.target.value)}
                placeholder="1 USD = ? PKR"
                inputMode="decimal"
              />
              <DateInput
                data-testid="rate-date"
                value={rateDate}
                onChange={setRateDate}
              />
              <button
                className="btn btn-primary btn-sm"
                data-testid="save-rate"
                disabled={currencyBusy || !rateValue}
                onClick={saveRate}
              >
                Save rate
              </button>
            </div>
            <p className="muted small" style={{ marginTop: 0 }}>
              Rates are `1 from = X to` and apply to the chosen date and earlier until a newer rate is entered.
            </p>
            <div className="data-table-wrap">
              <table className="data-table">
                <thead><tr><th>Date</th><th>Rate</th><th>Source</th></tr></thead>
                <tbody>
                  {exchangeRates.map((r) => (
                    <tr key={r.id}>
                      <td>{r.date}</td>
                      <td>1 {r.from_code} = {r.rate} {r.to_code}</td>
                      <td>{r.source}</td>
                    </tr>
                  ))}
                  {exchangeRates.length === 0 && (
                    <tr><td colSpan={3} className="muted">No exchange rates yet.</td></tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>

        <div className="panel">
          <div className="panel-title">Backup</div>
          <div className="settings-form">
            <p className="muted small">
              A local backup runs automatically once per day to your Documents folder — even fully offline. If you select
              your OneDrive / Google Drive sync folder below, each backup is also copied there and synced to the cloud by
              your Drive app.
            </p>
            <label className="field">
              <span>Cloud sync folder</span>
              <div className="inline-row">
                <input
                  readOnly
                  value={settings.cloud_backup_folder ?? ''}
                  placeholder="Not configured — click Choose Folder"
                  onClick={() => setNotice('Use "Choose Folder" to pick your OneDrive / Drive folder')}
                />
                <button
                  className="btn btn-primary"
                  onClick={async () => {
                    const p = await window.api.settings.chooseCloudFolder();
                    if (p) {
                      await window.api.settings.set('cloud_backup_folder', p);
                      setSettings({ ...settings, cloud_backup_folder: p });
                    }
                  }}
                >
                  Choose Folder
                </button>
                {settings.cloud_backup_folder && (
                  <button
                    className="btn"
                    onClick={async () => {
                      await window.api.settings.set('cloud_backup_folder', '');
                      setSettings({ ...settings, cloud_backup_folder: '' });
                    }}
                  >
                    Clear
                  </button>
                )}
              </div>
            </label>
            {settings.cloud_backup_status && (
              <div className="notice error" style={{ marginBottom: 0, cursor: 'default' }}>
                Cloud backup warning: {settings.cloud_backup_status}
              </div>
            )}
            <p className="muted small">
              Last backup: {settings.last_backup ? formatDateTimeAdmin(settings.last_backup) : 'never'}
            </p>
            <p className="muted small">
              Last cloud sync:{' '}
              {settings.last_cloud_backup ? formatDateTimeAdmin(settings.last_cloud_backup) : 'never'}
            </p>
            <button
              className="btn btn-primary"
              onClick={async () => {
                try {
                  setNotice(null);
                  const r = await window.api.backup.run();
                  setBackupPath(r.localPath);
                  setSettings({ ...settings, last_backup: new Date().toISOString() });
                  if (r.cloudOk && r.cloudPath) {
                    setNotice(`Cloud backup synced: ${r.cloudPath}`);
                  } else if (r.cloudError) {
                    setNotice(r.cloudError);
                  }
                } catch (e) {
                  setNotice(e instanceof Error ? e.message : String(e));
                }
              }}
            >
              Backup Now
            </button>
            {backupPath && <p className="small text-ok">Saved: {backupPath}</p>}

            {backupSchedule && (
              <div style={{ marginTop: 18, paddingTop: 14, borderTop: '1px solid var(--border)' }}>
                <div className="panel-title" style={{ fontSize: 15, marginBottom: 6 }}>
                  {t('backup.scheduleTitle')}
                </div>
                <p className="muted small">{t('backup.scheduleHint')}</p>

                <label className="field">
                  <span>{t('backup.enabled')}</span>
                  <input
                    type="checkbox"
                    checked={backupSchedule.enabled}
                    onChange={(e) => setBackupSchedule({ ...backupSchedule, enabled: e.target.checked })}
                  />
                </label>

                <label className="field">
                  <span>{t('backup.time')}</span>
                  <input
                    value={backupSchedule.time}
                    placeholder="02:00"
                    onChange={(e) => setBackupSchedule({ ...backupSchedule, time: e.target.value })}
                  />
                </label>

                <div className="inline-row" style={{ gap: 12, alignItems: 'flex-end' }}>
                  <label className="field" style={{ flex: 1 }}>
                    <span>{t('backup.retentionDaily')}</span>
                    <input
                      type="number"
                      min={1}
                      max={365}
                      value={backupSchedule.retentionDaily}
                      onChange={(e) =>
                        setBackupSchedule({ ...backupSchedule, retentionDaily: parseInt(e.target.value, 10) || 1 })
                      }
                    />
                  </label>
                  <label className="field" style={{ flex: 1 }}>
                    <span>{t('backup.retentionWeekly')}</span>
                    <input
                      type="number"
                      min={1}
                      max={52}
                      value={backupSchedule.retentionWeekly}
                      onChange={(e) =>
                        setBackupSchedule({ ...backupSchedule, retentionWeekly: parseInt(e.target.value, 10) || 1 })
                      }
                    />
                  </label>
                </div>

                <label className="field">
                  <span>{t('backup.encrypt')}</span>
                  <input
                    type="checkbox"
                    checked={backupSchedule.encrypt}
                    onChange={(e) => setBackupSchedule({ ...backupSchedule, encrypt: e.target.checked })}
                  />
                </label>

                <label className="field">
                  <span>{t('backup.passphrase')}</span>
                  <div className="inline-row">
                    <input
                      type="password"
                      autoComplete="new-password"
                      value={backupPassphrase}
                      placeholder={t('backup.passphrasePlaceholder')}
                      onChange={(e) => setBackupPassphrase(e.target.value)}
                    />
                    <button
                      className="btn"
                      disabled={!backupPassphrase.trim()}
                      onClick={async () => {
                        try {
                          setNotice(null);
                          await window.api.backup.setPassphrase(backupPassphrase);
                          setBackupPassphrase('');
                          const st = await window.api.backup.getStatus();
                          setBackupStatus(st);
                          setNotice(t('backup.passphraseSet'));
                        } catch (e) {
                          setNotice(e instanceof Error ? e.message : String(e));
                        }
                      }}
                    >
                      {t('backup.setPassphrase')}
                    </button>
                    {backupStatus?.passphraseSet && (
                      <button
                        className="btn"
                        onClick={async () => {
                          try {
                            setNotice(null);
                            await window.api.backup.clearPassphrase();
                            const st = await window.api.backup.getStatus();
                            setBackupStatus(st);
                            setNotice(t('backup.passphraseNotSet'));
                          } catch (e) {
                            setNotice(e instanceof Error ? e.message : String(e));
                          }
                        }}
                      >
                        {t('backup.clearPassphrase')}
                      </button>
                    )}
                  </div>
                  <span className="muted small">
                    {backupStatus?.passphraseSet ? t('backup.passphraseSet') : t('backup.passphraseNotSet')}
                  </span>
                </label>

                <label className="field">
                  <span>{t('backup.usbPath')}</span>
                  <input
                    value={backupSchedule.usbPath ?? ''}
                    placeholder="E:\Backups"
                    onChange={(e) => setBackupSchedule({ ...backupSchedule, usbPath: e.target.value })}
                  />
                  <span className="muted small">{t('backup.usbHint')}</span>
                </label>

                <label className="field">
                  <span>{t('backup.cloudMirror')}</span>
                  <input
                    type="checkbox"
                    checked={backupSchedule.cloudEnabled}
                    onChange={(e) => setBackupSchedule({ ...backupSchedule, cloudEnabled: e.target.checked })}
                  />
                </label>

                <button
                  className="btn btn-primary"
                  disabled={backupBusy}
                  onClick={async () => {
                    try {
                      setBackupBusy(true);
                      setNotice(null);
                      // Validate the time here so the owner gets a translated
                      // message instead of the main-process error string.
                      if (!/^([01]?\d|2[0-3]):[0-5]\d$/.test(backupSchedule.time.trim())) {
                        setNotice(t('backup.invalidTime'));
                        return;
                      }
                      const saved = await window.api.backup.setSchedule(backupSchedule);
                      setBackupSchedule(saved);
                      const st = await window.api.backup.getStatus();
                      setBackupStatus(st);
                      setNotice(t('backup.saved'));
                    } catch (e) {
                      setNotice(e instanceof Error ? e.message : String(e));
                    } finally {
                      setBackupBusy(false);
                    }
                  }}
                >
                  {t('backup.save')}
                </button>

                <p className="muted small" style={{ marginTop: 10 }}>
                  {backupStatus?.lastBackup
                    ? t('backup.lastRun', { last: formatDateTimeAdmin(backupStatus.lastBackup) })
                    : t('backup.never')}
                  {backupStatus?.nextRun
                    ? ` · ${t('backup.nextRun', { next: new Date(backupStatus.nextRun).toLocaleString() })}`
                    : ''}
                </p>
              </div>
            )}

            <p className="muted small" style={{ marginTop: 14 }}>
              Restore replaces ALL current data with a previously saved backup file. The main process will verify the file
              first and ask you to confirm before anything is overwritten.
            </p>
            <button
              className="btn"
              onClick={async () => {
                try {
                  setNotice(null);
                  const r = await window.api.backup.restore();
                  setNotice(r.message);
                } catch (e) {
                  setNotice(e instanceof Error ? e.message : String(e));
                }
              }}
            >
              Restore Backup…
            </button>
        </div>
      </div>
    </div>
    
    {/* License panel */}
    <div className="panel">
      <div className="panel-title">License</div>
      <div className="settings-form">
        {trial && (
          <div
            className="muted small"
            style={{
              marginBottom: 10,
              padding: '8px 10px',
              borderRadius: 6,
              border: `1px solid ${trial.active ? 'var(--border)' : 'var(--danger)'}`,
              background: trial.active ? 'transparent' : 'rgba(220,80,80,0.08)',
            }}
          >
            {trial.active ? (
              <>
                Free trial — <strong>{trial.daysLeft} of {trial.totalDays} days</strong> left
                {trial.expiresAt && <> (ends {new Date(trial.expiresAt).toLocaleDateString()})</>}.
                {!trial.serverAnchored && (
                  <>
                    {' '}This machine is offline, so the countdown is a local estimate. It will be
                    confirmed — and can only be shortened, never extended — next time the app
                    reaches the server.
                  </>
                )}
              </>
            ) : (
              <>
                The {trial.totalDays}-day free trial has ended. Enter your license key below to keep
                billing.
              </>
            )}
          </div>
        )}
        <label className="field">
          <span>License Key</span>
          <input
            value={settings.license_key ?? ''}
            onChange={e => setSettings({ ...settings, license_key: e.target.value })}
          />
        </label>
        <div className="modal-actions">
          <button
            className="btn btn-primary"
            onClick={async () => {
              try {
                const msg = await window.api.licensing.activate(settings.license_key ?? '');
                setNotice(msg);
                // Re-read immediately: activating a paid key must clear the trial
                // banner at once. Without this it would linger for up to a minute,
                // claiming an active trial for a shop that just paid.
                const t = await window.api.licensing.trialStatus();
                setTrial(t.isTrial ? t : null);
              } catch (e) {
                setNotice(e instanceof Error ? e.message : String(e));
              }
            }}
          >
            Activate
          </button>
        </div>
      </div>
    </div>
    
    {/* BayLan Label Scale — PLU mappings panel */}
    <div className="panel" style={{ marginTop: 14 }}>
      <div className="panel-title">BayLan Label Scale — PLU Mappings</div>
      <div className="settings-form">
        <p className="muted small">
          Products with a 5-digit PLU code stored in their Barcode field will appear here. When you scan a
          scale-printed label barcode (starting with "21"), the app decodes the PLU and looks up the product by
          its barcode. Set a product's barcode to its 5-digit PLU code (e.g. "10001") to link them.
        </p>
        {pluMappings.length === 0 ? (
          <p className="muted small">No PLU mappings found. Add a 5-digit PLU code as a product's barcode to map it.</p>
        ) : (
          <table className="data-table">
            <thead>
              <tr>
                <th>PLU Code</th>
                <th>Product</th>
                <th>ID</th>
              </tr>
            </thead>
            <tbody>
              {pluMappings.map((m) => (
                <tr key={m.plu}>
                  <td>{m.plu}</td>
                  <td>{m.product_name}</td>
                  <td className="num muted small">{m.product_id}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <p className="muted small" style={{ marginTop: 8 }}>
          Tip: In Inventory → Edit Product, set the Barcode field to the PLU code (5 digits) from the scale label.
        </p>
      </div>
    </div>

    {/* Update panel */}
    <div className="panel">
      <div className="panel-title">Update</div>
      <div className="settings-form">
        <p className="muted small">
          Current version: <strong>{version || '…'}</strong>. The app checks for updates automatically in the background
          after startup. You can also check manually at any time.
        </p>
        <div className="row-btns">
          <button
            className="btn btn-primary"
            disabled={updateState === 'checking' || updateState === 'downloading' || updateState === 'downloaded' || updateState === 'restarting'}
            onClick={async () => {
              setUpdateState('checking');
              setUpdateDetail('');
              try {
                await window.api.updater.check();
              } catch (e) {
                setNotice(e instanceof Error ? e.message : String(e));
              }
            }}
          >
            Check for Updates
          </button>
          {updateState === 'downloaded' && (
            <button className="btn btn-primary" onClick={() => window.api.updater.install()}>
              Restart Now
            </button>
          )}
        </div>
        {updateState === 'checking' && <p className="small muted">Checking for updates…</p>}
        {updateState === 'downloading' && <p className="small muted">Downloading update… {updateDetail}%</p>}
        {updateState === 'up-to-date' && <p className="small text-ok">You are on the latest version.</p>}
        {updateState === 'downloaded' && (
          <p className="small text-ok">Update v{updateDetail} downloaded — restart to install.</p>
        )}
        {updateState === 'error' && <p className="small text-warn">Update check failed: {updateDetail}</p>}
        {updateState === 'restarting' && (
          <Modal
            onClose={() => undefined}
            overlayStyle={{ zIndex: 9999 }}
            style={{ textAlign: 'center', padding: '40px' }}
            closeOnOverlay={false}
          >
              <div className="spinner" style={{
                margin: '0 auto 16px',
                width: '40px',
                height: '40px',
                border: '4px solid #e0e0e0',
                borderTopColor: '#3b82f6',
                borderRadius: '50%',
                animation: 'spin 1s linear infinite'
              }}></div>
              <strong style={{ fontSize: '18px', display: 'block', marginBottom: '8px' }}>
                Installing update...
              </strong>
              <span className="muted small">Please wait while the app restarts</span>
              <style>{`@keyframes spin { to { transform: rotate(360deg); } }`}</style>
          </Modal>
        )}
      </div>
    </div>

    {/* WhatsApp Gateway panel */}
    <div className="panel" style={{ marginTop: 14 }}>
      <div className="panel-title">WhatsApp Receipt Alerts</div>
      <div className="settings-form">
        {waStatus?.available === false ? (
          <>
            <p className="muted small">
              WhatsApp receipts need the <strong>Windows app</strong>. The browser version cannot link
              WhatsApp, because linking it requires running a WhatsApp Web session that a web browser
              (or a web server) cannot do. Install the Windows app on the till PC to send receipts on
              WhatsApp — everything else works the same here.
            </p>
            <div className="field">
              <span>Status</span>
              <div>
                <span className="text-warn">
                  <strong>Not available in the browser</strong> — use the Windows app for WhatsApp.
                </span>
              </div>
            </div>
          </>
        ) : (
        <>
        <p className="muted small">
          Connect your shop's WhatsApp to send receipts to customers as messages. Scan the QR below with
          WhatsApp (Menu → Linked Devices) once; the session stays logged in afterwards.
        </p>
        <div className="field">
          <span>Status</span>
          <div>
            {waStatus?.connected ? (
              <span className="text-ok">
                <strong>Connected</strong>
                {waStatus.phone ? ` — ${waStatus.phone}` : ''}
              </span>
            ) : (
              <span className="text-warn">
                <strong>Not connected</strong>
                {waStatus?.error ? ` (${waStatus.error})` : ''} — restart the app or rescan the QR below.
              </span>
            )}
            <div style={{ marginTop: 6 }}>
              <button
                className="btn"
                disabled={waConnecting}
                onClick={async () => {
                  setWaConnecting(true);
                  setWaQr(null);
                  try {
                    const s = await window.api.whatsapp.start();
                    setWaStatus(s);
                    if (s.qr) setWaQr(s.qr);
                  } catch (e) {
                    setNotice(e instanceof Error ? e.message : String(e));
                  } finally {
                    setWaConnecting(false);
                  }
                }}
              >
                {waConnecting ? 'Connecting…' : 'Reconnect / Rescan QR'}
              </button>
            </div>
          </div>
        </div>
        {waQr && (
          <div className="field">
            <span>Scan this QR code with WhatsApp</span>
            <img
              src={waQr}
              alt="WhatsApp QR code"
              style={{ width: 220, height: 220, border: '1px solid #ddd', borderRadius: 4 }}
            />
          </div>
        )}
        <label className="field">
          <span>Test phone number (e.g. 03XXXXXXXXX)</span>
          <input value={waTestPhone} onChange={(e) => setWaTestPhone(e.target.value)} placeholder="03xxxxxxxxx" />
        </label>
        <label className="field">
          <span>Test message</span>
          <input value={waTestText} onChange={(e) => setWaTestText(e.target.value)} />
        </label>
        <div className="modal-actions">
          <button
            className="btn btn-primary"
            disabled={!waTestPhone.trim() || waBusy}
            onClick={async () => {
              setWaBusy(true);
              try {
                const r = await window.api.whatsapp.send(waTestPhone.trim(), waTestText);
                setNotice(r.message);
              } catch (e) {
                setNotice(e instanceof Error ? e.message : String(e));
              } finally {
                setWaBusy(false);
              }
            }}
          >
            {waBusy ? 'Sending…' : 'Send Test Message'}
          </button>
        </div>
        </>
        )}
      </div>
    </div>

    <div className="panel" style={{ marginTop: 14 }}>
        <div className="panel-title">Activity Log (last 100)</div>
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>When</th>
                <th>User</th>
                <th>Action</th>
                <th>Details</th>
              </tr>
            </thead>
            <tbody>
              {activity.map((a) => (
                <tr key={a.id}>
                  <td>{formatTimestamp(a.created_at)}</td>
                  <td>{a.username ?? '—'}</td>
                  <td>{actionLabel(a.action)}</td>
                  <td className="muted">{a.details ?? '—'}</td>
                </tr>
              ))}
              {activity.length === 0 && (
                <tr>
                  <td colSpan={4} className="muted center">
                    No activity recorded yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
      {designerOpen && <ReceiptDesigner onClose={() => setDesignerOpen(false)} />}
    </div>
  );
}