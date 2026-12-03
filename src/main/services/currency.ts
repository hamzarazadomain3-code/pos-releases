/**
 * Multi-Currency service (Phase I).
 *
 * The feature is behind `enable_multi_currency` setting (default OFF).
 * When OFF, all amounts are treated as base currency (PKR) and no conversion happens.
 *
 * Key rules:
 * - Base currency is the "book currency" — all reports are in base currency.
 * - Each document (sale, purchase, invoice, etc.) stores its currency_code + exchange_rate
 *   at the time of creation, plus the base-currency equivalent (base_total_amount).
 * - Exchange rates are 1 from_code = X to_code.
 * - Conversion uses the rate ON THE DOCUMENT DATE (not today's rate).
 * - No automatic rate fetching — rates are manual or imported.
 */
import { getDb } from '../db';
import { getAdminSetting } from './admin';
import { logActivity } from './activity';
import { logError } from '../logger';
import type { Currency, CurrencyInput, ExchangeRate, ExchangeRateInput, CurrencySettings } from '../../shared/types';

function uid(): number {
  const { getSessionUserId } = require('./auth');
  return getSessionUserId() ?? 1;
}

function str(value: unknown, max: number): string {
  return String(value ?? '').trim().slice(0, max);
}

function num(value: unknown): number | null {
  if (value === undefined || value === null || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function fail(message: string): { ok: false; message: string } {
  return { ok: false, message };
}

/** Check if multi-currency is enabled. */
export function isMultiCurrencyEnabled(): boolean {
  const val = getAdminSetting('enable_multi_currency');
  return val === 'true' || val === '1';
}

/** Get the base currency code (always the one with is_base = 1). */
export function getBaseCurrency(): string {
  const setting = getAdminSetting('base_currency');
  if (setting) return setting;
  const row = getDb().prepare("SELECT code FROM currencies WHERE is_base = 1 AND is_active = 1 LIMIT 1").get() as { code: string } | undefined;
  return row?.code ?? 'PKR';
}

/** Get the configured display decimals for non-base currencies. */
export function getCurrencyDecimals(): number {
  const val = getAdminSetting('currency_decimals');
  const n = Number(val);
  return Number.isFinite(n) && n >= 0 && n <= 4 ? n : 2;
}

/** Get the currency symbol for a code (fallback to code). */
export function getCurrencySymbol(code: string): string {
  const row = getDb().prepare("SELECT symbol FROM currencies WHERE code = ? AND is_active = 1").get(code) as { symbol: string } | undefined;
  return row?.symbol ?? code;
}

/** Get currency decimals for display. */
export function getCurrencyDecimalsFor(code: string): number {
  const base = getBaseCurrency();
  if (code === base) return 2; // base currency always 2 decimals for money math
  const row = getDb().prepare("SELECT decimals FROM currencies WHERE code = ? AND is_active = 1").get(code) as { decimals: number } | undefined;
  return row?.decimals ?? getCurrencyDecimals();
}

// ── Currencies ───────────────────────────────────────────────────────────────

function mapCurrency(row: Record<string, any>): Currency {
  return {
    code: String(row.code ?? ''),
    name: String(row.name ?? ''),
    symbol: String(row.symbol ?? ''),
    decimals: Number(row.decimals ?? 2),
    is_base: Number(row.is_base ?? 0) as 0 | 1,
    display_order: Number(row.display_order ?? 0),
    is_active: Number(row.is_active ?? 1) as 0 | 1,
  };
}

export function listCurrencies(): Currency[] {
  const rows = getDb().prepare('SELECT * FROM currencies ORDER BY display_order, code').all() as Record<string, any>[];
  return rows.map(mapCurrency);
}

function validateCurrencyInput(input: CurrencyInput): string | null {
  const code = str(input?.code, 3).toUpperCase();
  if (!/^[A-Z]{3}$/.test(code)) return 'Currency code must be 3 uppercase letters (ISO 4217)';
  const name = str(input?.name, 80);
  if (!name) return 'Currency name is required';
  const symbol = str(input?.symbol, 10);
  if (!symbol) return 'Currency symbol is required';
  const decimals = input.decimals ?? 2;
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 4) return 'Decimals must be 0–4';
  return null;
}

export function createCurrency(input: CurrencyInput): { ok: boolean; id?: string; message?: string } {
  try {
    const problem = validateCurrencyInput(input);
    if (problem) return fail(problem);
    const db = getDb();
    const code = str(input.code, 3).toUpperCase();
    const existing = db.prepare('SELECT code FROM currencies WHERE code = ?').get(code);
    if (existing) return fail('Currency code already exists');
    db.prepare(
      'INSERT INTO currencies (code, name, symbol, decimals, is_active, display_order) VALUES (?, ?, ?, ?, ?, ?)'
    ).run(code, str(input.name, 80), str(input.symbol, 10), input.decimals ?? 2, input.is_active ?? 1, input.display_order ?? 0);
    logActivity('currency_created', 'currency', null, `name=${str(input.name, 80)}`, uid());
    return { ok: true, id: code };
  } catch (e) {
    logError('currency.create', e);
    return fail(e instanceof Error ? e.message : String(e));
  }
}

export function updateCurrency(code: string, input: Partial<CurrencyInput>): { ok: boolean; message?: string } {
  try {
    const db = getDb();
    const existing = db.prepare('SELECT * FROM currencies WHERE code = ?').get(code);
    if (!existing) return fail('Currency not found');
    const updates: string[] = [];
    const params: any[] = [];
    if (input.name !== undefined) { updates.push('name = ?'); params.push(str(input.name, 80)); }
    if (input.symbol !== undefined) { updates.push('symbol = ?'); params.push(str(input.symbol, 10)); }
    if (input.decimals !== undefined) {
      const d = input.decimals;
      if (!Number.isInteger(d) || d < 0 || d > 4) return fail('Decimals must be 0–4');
      updates.push('decimals = ?'); params.push(d);
    }
    if (input.is_active !== undefined) { updates.push('is_active = ?'); params.push(input.is_active ? 1 : 0); }
    if (input.display_order !== undefined) { updates.push('display_order = ?'); params.push(input.display_order); }
    if (updates.length === 0) return { ok: true };
    params.push(code);
    db.prepare(`UPDATE currencies SET ${updates.join(', ')} WHERE code = ?`).run(...params);
    logActivity('currency_updated', 'currency', null, '', uid());
    return { ok: true };
  } catch (e) {
    logError('currency.update', e);
    return fail(e instanceof Error ? e.message : String(e));
  }
}

export function deleteCurrency(code: string): { ok: boolean; message?: string } {
  try {
    const db = getDb();
    const base = getBaseCurrency();
    if (code === base) return fail('Cannot delete the base currency');
    const used = db.prepare(
      `SELECT 1 FROM (
         SELECT currency_code FROM sales WHERE currency_code = ?
         UNION ALL SELECT currency_code FROM purchase_orders WHERE currency_code = ?
         UNION ALL SELECT currency_code FROM invoices WHERE currency_code = ?
         UNION ALL SELECT currency_code FROM customer_transactions WHERE currency_code = ?
         UNION ALL SELECT currency_code FROM supplier_transactions WHERE currency_code = ?
         UNION ALL SELECT currency_code FROM expenses WHERE currency_code = ?
       ) LIMIT 1`
    ).get(code, code, code, code, code, code);
    if (used) return fail('Currency is in use by documents — cannot delete');
    db.prepare('DELETE FROM currencies WHERE code = ?').run(code);
    logActivity('currency_deleted', 'currency', null, '', uid());
    return { ok: true };
  } catch (e) {
    logError('currency.delete', e);
    return fail(e instanceof Error ? e.message : String(e));
  }
}

export function setBaseCurrency(code: string): { ok: boolean; message?: string } {
  try {
    const db = getDb();
    const cur = db.prepare('SELECT code FROM currencies WHERE code = ? AND is_active = 1').get(code);
    if (!cur) return fail('Currency not found or inactive');
    const currentBase = getBaseCurrency();
    if (currentBase === code) return { ok: true };
    db.exec('BEGIN');
    db.prepare('UPDATE currencies SET is_base = 0 WHERE is_base = 1').run();
    db.prepare('UPDATE currencies SET is_base = 1 WHERE code = ?').run(code);
    // Also update admin_settings for persistence
    const { setAdminSetting } = require('./admin');
    setAdminSetting('base_currency', code);
    db.exec('COMMIT');
    logActivity('base_currency_changed', 'setting', 0, `from=${currentBase} to=${code}`, uid());
    return { ok: true };
  } catch (e) {
    try { getDb().exec('ROLLBACK'); } catch { /* ignored */ }
    logError('currency.setBase', e);
    return fail(e instanceof Error ? e.message : String(e));
  }
}

// ── Exchange Rates ───────────────────────────────────────────────────────────

function mapRate(row: Record<string, any>): ExchangeRate {
  return {
    id: Number(row.id),
    from_code: String(row.from_code ?? ''),
    to_code: String(row.to_code ?? ''),
    rate: Number(row.rate ?? 0),
    date: String(row.date ?? ''),
    source: String(row.source ?? 'manual'),
    created_at: String(row.created_at ?? ''),
  };
}

export function listExchangeRates(from?: string, to?: string, date?: string): ExchangeRate[] {
  const db = getDb();
  let sql = 'SELECT * FROM exchange_rates WHERE 1=1';
  const params: any[] = [];
  if (from) { sql += ' AND from_code = ?'; params.push(from); }
  if (to) { sql += ' AND to_code = ?'; params.push(to); }
  if (date) { sql += ' AND date = ?'; params.push(date); }
  sql += ' ORDER BY date DESC, from_code, to_code';
  const rows = db.prepare(sql).all(...params) as Record<string, any>[];
  return rows.map(mapRate);
}

function validateRateInput(input: ExchangeRateInput): string | null {
  const from = str(input?.from_code, 3).toUpperCase();
  const to = str(input?.to_code, 3).toUpperCase();
  if (!/^[A-Z]{3}$/.test(from)) return 'From currency must be 3 uppercase letters';
  if (!/^[A-Z]{3}$/.test(to)) return 'To currency must be 3 uppercase letters';
  if (from === to) return 'From and to currencies must differ';
  const rate = Number(input?.rate);
  if (!Number.isFinite(rate) || rate <= 0) return 'Rate must be a positive number';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input?.date ?? '')) return 'Date must be YYYY-MM-DD';
  return null;
}

export function setExchangeRate(input: ExchangeRateInput): { ok: boolean; message?: string } {
  try {
    const problem = validateRateInput(input);
    if (problem) return fail(problem);
    const db = getDb();
    const from = str(input.from_code, 3).toUpperCase();
    const to = str(input.to_code, 3).toUpperCase();
    const rate = Number(input.rate);
    const date = input.date;
    const source = str(input.source ?? 'manual', 20);
    // Upsert
    db.prepare(
      `INSERT INTO exchange_rates (from_code, to_code, rate, date, source)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(from_code, to_code, date) DO UPDATE SET rate = excluded.rate, source = excluded.source`
    ).run(from, to, rate, date, source);
    logActivity('exchange_rate_set', 'exchange_rate', 0, `${from}->${to} @ ${rate} on ${date}`, uid());
    return { ok: true };
  } catch (e) {
    logError('exchangeRate.set', e);
    return fail(e instanceof Error ? e.message : String(e));
  }
}

// ── Conversion ────────────────────────────────────────────────────────────────

/**
 * Get the exchange rate for `from_code` -> `to_code` on a given date.
 * If no exact date match, falls back to the most recent rate on or before that date.
 * Returns null if no rate found.
 */
function getRateOnOrBefore(fromCode: string, toCode: string, date: string): number | null {
  const db = getDb();
  const row = db.prepare(
    `SELECT rate FROM exchange_rates
     WHERE from_code = ? AND to_code = ? AND date <= ?
     ORDER BY date DESC LIMIT 1`
  ).get(fromCode, toCode, date) as { rate: number } | undefined;
  return row?.rate ?? null;
}

/**
 * Read a rate in either direction. A shop may enter only `USD -> PKR`; asking
 * for `PKR -> USD` must still work (and vice versa). The inverse is computed,
 * never guessed.
 */
function getRate(fromCode: string, toCode: string, date: string): number | null {
  const direct = getRateOnOrBefore(fromCode, toCode, date);
  if (direct !== null && direct > 0) return direct;
  const inverse = getRateOnOrBefore(toCode, fromCode, date);
  if (inverse !== null && inverse > 0) return 1 / inverse;
  return null;
}

/** The shop's calendar date (not the server's UTC date) for rate lookup. */
export function getShopDate(date: Date = new Date()): string {
  let tz = 'Asia/Karachi';
  try {
    const configured = getAdminSetting('shop_timezone');
    if (configured) tz = configured;
  } catch {
    /* settings may not be ready during very early startup */
  }
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: tz,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(date);
  } catch {
    // An invalid setting must never stop billing; fall back to the historical
    // shop timezone instead of throwing.
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Karachi',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(date);
  }
}

/**
 * Convert amount from one currency to another using the rate on a given date.
 *
 * Rates are always stored as `1 from_code = rate to_code`. Therefore:
 *   base -> foreign : multiply by the base->foreign rate
 *   foreign -> base : multiply by the foreign->base rate
 *   foreign -> foreign : multiply by both legs (NOT divide)
 */
export function convertCurrency(amount: number, fromCode: string, toCode: string, date?: string): { amount: number; rate: number } | null {
  const base = getBaseCurrency().toUpperCase();
  fromCode = fromCode.toUpperCase();
  toCode = toCode.toUpperCase();
  const convDate = date ?? getShopDate();

  if (fromCode === toCode) return { amount, rate: 1 };

  if (fromCode === base) {
    const rate = getRate(base, toCode, convDate);
    if (rate === null) return null;
    return { amount: amount * rate, rate };
  }
  if (toCode === base) {
    const rate = getRate(fromCode, base, convDate);
    if (rate === null) return null;
    return { amount: amount * rate, rate };
  }
  // Cross rate: from -> base -> to. Both legs are "1 unit = X units", so they
  // multiply. The old code divided the second leg by the first, which turned
  // 100 USD into 0.0047 AED instead of 364.18 AED.
  const rateToBase = getRate(fromCode, base, convDate);
  const rateBaseTo = getRate(base, toCode, convDate);
  if (rateToBase === null || rateBaseTo === null) return null;
  const crossRate = rateToBase * rateBaseTo;
  return { amount: amount * crossRate, rate: crossRate };
}

// ── Document snapshots ───────────────────────────────────────────────────────

/**
 * The currency snapshot every new document stores. Today the till and the
 * purchase/expense screens enter money in the base currency, so the snapshot
 * is explicit (PKR/1) instead of relying on nullable legacy defaults. When a
 * caller supplies a foreign code, the rate is resolved on the document date
 * and the base amount can be computed with `convertCurrency`.
 */
export function documentCurrencySnapshot(
  code?: string | null,
  date?: string
): { currency_code: string; exchange_rate: number } {
  const base = getBaseCurrency().toUpperCase();
  const doc = String(code || base).trim().toUpperCase() || base;
  if (doc === base) return { currency_code: base, exchange_rate: 1 };
  const rate = getRate(doc, base, date ?? getShopDate());
  if (rate === null) {
    throw new Error(`No exchange rate for ${doc} -> ${base} on ${date ?? getShopDate()}`);
  }
  return { currency_code: doc, exchange_rate: rate };
}

// ── Settings ──────────────────────────────────────────────────────────────────

export function getCurrencySettings(): CurrencySettings {
  return {
    enable_multi_currency: isMultiCurrencyEnabled() ? 1 : 0,
    base_currency: getBaseCurrency(),
    currency_decimals: getCurrencyDecimals(),
  };
}

export function updateCurrencySettings(input: Partial<CurrencySettings>): { ok: boolean; message?: string } {
  try {
    const { setAdminSetting } = require('./admin');
    if (input.enable_multi_currency !== undefined) {
      if (input.enable_multi_currency !== 0 && input.enable_multi_currency !== 1) return fail('enable_multi_currency must be 0 or 1');
      setAdminSetting('enable_multi_currency', input.enable_multi_currency ? 'true' : 'false');
    }
    if (input.base_currency !== undefined) {
      const cur = getDb().prepare('SELECT code FROM currencies WHERE code = ? AND is_active = 1').get(input.base_currency);
      if (!cur) return fail('Base currency must be an active currency');
      const res = setBaseCurrency(input.base_currency);
      if (!res.ok) return res;
    }
    if (input.currency_decimals !== undefined) {
      const d = input.currency_decimals;
      if (!Number.isInteger(d) || d < 0 || d > 4) return fail('currency_decimals must be 0–4');
      setAdminSetting('currency_decimals', String(d));
    }
    logActivity('currency_settings_updated', 'setting', 0, JSON.stringify(input), uid());
    return { ok: true };
  } catch (e) {
    logError('currency.updateSettings', e);
    return fail(e instanceof Error ? e.message : String(e));
  }
}