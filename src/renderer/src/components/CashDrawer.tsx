import { useEffect, useState, useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import type {
  CashDrawerBreakdown,
  CashDrawerSession,
  ExpenseCategoryRow,
  ExpenseRow,
  ShiftRow,
  UserRow,
} from '../../../shared/types';
import { expectedDrawerCash } from '../../../shared/cashDrawer';
import { formatDateTimeAdmin, formatTimeAdmin } from '../utils/dateUtils';
import { formatMoney, getCurrencySymbol } from '../utils/currency';
import { Modal } from './Modal';
import { KeyboardInput } from './KeyboardInput';

interface Props {
  shift: ShiftRow;
  onClose: () => void;
}

export default function CashDrawer({ shift, onClose }: Props) {
  const { t } = useTranslation();
  const [session, setSession] = useState<CashDrawerSession | null>(null);
  const [breakdown, setBreakdown] = useState<CashDrawerBreakdown | null>(null);
  const [openingCash, setOpeningCash] = useState(String(shift.start_cash ?? 0));
  const [closingCash, setClosingCash] = useState('');
  const [notes, setNotes] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [now, setNow] = useState(new Date());
  const [confirmClose, setConfirmClose] = useState(false);
  const [user, setUser] = useState<UserRow | null>(null);
  const [expenses, setExpenses] = useState<ExpenseRow[]>([]);
  const [categories, setCategories] = useState<ExpenseCategoryRow[]>([]);
  const [expenseFormOpen, setExpenseFormOpen] = useState(false);
  const [expenseCategoryId, setExpenseCategoryId] = useState<number | ''>('');
  const [expenseTitle, setExpenseTitle] = useState('');
  const [expenseAmount, setExpenseAmount] = useState('');
  const [expenseNote, setExpenseNote] = useState('');
  const [expenseBusy, setExpenseBusy] = useState(false);
  const [expenseError, setExpenseError] = useState<string | null>(null);
  const [editExpenseId, setEditExpenseId] = useState<number | null>(null);

  const load = useCallback(async () => {
    try {
      const s = await window.api.cashDrawer.getCurrent(shift.id);
      setSession(s);
      if (!s) {
        setBreakdown(null);
        setExpenses([]);
        return;
      }
      const [b, cats, exps] = await Promise.all([
        window.api.cashDrawer.getBreakdown(shift.id),
        window.api.expenses.categories(),
        window.api.expenses.list({ shift_id: shift.id, status: 'active' }),
      ]);
      setBreakdown(b);
      setCategories(cats);
      setExpenses(exps);
    } catch (e) {
      setNotice(e instanceof Error ? e.message : String(e));
    }
  }, [shift.id]);

  useEffect(() => { load(); }, [load]);

  useEffect(() => {
    window.api.auth.currentUser().then(setUser).catch(() => undefined);
  }, []);

  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(timer);
  }, []);

  const handleOpen = async () => {
    setBusy(true);
    setNotice(null);
    try {
      await window.api.cashDrawer.open(shift.id, Number(openingCash) || 0);
      await load();
    } catch (e) {
      setNotice(e instanceof Error ? e.message : String(e));
    }
    setBusy(false);
  };

  const handleClose = async () => {
    setBusy(true);
    setNotice(null);
    try {
      await window.api.cashDrawer.close(shift.id, Number(closingCash) || 0, notes.trim() || undefined);
      onClose();
    } catch (e) {
      setNotice(e instanceof Error ? e.message : String(e));
    }
    setBusy(false);
  };

  const expectedBalance = session && breakdown
    ? expectedDrawerCash(Number(session.opening_cash) || 0, breakdown)
    : 0;
  const countedCash = Number(closingCash);
  const hasCountedCash = closingCash.trim() !== '' && Number.isFinite(countedCash);
  const variance = countedCash - expectedBalance;

  const handlePrintSummary = () => {
    if (!session || !breakdown) return;
    const actualCash = Number(closingCash) || 0;
    const amendmentCash = Number(breakdown.amendment_cash) || 0;
    const cashIn = (Number(breakdown.cash_collected_in) || 0) + Math.max(0, amendmentCash);
    const cashOut = (Number(breakdown.supplier_cash_paid) || 0) + Math.max(0, -amendmentCash);
    const otherPayments =
      (Number(breakdown.cheque_sales) || 0) +
      (Number(breakdown.easypaisa_sales) || 0) +
      (Number(breakdown.jazzcash_sales) || 0);
    window.api.printing.printDrawerSummary({
      opening_cash: session.opening_cash,
      closing_cash: actualCash,
      cash_sales: breakdown.cash_sales,
      card_sales: breakdown.card_sales,
      udhaar_sales: breakdown.udhaar_sales,
      other_payments: otherPayments,
      cash_refunds: breakdown.refunds,
      cash_in: cashIn,
      cash_out: cashOut,
      cash_expenses: breakdown.cash_expenses,
      expected_cash: expectedBalance,
      actual_cash: actualCash,
      variance: actualCash - expectedBalance,
      opened_at: formatDateTimeAdmin(session.opening_time),
      closed_at: formatDateTimeAdmin(new Date().toISOString()),
      cashier: user?.username ?? session.opened_by_name ?? '—',
      notes: notes.trim() || undefined,
    }).then((r) => {
      if (r && r.ok === false) setNotice(r.message);
    }).catch(() => setNotice(t('cashDrawer.printFailed')));
  };

  const totalReceived = breakdown
    ? breakdown.cash_sales + breakdown.card_sales + breakdown.cheque_sales +
      breakdown.easypaisa_sales + breakdown.jazzcash_sales + breakdown.udhaar_sales
    : 0;

  const resetExpenseForm = () => {
    setExpenseFormOpen(false);
    setEditExpenseId(null);
    setExpenseCategoryId('');
    setExpenseTitle('');
    setExpenseAmount('');
    setExpenseNote('');
    setExpenseError(null);
  };

  const openExpenseForm = () => {
    if (categories.length === 0) return;
    setExpenseCategoryId(categories[0].id);
    setExpenseFormOpen(true);
    setExpenseError(null);
  };

  const openEditExpense = (expense: ExpenseRow) => {
    setEditExpenseId(expense.id);
    setExpenseCategoryId(expense.category_id);
    setExpenseTitle(expense.title);
    setExpenseAmount(String(expense.amount));
    setExpenseNote(expense.description || '');
    setExpenseFormOpen(true);
    setExpenseError(null);
  };

  const saveExpense = async () => {
    if (!expenseCategoryId || !expenseTitle.trim()) {
      setExpenseError(t('cashDrawer.expenseRequired'));
      return;
    }
    const amount = Number(expenseAmount);
    if (!Number.isFinite(amount) || amount <= 0) {
      setExpenseError(t('cashDrawer.expenseAmountInvalid'));
      return;
    }
    setExpenseBusy(true);
    setExpenseError(null);
    try {
      let result;
      if (editExpenseId) {
        result = await window.api.expenses.update(editExpenseId, {
          category_id: Number(expenseCategoryId),
          title: expenseTitle.trim(),
          description: expenseNote.trim() || undefined,
          amount,
        });
      } else {
        result = await window.api.expenses.create({
          category_id: Number(expenseCategoryId),
          title: expenseTitle.trim(),
          description: expenseNote.trim() || undefined,
          amount,
          shift_id: shift.id,
          is_recurring: false,
        });
      }
      if (!result.ok) {
        setExpenseError(result.message || t('cashDrawer.saveFailed'));
        return;
      }
      resetExpenseForm();
      await load();
      setNotice(editExpenseId ? t('cashDrawer.expenseUpdated') : t('cashDrawer.expenseAdded'));
    } catch (e) {
      setExpenseError(e instanceof Error ? e.message : t('cashDrawer.saveFailed'));
    } finally {
      setExpenseBusy(false);
    }
  };

  const canVoidExpense = (expense: ExpenseRow): boolean => {
    if (!user) return false;
    return user.role !== 'cashier' || expense.user_id === user.id;
  };

  const handleVoidExpense = async (expense: ExpenseRow) => {
    const message = t('cashDrawer.voidConfirm', { amount: formatMoney(expense.amount) });
    if (!window.confirm(message)) return;
    setNotice(null);
    try {
      const result = await window.api.expenses.void(expense.id, t('cashDrawer.voidReason'));
      if (!result.ok) {
        setNotice(result.message || t('cashDrawer.voidFailed'));
        return;
      }
      await load();
      setNotice(t('cashDrawer.expenseVoided'));
    } catch (e) {
      setNotice(e instanceof Error ? e.message : t('cashDrawer.voidFailed'));
    }
  };

  return (
    <Modal onClose={onClose} title={t('cashDrawer.title')} className="cash-drawer-modal" label={t('cashDrawer.label')}>
      {notice && <div className="notice" onClick={() => setNotice(null)}>{notice}</div>}

      {!session ? (
        <div className="cash-drawer-body">
          <div className="cash-drawer-section">
            <div className="section-title">{t('cashDrawer.openTitle')}</div>
            <p className="muted small">
              {t('cashDrawer.shiftLine', { id: shift.id, user: shift.username })}
            </p>
            <div className="cash-drawer-grid">
              <div className="cash-drawer-stat">
                <span className="stat-label">{t('cashDrawer.openingTime')}</span>
                <span className="stat-value">{formatTimeAdmin(now.toISOString())}</span>
              </div>
              <div className="cash-drawer-stat">
                <span className="stat-label">{t('cashDrawer.status')}</span>
                <span className="stat-value text-warn">{t('cashDrawer.notOpened')}</span>
              </div>
            </div>
            <label className="field" style={{ marginTop: 12 }}>
              <span>{t('cashDrawer.openingCash', { currency: getCurrencySymbol() })}</span>
              <KeyboardInput
                type="text"
                decimals
                value={openingCash}
                onChange={(e) => setOpeningCash(e.target.value)}
              />
            </label>
          </div>
          <div className="cash-drawer-actions">
            <button className="btn btn-primary" disabled={busy} onClick={handleOpen}>
              {busy ? t('cashDrawer.opening') : t('cashDrawer.openDrawer')}
            </button>
            <button className="btn" onClick={onClose}>{t('cashDrawer.cancel')}</button>
          </div>
        </div>
      ) : (
        <div className="cash-drawer-body">
          <div className="cash-drawer-section">
            <div className="section-title">{t('cashDrawer.drawerStatus')}</div>
            <div className="cash-drawer-grid">
              <div className="cash-drawer-stat">
                <span className="stat-label">{t('cashDrawer.openingTime')}</span>
                <span className="stat-value">{formatDateTimeAdmin(session.opening_time)}</span>
              </div>
              <div className="cash-drawer-stat">
                <span className="stat-label">{t('cashDrawer.openingCash', { currency: getCurrencySymbol() })}</span>
                <span className="stat-value">{formatMoney(session.opening_cash)}</span>
              </div>
              <div className="cash-drawer-stat">
                <span className="stat-label">{t('cashDrawer.openedBy')}</span>
                <span className="stat-value">{session.opened_by_name ?? '—'}</span>
              </div>
              <div className="cash-drawer-stat">
                <span className="stat-label">{t('cashDrawer.currentTime')}</span>
                <span className="stat-value">{formatTimeAdmin(now.toISOString())}</span>
              </div>
              <div className="cash-drawer-stat">
                <span className="stat-label">{t('cashDrawer.status')}</span>
                <span className="stat-value text-ok">{t('cashDrawer.opened')}</span>
              </div>
              <div className="cash-drawer-stat">
                <span className="stat-label">{t('cashDrawer.expectedBalance')}</span>
                <span className="stat-value">{formatMoney(expectedBalance)}</span>
              </div>
            </div>
          </div>

          {breakdown && (
            <div className="cash-drawer-section">
              <div className="section-title">{t('cashDrawer.sessionInfo')}</div>
              <div className="cash-drawer-grid">
                <div className="cash-drawer-stat">
                  <span className="stat-label">{t('cashDrawer.totalReceived')}</span>
                  <span className="stat-value">{formatMoney(totalReceived)}</span>
                </div>
                <div className="cash-drawer-stat">
                  <span className="stat-label">{t('cashDrawer.bills')}</span>
                  <span className="stat-value">{breakdown.total_bills}</span>
                </div>
                <div className="cash-drawer-stat">
                  <span className="stat-label">{t('cashDrawer.averageBill')}</span>
                  <span className="stat-value">{formatMoney(breakdown.average_bill)}</span>
                </div>
              </div>
              <div style={{ marginTop: 12 }}>
                <button className="btn btn-sm" onClick={handlePrintSummary}>{t('cashDrawer.printSummary')}</button>
              </div>
            </div>
          )}

          {breakdown && (
            <div className="cash-drawer-section">
              <div className="section-title">{t('cashDrawer.paymentBreakdown')}</div>
              <div className="cash-drawer-breakdown">
                <div className="breakdown-row">
                  <span>{t('cashDrawer.cashSales')}</span>
                  <span className="num">{formatMoney(breakdown.cash_sales)}</span>
                </div>
                <div className="breakdown-row">
                  <span>{t('cashDrawer.cardSales')}</span>
                  <span className="num">{formatMoney(breakdown.card_sales)}</span>
                </div>
                <div className="breakdown-row">
                  <span>{t('cashDrawer.cheques')}</span>
                  <span className="num">{formatMoney(breakdown.cheque_sales)}</span>
                </div>
                <div className="breakdown-row">
                  <span>{t('cashDrawer.easypaisa')}</span>
                  <span className="num">{formatMoney(breakdown.easypaisa_sales)}</span>
                </div>
                <div className="breakdown-row">
                  <span>{t('cashDrawer.jazzcash')}</span>
                  <span className="num">{formatMoney(breakdown.jazzcash_sales)}</span>
                </div>
                <div className="breakdown-row">
                  <span>{t('cashDrawer.udhaar')}</span>
                  <span className="num">{formatMoney(breakdown.udhaar_sales)}</span>
                </div>
                {Number(breakdown.cash_collected_in) > 0 && (
                  <div className="breakdown-row">
                    <span>{t('cashDrawer.cashIn')}</span>
                    <span className="num text-ok">+{formatMoney(breakdown.cash_collected_in)}</span>
                  </div>
                )}
                {Number(breakdown.supplier_cash_paid) > 0 && (
                  <div className="breakdown-row">
                    <span>{t('cashDrawer.supplierPayments')}</span>
                    <span className="num text-warn">-{formatMoney(breakdown.supplier_cash_paid)}</span>
                  </div>
                )}
                {Number(breakdown.amendment_cash) !== 0 && (
                  <div className="breakdown-row">
                    <span>{t('cashDrawer.amendments')}</span>
                    <span className={`num ${Number(breakdown.amendment_cash) >= 0 ? 'text-ok' : 'text-warn'}`}>
                      {Number(breakdown.amendment_cash) >= 0 ? '+' : '-'}
                      {formatMoney(Math.abs(Number(breakdown.amendment_cash)))}
                    </span>
                  </div>
                )}
                <div className="breakdown-row total">
                  <span>{t('cashDrawer.refunds')}</span>
                  <span className="num text-warn">-{formatMoney(breakdown.refunds)}</span>
                </div>
                <div className="breakdown-row">
                  <span>{t('cashDrawer.cashExpenses')}</span>
                  <span className="num text-warn">-{formatMoney(breakdown.cash_expenses)}</span>
                </div>
              </div>
            </div>
          )}

          {breakdown && (
            <div className="cash-drawer-section">
              <div className="cash-drawer-section-head">
                <div className="section-title">{t('cashDrawer.expensesTitle')}</div>
                <button
                  className="btn btn-sm"
                  onClick={openExpenseForm}
                  disabled={expenseFormOpen || categories.length === 0}
                >
                  + {t('cashDrawer.addExpense')}
                </button>
              </div>

              {expenseError && <div className="notice">{expenseError}</div>}

              {expenseFormOpen && (
                <div className="cash-drawer-expense-form">
                  <div className="form-row">
                    <label className="field">
                      <span>{t('cashDrawer.category')}</span>
                      <select
                        value={expenseCategoryId}
                        onChange={(e) => setExpenseCategoryId(e.target.value ? Number(e.target.value) : '')}
                      >
                        {categories.map((category) => (
                          <option key={category.id} value={category.id}>{category.name}</option>
                        ))}
                      </select>
                    </label>
                    <label className="field">
                      <span>{t('cashDrawer.amount', { currency: getCurrencySymbol() })}</span>
                      <KeyboardInput
                        type="text"
                        decimals
                        value={expenseAmount}
                        onChange={(e) => setExpenseAmount(e.target.value)}
                        placeholder="0.00"
                      />
                    </label>
                  </div>
                  <label className="field">
                    <span>{t('cashDrawer.expenseTitle')}</span>
                    <input
                      type="text"
                      value={expenseTitle}
                      onChange={(e) => setExpenseTitle(e.target.value)}
                      placeholder={t('cashDrawer.expenseTitle')}
                    />
                  </label>
                  <label className="field">
                    <span>{t('cashDrawer.note')}</span>
                    <input
                      type="text"
                      value={expenseNote}
                      onChange={(e) => setExpenseNote(e.target.value)}
                      placeholder={t('cashDrawer.note')}
                    />
                  </label>
                  <div className="cash-drawer-expense-form-actions">
                    <button className="btn btn-sm btn-primary" onClick={saveExpense} disabled={expenseBusy}>
                      {expenseBusy ? t('cashDrawer.saving') : t('cashDrawer.save')}
                    </button>
                    <button className="btn btn-sm" onClick={resetExpenseForm} disabled={expenseBusy}>
                      {t('cashDrawer.cancel')}
                    </button>
                  </div>
                </div>
              )}

              {categories.length === 0 && (
                <p className="muted small">{t('cashDrawer.noCategories')}</p>
              )}

              {expenses.length === 0 ? (
                <p className="muted small">{t('cashDrawer.noExpenses')}</p>
              ) : (
                <div className="cash-drawer-expense-list">
                  {expenses.map((expense) => (
                    <div className="cash-drawer-expense-row" key={expense.id}>
                      <div className="cash-drawer-expense-main">
                        <span className="cash-drawer-expense-title">{expense.title}</span>
                        <span className="cash-drawer-expense-meta">
                          {expense.category_name || '—'}
                          {' · '}
                          {expense.username || '—'}
                          {expense.created_at ? ` · ${formatTimeAdmin(expense.created_at)}` : ''}
                        </span>
                      </div>
                      <span className="cash-drawer-expense-amount">{formatMoney(expense.amount)}</span>
                      {editExpenseId !== expense.id && (
                        <>
                          <button
                            className="btn btn-sm cash-drawer-edit"
                            onClick={() => openEditExpense(expense)}
                            title={t('cashDrawer.editExpense')}
                            aria-label={t('cashDrawer.editExpense')}
                          >
                            ✎
                          </button>
                          {canVoidExpense(expense) && (
                            <button
                              className="btn btn-sm btn-danger cash-drawer-void"
                              onClick={() => handleVoidExpense(expense)}
                              title={t('cashDrawer.voidExpense')}
                              aria-label={t('cashDrawer.voidExpense')}
                            >
                              −
                            </button>
                          )}
                        </>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {!confirmClose ? (
            <div className="cash-drawer-section">
              <div className="section-title">{t('cashDrawer.closeTitle')}</div>
              <label className="field">
                <span>{t('cashDrawer.countedCash', { currency: getCurrencySymbol() })}</span>
                <KeyboardInput
                  type="text"
                  decimals
                  value={closingCash}
                  onChange={(e) => setClosingCash(e.target.value)}
                  placeholder={t('cashDrawer.countedPlaceholder')}
                />
              </label>
              <label className="field">
                <span>{t('cashDrawer.notes')}</span>
                <textarea
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder={t('cashDrawer.notesPlaceholder')}
                  rows={2}
                />
              </label>
              {hasCountedCash && (
                <div className="cash-drawer-variance">
                  <span>{t('cashDrawer.variance')}:</span>
                  <span className={
                    variance === 0 ? 'text-ok' :
                    variance > 0 ? 'text-ok' : 'text-warn'
                  }>
                    {formatMoney(variance)}
                    {variance === 0
                      ? ` (${t('cashDrawer.exact')})`
                      : variance > 0
                        ? ` (${t('cashDrawer.over')})`
                        : ` (${t('cashDrawer.short')})`}
                  </span>
                </div>
              )}
            </div>
          ) : (
            <div className="cash-drawer-section">
              <div className="confirm-box">
                <p>{t('cashDrawer.confirmCloseQuestion')}</p>
                <p className="muted small">{t('cashDrawer.confirmCloseHint')}</p>
              </div>
            </div>
          )}

          <div className="cash-drawer-actions">
            {!confirmClose ? (
              <>
                <button
                  className="btn btn-danger"
                  disabled={busy || !hasCountedCash}
                  onClick={() => setConfirmClose(true)}
                >
                  {t('cashDrawer.closeDrawer')}
                </button>
                <button className="btn" onClick={onClose}>{t('cashDrawer.cancel')}</button>
              </>
            ) : (
              <>
                <button className="btn btn-danger" disabled={busy} onClick={handleClose}>
                  {busy ? t('cashDrawer.closing') : t('cashDrawer.confirmClose')}
                </button>
                <button className="btn" onClick={() => setConfirmClose(false)}>{t('cashDrawer.back')}</button>
              </>
            )}
          </div>
        </div>
      )}
    </Modal>
  );
}
