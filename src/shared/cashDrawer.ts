/**
 * The ONE expected-cash formula for a drawer/shift.
 *
 * Before this helper the drawer modal, the drawer-close service, the shift
 * totals, the dashboard card and the printed summary each had their own
 * arithmetic. A cash expense would have made them disagree even more, so every
 * caller now goes through this function.
 */
export interface CashDrawerCashLines {
  cash_sales: number;
  refunds: number;
  amendment_cash: number;
  supplier_cash_paid: number;
  cash_collected_in: number;
  cash_expenses: number;
}

export function expectedDrawerCash(openingCash: number, lines: CashDrawerCashLines): number {
  const n = (value: unknown): number => {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : 0;
  };
  return (
    n(openingCash) +
    n(lines.cash_sales) -
    n(lines.refunds) +
    n(lines.amendment_cash) -
    n(lines.supplier_cash_paid) +
    n(lines.cash_collected_in) -
    n(lines.cash_expenses)
  );
}
