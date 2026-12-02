import type { NavPage } from '../../../shared/types';

/**
 * Phase E — hand a chosen date range (and branch) from the dashboard to the
 * report the owner clicks.
 *
 * The dashboard cards are LINKS: "Sales" opens the Reports page with the same
 * period already filled in. The pages keep their own filter state, so the
 * hand-over is a tiny one-shot store: the dashboard writes the filter, the
 * report reads it once when it mounts and the store is empty again.
 */
export interface PendingReportFilter {
  /** The page the filter is meant for. */
  page: NavPage;
  from?: string;
  to?: string;
  branchId?: number | null;
  /** A Reports tab, when the target page has tabs. */
  tab?: string;
}

let pending: PendingReportFilter | null = null;

/** Remember the filter for the next page that asks for it. */
export function setPendingReportFilter(filter: PendingReportFilter): void {
  pending = filter;
}

/**
 * Take the pending filter (once) for a page.
 *
 * A filter meant for another page is left alone, so a stale hand-over can
 * never hijack an unrelated screen.
 */
export function consumePendingReportFilter(page?: NavPage): PendingReportFilter | null {
  if (!pending) return null;
  if (page && pending.page !== page) return null;
  const filter = pending;
  pending = null;
  return filter;
}
