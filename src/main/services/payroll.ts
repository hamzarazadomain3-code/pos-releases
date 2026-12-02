/**
 * Payroll runs (Phase F).
 *
 * A run is one month for one shop. Lifecycle (D92):
 *
 *   draft   — computed, can be recalculated or deleted
 *   locked  — the numbers are frozen; only the owner can unlock it again
 *   posted  — a real expense row exists and advances/commissions are settled;
 *             it can no longer be unlocked or deleted
 *
 * The money maths is the pure `src/shared/payrollMath.ts`; this file only
 * gathers the month's facts (structure, attendance, commissions, advances) and
 * writes the result in ONE transaction.
 */
import { getDb } from '../db';
import { logActivity } from './activity';
import { logError } from '../logger';
import { getSessionUserId } from './auth';
import { createExpense } from './expenses';
import { getPrintSettings } from './printDocs';
import {
  absenceDeduction,
  absentDaysFrom,
  advanceCapacity,
  allocateAdvances,
  computeNet,
  isValidMonth,
  monthDays,
  monthRange,
  normalizeStructureItems,
  round2,
  structureComponents,
} from '../../shared/payrollMath';
import type {
  HrPayrollDetail,
  HrPayrollLine,
  HrPayrollRun,
  HrPayrollStatus,
} from '../../shared/types';

function uid(): number {
  return getSessionUserId() ?? 1;
}

function nowIso(): string {
  return new Date().toISOString();
}

function fail(message: string): { ok: false; message: string } {
  return { ok: false, message };
}

function mapRun(row: Record<string, any>): HrPayrollRun {
  return {
    id: Number(row.id),
    month: String(row.month ?? ''),
    status: (row.status as HrPayrollStatus) || 'draft',
    total_gross: round2(Number(row.total_gross ?? 0)),
    total_net: round2(Number(row.total_net ?? 0)),
    total_advances: round2(Number(row.total_advances ?? 0)),
    total_commission: round2(Number(row.total_commission ?? 0)),
    employee_count: Number(row.employee_count ?? 0),
    created_by: row.created_by === null || row.created_by === undefined ? null : Number(row.created_by),
    created_at: String(row.created_at ?? ''),
    locked_at: row.locked_at ?? null,
    locked_by: row.locked_by === null || row.locked_by === undefined ? null : Number(row.locked_by),
    posted_at: row.posted_at ?? null,
    posted_by: row.posted_by === null || row.posted_by === undefined ? null : Number(row.posted_by),
    expense_id: row.expense_id === null || row.expense_id === undefined ? null : Number(row.expense_id),
    note: row.note ?? null,
  };
}

function mapLine(row: Record<string, any>): HrPayrollLine {
  return {
    id: Number(row.id),
    payroll_run_id: Number(row.payroll_run_id),
    employee_id: Number(row.employee_id),
    employee_code: String(row.employee_code ?? ''),
    employee_name: String(row.employee_name ?? ''),
    basic: round2(Number(row.basic ?? 0)),
    allowances: round2(Number(row.allowances ?? 0)),
    deductions: round2(Number(row.deductions ?? 0)),
    commission: round2(Number(row.commission ?? 0)),
    advance_recovery: round2(Number(row.advance_recovery ?? 0)),
    absence_deduction: round2(Number(row.absence_deduction ?? 0)),
    absent_days: Number(row.absent_days ?? 0),
    net: round2(Number(row.net ?? 0)),
  };
}

export function listRuns(): HrPayrollRun[] {
  const rows = getDb()
    .prepare('SELECT * FROM payroll_runs ORDER BY month DESC, id DESC')
    .all() as unknown as Record<string, any>[];
  return rows.map(mapRun);
}

export function getRun(id: number): HrPayrollDetail | null {
  const db = getDb();
  const row = db.prepare('SELECT * FROM payroll_runs WHERE id = ?').get(id) as
    | Record<string, any>
    | undefined;
  if (!row) return null;
  const lines = db
    .prepare(
      `SELECT * FROM payroll_lines WHERE payroll_run_id = ? ORDER BY employee_code, employee_id`
    )
    .all(id) as unknown as Record<string, any>[];
  return { ...mapRun(row), lines: lines.map(mapLine) };
}

interface EmployeeForPayroll {
  id: number;
  code: string;
  name: string;
  user_id: number | null;
  basic: number;
  allowances: number;
  deductions: number;
}

interface PendingAdvance {
  id: number;
  outstanding: number;
}

function activeEmployees(): EmployeeForPayroll[] {
  // The structure is joined ONCE: its JSON is normalised by the shared maths.
  const rows = getDb()
    .prepare(
      `SELECT e.id, e.code, e.name, e.user_id,
              COALESCE(s.basic, 0) AS basic,
              s.allowances AS allowances, s.deductions AS deductions
         FROM employees e
         LEFT JOIN salary_structures s ON s.id = e.salary_structure_id
        WHERE e.status = 'active'
        ORDER BY e.code, e.id`
    )
    .all() as unknown as Record<string, any>[];
  return rows.map((row) => {
    const basic = round2(Number(row.basic ?? 0));
    const allowanceItems = normalizeStructureItems(row.allowances);
    const deductionItems = normalizeStructureItems(row.deductions);
    return {
      id: Number(row.id),
      code: String(row.code ?? ''),
      name: String(row.name ?? ''),
      user_id: row.user_id === null || row.user_id === undefined ? null : Number(row.user_id),
      basic,
      allowances: structureComponents(allowanceItems, basic),
      deductions: structureComponents(deductionItems, basic),
    };
  });
}

function monthCommission(userId: number | null, month: string): number {
  if (!userId) return 0;
  const { from, to } = monthRange(month);
  // Same calendar rule the Commissions screen uses (`date(created_at)`, D94).
  const row = getDb()
    .prepare(
      `SELECT COALESCE(SUM(commission_amount), 0) AS t
         FROM salesman_commissions
        WHERE salesman_id = ? AND status IN ('pending', 'approved')
          AND date(created_at) >= ? AND date(created_at) <= ?`
    )
    .get(userId, from, to) as { t: number };
  const total = Number(row?.t ?? 0);
  return Number.isFinite(total) ? round2(total) : 0;
}

function monthAbsences(employeeId: number, month: string): number {
  const { from, to } = monthRange(month);
  const rows = getDb()
    .prepare(
      `SELECT status FROM attendance WHERE employee_id = ? AND date >= ? AND date <= ?`
    )
    .all(employeeId, from, to) as Array<{ status: string }>;
  // `absentDaysFrom` is the ONE rule (absent = 1, half = 0.5, leave paid).
  return absentDaysFrom(rows);
}

function outstandingAdvances(employeeId: number): PendingAdvance[] {
  const rows = getDb()
    .prepare(
      `SELECT id, amount, recovered_amount, recovered
         FROM salary_advances
        WHERE employee_id = ? AND recovered = 0
        ORDER BY date, id`
    )
    .all(employeeId) as Array<{
    id: number;
    amount: number;
    recovered_amount: number;
    recovered: number;
  }>;
  return rows
    .map((row) => ({
      id: Number(row.id),
      outstanding: Math.max(0, round2(Number(row.amount ?? 0) - Number(row.recovered_amount ?? 0))),
    }))
    .filter((row) => row.outstanding > 0);
}

/** Delete + rebuild one run's lines from the month's facts. Caller owns the transaction. */
function rebuildLines(runId: number, month: string): {
  totalGross: number;
  totalNet: number;
  totalAdvances: number;
  totalCommission: number;
  count: number;
} {
  const db = getDb();
  const employees = activeEmployees();
  const days = monthDays(month);
  db.prepare('DELETE FROM payroll_lines WHERE payroll_run_id = ?').run(runId);

  let totalGross = 0;
  let totalNet = 0;
  let totalAdvances = 0;
  let totalCommission = 0;

  const insert = db.prepare(
    `INSERT INTO payroll_lines
       (payroll_run_id, employee_id, employee_code, employee_name, basic, allowances, deductions,
        commission, advance_recovery, absence_deduction, absent_days, net)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );

  for (const employee of employees) {
    const commission = monthCommission(employee.user_id, month);
    const absentDays = monthAbsences(employee.id, month);
    const absence = absenceDeduction(employee.basic, days, absentDays);
    const capacity = advanceCapacity({
      basic: employee.basic,
      allowances: employee.allowances,
      commission,
      deductions: employee.deductions,
      absenceDeduction: absence,
    });
    const allocation = allocateAdvances(outstandingAdvances(employee.id), capacity);
    const advanceRecovery = round2(allocation.reduce((sum, a) => sum + a.amount, 0));
    const net = computeNet({
      basic: employee.basic,
      allowances: employee.allowances,
      deductions: employee.deductions,
      commission,
      absenceDeduction: absence,
      advanceRecovery,
    });

    insert.run(
      runId,
      employee.id,
      employee.code,
      employee.name,
      employee.basic,
      employee.allowances,
      employee.deductions,
      commission,
      advanceRecovery,
      absence,
      absentDays,
      net
    );

    totalGross += employee.basic + employee.allowances + commission;
    totalNet += net;
    totalAdvances += advanceRecovery;
    totalCommission += commission;
  }

  return {
    totalGross: round2(totalGross),
    totalNet: round2(totalNet),
    totalAdvances: round2(totalAdvances),
    totalCommission: round2(totalCommission),
    count: employees.length,
  };
}

function writeTotals(runId: number, totals: ReturnType<typeof rebuildLines>): void {
  getDb()
    .prepare(
      `UPDATE payroll_runs
          SET total_gross = ?, total_net = ?, total_advances = ?, total_commission = ?, employee_count = ?
        WHERE id = ?`
    )
    .run(
      totals.totalGross,
      totals.totalNet,
      totals.totalAdvances,
      totals.totalCommission,
      totals.count,
      runId
    );
}

export function createRun(month: string): { ok: boolean; id?: number; message?: string } {
  if (!isValidMonth(month)) return fail('Choose a month (YYYY-MM)');
  const db = getDb();
  const existing = db.prepare('SELECT id FROM payroll_runs WHERE month = ?').get(month) as
    | { id: number }
    | undefined;
  if (existing) return fail(`A payroll run for ${month} already exists (#${existing.id})`);
  if (activeEmployees().length === 0) {
    return fail('There are no active employees — add staff first');
  }

  try {
    db.exec('BEGIN IMMEDIATE');
    const res = db
      .prepare("INSERT INTO payroll_runs (month, status, created_by) VALUES (?, 'draft', ?)")
      .run(month, uid());
    const runId = Number(res.lastInsertRowid);
    const totals = rebuildLines(runId, month);
    writeTotals(runId, totals);
    db.exec('COMMIT');
    logActivity(
      'hr_payroll_created',
      'payroll_run',
      runId,
      `month=${month} employees=${totals.count} net=${totals.totalNet}`,
      uid()
    );
    return { ok: true, id: runId };
  } catch (e) {
    try {
      db.exec('ROLLBACK');
    } catch {
      /* the transaction may already be gone */
    }
    logError('payroll.createRun', e);
    return fail(e instanceof Error ? e.message : String(e));
  }
}

function runStatus(id: number): HrPayrollStatus | null {
  const row = getDb().prepare('SELECT status FROM payroll_runs WHERE id = ?').get(id) as
    | { status: HrPayrollStatus }
    | undefined;
  return row?.status ?? null;
}

export function recalculateRun(id: number): { ok: boolean; message?: string } {
  const db = getDb();
  const row = db.prepare('SELECT month, status FROM payroll_runs WHERE id = ?').get(id) as
    | { month: string; status: HrPayrollStatus }
    | undefined;
  if (!row) return fail('Payroll run not found');
  if (row.status !== 'draft') return fail('Only a draft run can be recalculated');
  try {
    db.exec('BEGIN IMMEDIATE');
    const totals = rebuildLines(id, row.month);
    writeTotals(id, totals);
    db.exec('COMMIT');
    logActivity('hr_payroll_recalculated', 'payroll_run', id, `month=${row.month}`, uid());
    return { ok: true };
  } catch (e) {
    try {
      db.exec('ROLLBACK');
    } catch {
      /* ignored */
    }
    logError('payroll.recalculateRun', e);
    return fail(e instanceof Error ? e.message : String(e));
  }
}

export function lockRun(id: number): { ok: boolean; message?: string } {
  const db = getDb();
  const row = db.prepare('SELECT status FROM payroll_runs WHERE id = ?').get(id) as
    | { status: HrPayrollStatus }
    | undefined;
  if (!row) return fail('Payroll run not found');
  if (row.status !== 'draft') return fail('Only a draft run can be locked');
  const at = nowIso();
  const res = db
    .prepare("UPDATE payroll_runs SET status = 'locked', locked_at = ?, locked_by = ? WHERE id = ? AND status = 'draft'")
    .run(at, uid(), id);
  if (Number(res.changes) === 0) return fail('The run changed while you were looking at it — reload');
  logActivity('hr_payroll_locked', 'payroll_run', id, '', uid());
  return { ok: true };
}

export function unlockRun(id: number): { ok: boolean; message?: string } {
  const db = getDb();
  const row = db.prepare('SELECT status FROM payroll_runs WHERE id = ?').get(id) as
    | { status: HrPayrollStatus }
    | undefined;
  if (!row) return fail('Payroll run not found');
  if (row.status === 'posted') {
    return fail('A posted run cannot be unlocked — it already created an expense');
  }
  if (row.status !== 'locked') return fail('Only a locked run can be unlocked');
  db.prepare(
    "UPDATE payroll_runs SET status = 'draft', locked_at = NULL, locked_by = NULL WHERE id = ? AND status = 'locked'"
  ).run(id);
  logActivity('hr_payroll_unlocked', 'payroll_run', id, '', uid());
  return { ok: true };
}

export function postRun(id: number): { ok: boolean; message?: string } {
  const db = getDb();
  const run = db.prepare('SELECT * FROM payroll_runs WHERE id = ?').get(id) as
    | Record<string, any>
    | undefined;
  if (!run) return fail('Payroll run not found');
  if (run.status !== 'locked') return fail('Only a locked run can be posted');
  if (run.expense_id) return fail('This run was already posted');

  const lines = db
    .prepare('SELECT * FROM payroll_lines WHERE payroll_run_id = ? ORDER BY employee_code, employee_id')
    .all(id) as unknown as Record<string, any>[];

  try {
    db.exec('BEGIN IMMEDIATE');

    // 1) The expense. The category is seeded by migration 100; create it here
    //    too so a hand-made database still posts.
    let category = db.prepare("SELECT id FROM expense_categories WHERE name = 'Salaries'").get() as
      | { id: number }
      | undefined;
    if (!category) {
      const res = db
        .prepare("INSERT INTO expense_categories (name, description, color) VALUES ('Salaries', 'Monthly payroll runs', '#2563EB')")
        .run();
      category = { id: Number(res.lastInsertRowid) };
    }
    const expense = createExpense({
      category_id: category.id,
      user_id: uid(),
      title: `Payroll ${run.month}`,
      description: `Payroll run #${id} — ${lines.length} employee(s)`,
      amount: round2(Number(run.total_net ?? 0)),
      expense_date: monthRange(String(run.month)).to,
    });
    if (!expense.ok || !expense.id) {
      throw new Error(expense.message || 'The salary expense could not be created');
    }

    // 2) Settle advances, oldest first. The locked line is the source of the
    //    amount: if an advance was deleted after locking, posting must refuse
    //    rather than silently pay less than the payslip says.
    const updateAdvance = db.prepare(
      `UPDATE salary_advances
          SET recovered_amount = recovered_amount + ?,
              recovered = CASE WHEN recovered_amount + ? >= amount - 0.005 THEN 1 ELSE 0 END,
              payroll_run_id = ?
        WHERE id = ?`
    );
    const selectAdvance = db.prepare(
      `SELECT id, amount, recovered_amount FROM salary_advances
        WHERE employee_id = ? AND recovered = 0 ORDER BY date, id`
    );
    const markCommissionPaid = db.prepare(
      `UPDATE salesman_commissions
          SET status = 'paid', paid_at = ?, paid_by = ?
        WHERE salesman_id = ? AND status IN ('pending', 'approved')
          AND date(created_at) >= ? AND date(created_at) <= ?`
    );
    const { from, to } = monthRange(String(run.month));

    for (const line of lines) {
      const employeeId = Number(line.employee_id);
      const recovery = round2(Number(line.advance_recovery ?? 0));
      if (recovery > 0) {
        const rows = selectAdvance.all(employeeId) as Array<{
          id: number;
          amount: number;
          recovered_amount: number;
        }>;
        const pending = rows.map((row) => ({
          id: Number(row.id),
          outstanding: Math.max(0, round2(Number(row.amount ?? 0) - Number(row.recovered_amount ?? 0))),
        }));
        const available = round2(pending.reduce((sum, row) => sum + row.outstanding, 0));
        if (available + 0.005 < recovery) {
          throw new Error(
            `An advance changed after the run was locked (${line.employee_name}) — unlock it and recalculate first`
          );
        }
        let left = recovery;
        for (const advance of pending) {
          if (left <= 0) break;
          const take = round2(Math.min(left, advance.outstanding));
          if (take <= 0) continue;
          updateAdvance.run(take, take, id, advance.id);
          left = round2(left - take);
        }
      }
      if (Number(line.commission ?? 0) > 0) {
        // The line does not carry the login; the commission rows are keyed by it.
        const employee = db
          .prepare('SELECT user_id FROM employees WHERE id = ?')
          .get(employeeId) as { user_id: number | null } | undefined;
        if (employee?.user_id) {
          markCommissionPaid.run(nowIso(), uid(), employee.user_id, from, to);
        }
      }
    }

    // 3) The run itself.
    db.prepare(
      `UPDATE payroll_runs
          SET status = 'posted', posted_at = ?, posted_by = ?, expense_id = ?
        WHERE id = ? AND status = 'locked'`
    ).run(nowIso(), uid(), expense.id, id);

    db.exec('COMMIT');
    logActivity(
      'hr_payroll_posted',
      'payroll_run',
      id,
      `month=${run.month} expense=${expense.id} net=${run.total_net}`,
      uid()
    );
    return { ok: true };
  } catch (e) {
    try {
      db.exec('ROLLBACK');
    } catch {
      /* ignored */
    }
    logError('payroll.postRun', e);
    return fail(e instanceof Error ? e.message : String(e));
  }
}

export function deleteRun(id: number): { ok: boolean; message?: string } {
  const db = getDb();
  const status = runStatus(id);
  if (!status) return fail('Payroll run not found');
  if (status !== 'draft') return fail('Only a draft run can be deleted');
  try {
    db.exec('BEGIN IMMEDIATE');
    db.prepare('DELETE FROM payroll_lines WHERE payroll_run_id = ?').run(id);
    db.prepare('DELETE FROM payroll_runs WHERE id = ?').run(id);
    db.exec('COMMIT');
    logActivity('hr_payroll_deleted', 'payroll_run', id, '', uid());
    return { ok: true };
  } catch (e) {
    try {
      db.exec('ROLLBACK');
    } catch {
      /* ignored */
    }
    logError('payroll.deleteRun', e);
    return fail(e instanceof Error ? e.message : String(e));
  }
}

// ── Payslip data + HTML ─────────────────────────────────────────────────────

export type PayslipPaper = 'a4' | 'thermal80';

export interface PayslipData {
  line: HrPayrollLine;
  run: HrPayrollRun;
  employee: {
    id: number;
    code: string;
    name: string;
    role: string;
    hire_date: string | null;
  };
  structure_name: string | null;
}

export function getPayslipData(lineId: number): PayslipData | null {
  const db = getDb();
  const row = db
    .prepare(
      `SELECT pl.id, pl.payroll_run_id, pl.employee_id, pl.employee_code, pl.employee_name,
              pl.basic, pl.allowances, pl.deductions, pl.commission, pl.advance_recovery,
              pl.absence_deduction, pl.absent_days, pl.net,
              pr.month, pr.status, pr.expense_id, pr.created_at AS run_created_at,
              pr.total_gross, pr.total_net, pr.total_advances, pr.total_commission,
              pr.employee_count, pr.created_by, pr.locked_at, pr.locked_by, pr.posted_at, pr.posted_by
         FROM payroll_lines pl
         JOIN payroll_runs pr ON pr.id = pl.payroll_run_id
        WHERE pl.id = ?`
    )
    .get(lineId) as Record<string, any> | undefined;
  if (!row) return null;
  const employee = db
    .prepare(
      `SELECT e.id, e.code, e.name, e.role, e.hire_date, s.name AS structure_name
         FROM employees e LEFT JOIN salary_structures s ON s.id = e.salary_structure_id
        WHERE e.id = ?`
    )
    .get(Number(row.employee_id)) as Record<string, any> | undefined;
  return {
    line: mapLine(row),
    run: mapRun({ ...row, id: row.payroll_run_id, created_at: row.run_created_at }),
    employee: {
      id: Number(employee?.id ?? row.employee_id),
      code: String(employee?.code ?? row.employee_code ?? ''),
      name: String(employee?.name ?? row.employee_name ?? ''),
      role: String(employee?.role ?? 'staff'),
      hire_date: employee?.hire_date ?? null,
    },
    structure_name: employee?.structure_name ?? null,
  };
}

function esc(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function money(n: number, dp: number, symbol: string): string {
  const value = Number.isFinite(n) ? n : 0;
  return `${symbol} ${value.toLocaleString('en-PK', {
    minimumFractionDigits: dp,
    maximumFractionDigits: dp,
  })}`;
}

/**
 * The payslip HTML. Kept here (not in the renderer) because the print engine
 * is the only place that can print in Electron. English is used on the paper
 * like every other printed document; the preview toolbar follows the shop's
 * language (D97).
 */
export function buildPayslipHtml(data: PayslipData, paper: PayslipPaper = 'a4'): string {
  const settings = getPrintSettings() as Record<string, string>;
  const symbol = settings.currency_symbol || 'Rs';
  const dp = Math.max(0, Math.min(3, Number(settings.decimal_places ?? 2) || 0));
  const thermal = paper === 'thermal80';
  const m = (n: number) => money(round2(n), dp, symbol);
  const line = data.line;

  const rows: string[] = [];
  rows.push(`<tr><td>Basic pay</td><td class="num">${esc(m(line.basic))}</td></tr>`);
  if (line.allowances) rows.push(`<tr><td>Allowances</td><td class="num">${esc(m(line.allowances))}</td></tr>`);
  if (line.commission) rows.push(`<tr><td>Commission</td><td class="num">${esc(m(line.commission))}</td></tr>`);
  if (line.deductions) rows.push(`<tr><td>Deductions</td><td class="num">−${esc(m(line.deductions))}</td></tr>`);
  if (line.absence_deduction) {
    rows.push(
      `<tr><td>Absence (${esc(line.absent_days)} day${line.absent_days === 1 ? '' : 's'})</td><td class="num">−${esc(
        m(line.absence_deduction)
      )}</td></tr>`
    );
  }
  if (line.advance_recovery) {
    rows.push(`<tr><td>Salary advance recovered</td><td class="num">−${esc(m(line.advance_recovery))}</td></tr>`);
  }

  return `<!DOCTYPE html>
<html><head><meta charset="utf-8"><title>Payslip</title><style>
  * { box-sizing: border-box; }
  body {
    margin: 0; padding: ${thermal ? '2mm' : '12mm 14mm'};
    font-family: Arial, Tahoma, sans-serif; color: #111;
    font-size: ${thermal ? '10px' : '12px'}; line-height: 1.4;
  }
  .shop { font-size: ${thermal ? '14px' : '20px'}; font-weight: 800; }
  .muted { color: #555; font-size: ${thermal ? '9px' : '11px'}; }
  h1 { font-size: ${thermal ? '12px' : '15px'}; letter-spacing: 1px; margin: ${thermal ? '6px 0 2px' : '18px 0 6px'}; text-transform: uppercase; }
  .meta { display: flex; justify-content: space-between; gap: 8px; margin: 1px 0; }
  table { width: 100%; border-collapse: collapse; margin-top: ${thermal ? '6px' : '14px'}; }
  th, td { border-bottom: 1px solid #d1d5db; padding: ${thermal ? '3px 2px' : '7px 6px'}; text-align: left; }
  th { background: #f3f4f6; font-size: ${thermal ? '8px' : '10px'}; text-transform: uppercase; letter-spacing: .5px; }
  td.num, th.num { text-align: right; white-space: nowrap; }
  table.total { margin-top: ${thermal ? '4px' : '8px'}; }
  table.total td { border: none; border-top: 2px solid #111; font-weight: 800; font-size: ${thermal ? '12px' : '15px'}; }
  .foot { margin-top: ${thermal ? '8px' : '20px'}; text-align: center; color: #555; font-size: ${thermal ? '8px' : '10px'}; }
</style></head><body>
  <div class="shop">${esc(settings.shop_name || 'Rokar POS')}</div>
  ${settings.shop_address ? `<div class="muted">${esc(settings.shop_address)}</div>` : ''}
  ${settings.shop_phone ? `<div class="muted">${esc(settings.shop_phone)}</div>` : ''}
  <h1>Payslip — ${esc(data.run.month)}</h1>
  <div class="meta"><span>${esc(data.employee.name)}</span><span>${esc(data.employee.code)}</span></div>
  <div class="meta muted"><span>${esc(data.employee.role)}${data.structure_name ? ` · ${esc(data.structure_name)}` : ''}</span><span>${
    data.employee.hire_date ? `Hired ${esc(data.employee.hire_date)}` : ''
  }</span></div>

  <table>
    <thead><tr><th>Earnings and deductions</th><th class="num">Amount</th></tr></thead>
    <tbody>${rows.join('')}</tbody>
  </table>
  <table class="total"><tbody><tr><td>NET PAY</td><td class="num">${esc(m(line.net))}</td></tr></tbody></table>

  <div class="foot">Run #${esc(data.run.id)} · ${esc(data.run.status)} · Generated by Rokar POS</div>
</body></html>`;
}
