import { getAllSettings } from './settings';
import { resolveBusinessRange } from '../../shared/salesHistory';

/**
 * The shop's business-day range — ONE place (Phase E, decision D74).
 *
 * Two services need the same thing: the reports service (daily stats, top
 * products, the sales trend) and the profitability service (the gross-profit
 * card). If they resolved the range separately they could drift apart — and a
 * dashboard whose "Sales" card and "Gross profit" card cover different hours
 * is worse than no dashboard.
 *
 * The settings that decide it (`business_day_start_hour`, `shop_timezone`) are
 * read HERE, so both services see the same clock.
 */
export interface ShopBusinessRangeOptions {
  /** Override "now" (the tests pin it). */
  now?: Date;
  /** Override the business-day start hour. */
  startHour?: number;
  /** Override the shop timezone. */
  timezone?: string;
  /**
   * Narrow the query to ONE branch. `null`/omitted means the whole shop —
   * the default, and what every older caller gets.
   */
  branchId?: number | null;
}

export function resolveShopBusinessRange(
  from?: string,
  to?: string,
  options: ShopBusinessRangeOptions = {}
): ReturnType<typeof resolveBusinessRange> {
  const settings = getAllSettings() as Record<string, string>;
  const startHour =
    options.startHour ?? Number(settings.business_day_start_hour ?? 0);
  const timezone = options.timezone ?? settings.shop_timezone ?? 'Asia/Karachi';
  return resolveBusinessRange(from, to, startHour, timezone, options.now ?? new Date());
}
