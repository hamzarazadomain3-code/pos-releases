import {
  HISTORY_EVENT_TYPES,
  type HistoryEventType,
  type HistoryFilters,
} from '@shared/salesHistory';

/**
 * The sales-history filter model — the ONE place the till screen's history
 * filters are shaped.
 *
 * WHY THIS FILE EXISTS
 *
 * `Billing.tsx` is 5,300+ lines, and this filter model was one of the last
 * pure pieces of logic still living inside it. It is pure (no React, no IPC,
 * no database), so it can be unit-tested on its own — which is what
 * `scripts/test_billingHistoryFilters.cjs` does.
 *
 * The two shapes:
 *
 *   - `HistoryUiFilters` — the RENDERER's form state. Every field is a
 *     string, because every field is a text box; the empty string means
 *     "not filled in".
 *   - `HistoryFilters` — the SERVICE's shape (`@shared/salesHistory`), where
 *     the numbers are numbers and "not filled in" is `undefined` / `null`.
 *
 * The two converters between them live here, so the till screen and the
 * history query can never disagree about what a filter means.
 */

/** Renderer-side form state; converted to the shared HistoryFilters for IPC. */
export interface HistoryUiFilters {
  from: string;
  to: string;
  types: HistoryEventType[];
  search: string;
  customer: string;
  userId: string;
  paymentMode: string;
  product: string;
  minAmount: string;
  maxAmount: string;
  onlyMySales: boolean;
}

/** The empty filter form — every event type, no other restriction. */
export function emptyHistoryUiFilters(): HistoryUiFilters {
  return {
    from: '',
    to: '',
    types: [...HISTORY_EVENT_TYPES],
    search: '',
    customer: '',
    userId: '',
    paymentMode: '',
    product: '',
    minAmount: '',
    maxAmount: '',
    onlyMySales: false,
  };
}

/**
 * The service's filters -> the form.
 *
 * A missing value becomes an empty string (the text box is empty) and an
 * empty event list becomes EVERY event type (the screen shows all of them).
 */
export function historyUiFromService(f: HistoryFilters): HistoryUiFilters {
  return {
    from: f.from ?? '',
    to: f.to ?? '',
    types: f.types && f.types.length ? f.types : [...HISTORY_EVENT_TYPES],
    search: f.search ?? '',
    customer: f.customer ?? '',
    userId: f.userId != null ? String(f.userId) : '',
    paymentMode: f.paymentMode ?? '',
    product: f.product ?? '',
    minAmount: f.minAmount != null ? String(f.minAmount) : '',
    maxAmount: f.maxAmount != null ? String(f.maxAmount) : '',
    onlyMySales: !!f.onlyMySales,
  };
}

/**
 * The form -> the service's filters.
 *
 * An empty text box means "no restriction" (`undefined`), and the two amount
 * boxes become numbers — or `null` when they are empty.
 */
export function historyUiToService(f: HistoryUiFilters): HistoryFilters {
  return {
    from: f.from || undefined,
    to: f.to || undefined,
    types: f.types,
    search: f.search || undefined,
    customer: f.customer || undefined,
    userId: f.userId ? Number(f.userId) : null,
    paymentMode: f.paymentMode || undefined,
    product: f.product || undefined,
    minAmount: f.minAmount ? Number(f.minAmount) : null,
    maxAmount: f.maxAmount ? Number(f.maxAmount) : null,
    onlyMySales: f.onlyMySales,
  };
}
