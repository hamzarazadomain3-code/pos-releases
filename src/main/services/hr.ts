/**
 * HR-Lite — staff, salary structures, attendance and advances (Phase F).
 *
 * The payroll RUN engine lives in `payroll.ts`; this module owns everything
 * that describes a person. Rules worth knowing (docs/DECISIONS.md):
 *
 *  - An employee is never deleted. `status` becomes `terminated`, so payroll
 *    history and attendance keep a name to point at (D100).
 *  - `employees.user_id` is optional and UNIQUE: an employee may have a login,
 *    and one login may back at most one employee (that is how commissions and
 *    shift attendance find the person).
 *  - A salary structure is a name + basic pay + two lists of entries. Each
 *    entry is `{ label, amount, type }`; `type: 'percent'` is a percentage of
 *    BASIC. Entries are normalised by the pure payroll maths (D91).
 *  - Attendance is one row per employee per day (`UNIQUE(employee_id, date)`).
 *    Opening/closing a shift fills the times in automatically, but a MANUAL
 *    status always wins — the hook never flips an `absent` day to `present`
 *    (D96).
 */
import { getDb } from '../db';
import { logActivity } from './activity';
import { logError } from '../logger';
import { getAdminSetting } from './admin';
import { isValidIsoDate, normalizeStructureItems, round2 } from '../../shared/payrollMath';
import type {
  HrAdvanceInput,
  HrAdvanceRow,
  HrAttendanceInput,
  HrAttendanceRow,
  HrAttendanceStatus,
  HrEmployee,
  HrEmployeeInput,
  HrEmployeeStatus,
  HrSalaryStructure,
  HrStructureInput,
} from '../../shared/types';
import { getSessionUserId } from './auth';

const EMPLOYEE_STATUSES: HrEmployeeStatus[] = ['active', 'terminated', 'on_leave'];
const ATTENDANCE_STATUSES: HrAttendanceStatus[] = ['present', 'absent', 'leave', 'half'];
const CODE_RE = /^[A-Za-z0-9_-]{1,20}$/;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

function uid(): number {
  return getSessionUserId() ?? 1;
}

function str(value: unknown, max: number): string {
  return String(value ?? '').trim().slice(0, max);
}

function nullable(value: unknown, max: number): string | null {
  const s = str(value, max);
  return s || null;
}

function fail(message: string): { ok: false; message: string } {
  return { ok: false, message };
}

function isUniqueError(e: unknown): boolean {
  return /UNIQUE constraint failed/i.test(e instanceof Error ? e.message : String(e));
}

// ── Employees ───────────────────────────────────────────────────────────────

function mapEmployee(row: Record<string, any>): HrEmployee {
  return {
    id: Number(row.id),
    user_id: row.user_id === null || row.user_id === undefined ? null : Number(row.user_id),
    username: row.username ?? null,
    code: String(row.code ?? ''),
    name: String(row.name ?? ''),
    role: String(row.role ?? 'staff'),
    phone: row.phone ?? null,
    cnic: row.cnic ?? null,
    hire_date: row.hire_date ?? null,
    status: (row.status as HrEmployeeStatus) || 'active',
    salary_structure_id:
      row.salary_structure_id === null || row.salary_structure_id === undefined
        ? null
        : Number(row.salary_structure_id),
    structure_name: row.structure_name ?? null,
    basic: Number(row.basic ?? 0),
    created_at: String(row.created_at ?? ''),
  };
}

export function listEmployees(): HrEmployee[] {
  const rows = getDb()
    .prepare(
      `SELECT e.*, u.username, s.name AS structure_name, COALESCE(s.basic, 0) AS basic
         FROM employees e
         LEFT JOIN users u ON u.id = e.user_id
         LEFT JOIN salary_structures s ON s.id = e.salary_structure_id
        ORDER BY (e.status = 'active') DESC, e.code, e.id`
    )
    .all() as unknown as Record<string, any>[];
  return rows.map(mapEmployee);
}

/** EMP001, EMP002, … — the next free number, never reused. */
export function nextEmployeeCode(): string {
  const rows = getDb().prepare("SELECT code FROM employees WHERE code LIKE 'EMP%'").all() as Array<{
    code: string;
  }>;
  let max = 0;
  for (const row of rows) {
    const match = /^EMP(\d+)$/.exec(String(row.code ?? ''));
    if (match) max = Math.max(max, Number(match[1]));
  }
  return `EMP${String(max + 1).padStart(3, '0')}`;
}

function validateEmployeeInput(input: HrEmployeeInput, existingId: number | null): string | null {
  const db = getDb();
  const name = str(input?.name, 120);
  if (!name) return 'An employee needs a name';

  if (input.user_id !== undefined && input.user_id !== null && String(input.user_id) !== '') {
    const userId = Number(input.user_id);
    if (!Number.isFinite(userId)) return 'The linked login is not valid';
    const user = db.prepare('SELECT id FROM users WHERE id = ?').get(userId);
    if (!user) return 'The linked login does not exist';
    const other = db
      .prepare('SELECT id FROM employees WHERE user_id = ? AND id <> ?')
      .get(userId, existingId ?? -1) as { id: number } | undefined;
    if (other) return 'That login is already linked to another employee';
  }

  if (input.salary_structure_id !== undefined && input.salary_structure_id !== null) {
    const sid = Number(input.salary_structure_id);
    if (!Number.isFinite(sid)) return 'The salary structure is not valid';
    const structure = db.prepare('SELECT id FROM salary_structures WHERE id = ?').get(sid);
    if (!structure) return 'The salary structure does not exist';
  }

  if (input.status !== undefined && !EMPLOYEE_STATUSES.includes(input.status)) {
    return 'Unknown employee status';
  }
  if (input.hire_date) {
    if (!isValidIsoDate(input.hire_date)) return 'The hire date must be a real date (YYYY-MM-DD)';
  }
  if (input.code !== undefined && str(input.code, 20)) {
    if (!CODE_RE.test(str(input.code, 20))) {
      return 'The employee code may only contain letters, numbers, "-" and "_"';
    }
  }
  return null;
}

export function createEmployee(
  input: HrEmployeeInput
): { ok: boolean; id?: number; message?: string } {
  try {
    const db = getDb();
    const problem = validateEmployeeInput(input, null);
    if (problem) return fail(problem);

    const code = str(input.code, 20).toUpperCase() || nextEmployeeCode();
    const res = db
      .prepare(
        `INSERT INTO employees (user_id, code, name, role, phone, cnic, hire_date, status, salary_structure_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        input.user_id === undefined || input.user_id === null || String(input.user_id) === ''
          ? null
          : Number(input.user_id),
        code,
        str(input.name, 120),
        str(input.role, 40) || 'staff',
        nullable(input.phone, 40),
        nullable(input.cnic, 40),
        nullable(input.hire_date, 10),
        input.status && EMPLOYEE_STATUSES.includes(input.status) ? input.status : 'active',
        input.salary_structure_id === undefined || input.salary_structure_id === null
          ? null
          : Number(input.salary_structure_id)
      );
    const id = Number(res.lastInsertRowid);
    logActivity('hr_employee_created', 'employee', id, `code=${code} name=${str(input.name, 120)}`, uid());
    return { ok: true, id };
  } catch (e) {
    logError('hr.createEmployee', e);
    if (isUniqueError(e)) return fail('That employee code is already in use');
    return fail(e instanceof Error ? e.message : String(e));
  }
}

export function updateEmployee(
  id: number,
  input: HrEmployeeInput
): { ok: boolean; message?: string } {
  try {
    const db = getDb();
    const existing = db.prepare('SELECT * FROM employees WHERE id = ?').get(id) as
      | Record<string, any>
      | undefined;
    if (!existing) return fail('Employee not found');
    const problem = validateEmployeeInput(input, id);
    if (problem) return fail(problem);

    const code = input.code !== undefined && str(input.code, 20) ? str(input.code, 20).toUpperCase() : String(existing.code);
    if (!CODE_RE.test(code)) {
      return fail('The employee code may only contain letters, numbers, "-" and "_"');
    }
    db.prepare(
      `UPDATE employees
          SET user_id = ?, code = ?, name = ?, role = ?, phone = ?, cnic = ?, hire_date = ?,
              status = ?, salary_structure_id = ?, updated_at = CURRENT_TIMESTAMP
        WHERE id = ?`
    ).run(
      input.user_id === undefined
        ? existing.user_id
        : input.user_id === null || String(input.user_id) === ''
          ? null
          : Number(input.user_id),
      code,
      str(input.name ?? existing.name, 120),
      str(input.role ?? existing.role, 40) || 'staff',
      input.phone === undefined ? existing.phone : nullable(input.phone, 40),
      input.cnic === undefined ? existing.cnic : nullable(input.cnic, 40),
      input.hire_date === undefined ? existing.hire_date : nullable(input.hire_date, 10),
      input.status && EMPLOYEE_STATUSES.includes(input.status)
        ? input.status
        : existing.status || 'active',
      input.salary_structure_id === undefined
        ? existing.salary_structure_id
        : input.salary_structure_id === null
          ? null
          : Number(input.salary_structure_id),
      id
    );
    logActivity('hr_employee_updated', 'employee', id, `code=${code}`, uid());
    return { ok: true };
  } catch (e) {
    logError('hr.updateEmployee', e);
    if (isUniqueError(e)) return fail('That employee code or login is already in use');
    return fail(e instanceof Error ? e.message : String(e));
  }
}

export function setEmployeeStatus(
  id: number,
  status: HrEmployeeStatus
): { ok: boolean; message?: string } {
  try {
    if (!EMPLOYEE_STATUSES.includes(status)) return fail('Unknown employee status');
    const db = getDb();
    const existing = db.prepare('SELECT id FROM employees WHERE id = ?').get(id);
    if (!existing) return fail('Employee not found');
    db.prepare('UPDATE employees SET status = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?').run(
      status,
      id
    );
    logActivity('hr_employee_status', 'employee', id, `status=${status}`, uid());
    return { ok: true };
  } catch (e) {
    logError('hr.setEmployeeStatus', e);
    return fail(e instanceof Error ? e.message : String(e));
  }
}

/** The employee behind a login — used by the shift attendance hook. */
export function employeeByUser(userId: number): { id: number; status: string } | null {
  const row = getDb()
    .prepare('SELECT id, status FROM employees WHERE user_id = ?')
    .get(userId) as { id: number; status: string } | undefined;
  return row ?? null;
}

// ── Salary structures ───────────────────────────────────────────────────────

function mapStructure(row: Record<string, any>): HrSalaryStructure {
  return {
    id: Number(row.id),
    name: String(row.name ?? ''),
    basic: Number(row.basic ?? 0),
    allowances: normalizeStructureItems(row.allowances),
    deductions: normalizeStructureItems(row.deductions),
    created_at: String(row.created_at ?? ''),
  };
}

export function listStructures(): HrSalaryStructure[] {
  const rows = getDb()
    .prepare('SELECT * FROM salary_structures ORDER BY name, id')
    .all() as unknown as Record<string, any>[];
  return rows.map(mapStructure);
}

function validateStructureInput(input: HrStructureInput): string | null {
  if (!str(input?.name, 80)) return 'A salary structure needs a name';
  const basic = Number(input.basic);
  if (!Number.isFinite(basic) || basic < 0) return 'Basic pay must be a non-negative amount';
  return null;
}

export function createStructure(
  input: HrStructureInput
): { ok: boolean; id?: number; message?: string } {
  try {
    const problem = validateStructureInput(input);
    if (problem) return fail(problem);
    const db = getDb();
    const res = db
      .prepare(
        'INSERT INTO salary_structures (name, basic, allowances, deductions) VALUES (?, ?, ?, ?)'
      )
      .run(
        str(input.name, 80),
        round2(Number(input.basic)),
        JSON.stringify(normalizeStructureItems(input.allowances)),
        JSON.stringify(normalizeStructureItems(input.deductions))
      );
    const id = Number(res.lastInsertRowid);
    logActivity('hr_structure_created', 'salary_structure', id, `name=${str(input.name, 80)}`, uid());
    return { ok: true, id };
  } catch (e) {
    logError('hr.createStructure', e);
    return fail(e instanceof Error ? e.message : String(e));
  }
}

export function updateStructure(
  id: number,
  input: HrStructureInput
): { ok: boolean; message?: string } {
  try {
    const db = getDb();
    const existing = db.prepare('SELECT id FROM salary_structures WHERE id = ?').get(id);
    if (!existing) return fail('Salary structure not found');
    const problem = validateStructureInput(input);
    if (problem) return fail(problem);
    db.prepare(
      `UPDATE salary_structures
          SET name = ?, basic = ?, allowances = ?, deductions = ?, updated_at = CURRENT_TIMESTAMP
        WHERE id = ?`
    ).run(
      str(input.name, 80),
      round2(Number(input.basic)),
      JSON.stringify(normalizeStructureItems(input.allowances)),
      JSON.stringify(normalizeStructureItems(input.deductions)),
      id
    );
    logActivity('hr_structure_updated', 'salary_structure', id, `name=${str(input.name, 80)}`, uid());
    return { ok: true };
  } catch (e) {
    logError('hr.updateStructure', e);
    return fail(e instanceof Error ? e.message : String(e));
  }
}

export function deleteStructure(id: number): { ok: boolean; message?: string } {
  try {
    const db = getDb();
    const uses = db.prepare('SELECT COUNT(*) AS n FROM employees WHERE salary_structure_id = ?').get(id) as {
      n: number;
    };
    if (Number(uses?.n ?? 0) > 0) {
      return fail('This structure is linked to an employee — move that employee first');
    }
    db.prepare('DELETE FROM salary_structures WHERE id = ?').run(id);
    logActivity('hr_structure_deleted', 'salary_structure', id, '', uid());
    return { ok: true };
  } catch (e) {
    logError('hr.deleteStructure', e);
    return fail(e instanceof Error ? e.message : String(e));
  }
}

// ── Attendance ──────────────────────────────────────────────────────────────

function mapAttendance(row: Record<string, any>): HrAttendanceRow {
  return {
    id: Number(row.id),
    employee_id: Number(row.employee_id),
    employee_code: String(row.employee_code ?? ''),
    employee_name: String(row.employee_name ?? ''),
    date: String(row.date ?? ''),
    status: (row.status as HrAttendanceStatus) || 'present',
    in_time: row.in_time ?? null,
    out_time: row.out_time ?? null,
    shift_id: row.shift_id === null || row.shift_id === undefined ? null : Number(row.shift_id),
    note: row.note ?? null,
  };
}

export function listAttendance(from: string, to: string): HrAttendanceRow[] {
  if (!isValidIsoDate(from) || !isValidIsoDate(to)) {
    throw new Error('The attendance range needs two real dates (YYYY-MM-DD)');
  }
  if (from > to) throw new Error('The attendance range starts after it ends');
  const rows = getDb()
    .prepare(
      `SELECT a.*, e.code AS employee_code, e.name AS employee_name
         FROM attendance a
         JOIN employees e ON e.id = a.employee_id
        WHERE a.date >= ? AND a.date <= ?
        ORDER BY a.date DESC, e.code, e.id`
    )
    .all(from, to) as unknown as Record<string, any>[];
  return rows.map(mapAttendance);
}

export function setAttendance(input: HrAttendanceInput): { ok: boolean; message?: string } {
  try {
    const db = getDb();
    const employeeId = Number(input?.employee_id);
    if (!Number.isFinite(employeeId)) return fail('Choose an employee');
    const employee = db.prepare('SELECT id FROM employees WHERE id = ?').get(employeeId);
    if (!employee) return fail('Employee not found');
    if (!isValidIsoDate(input.date)) return fail('The attendance date must be a real date (YYYY-MM-DD)');
    if (!ATTENDANCE_STATUSES.includes(input.status)) return fail('Unknown attendance status');
    const inTime = input.in_time ? str(input.in_time, 5) : null;
    const outTime = input.out_time ? str(input.out_time, 5) : null;
    if (inTime && !TIME_RE.test(inTime)) return fail('In time must be HH:MM');
    if (outTime && !TIME_RE.test(outTime)) return fail('Out time must be HH:MM');

    db.prepare(
      `INSERT INTO attendance (employee_id, date, status, in_time, out_time, note)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(employee_id, date) DO UPDATE SET
         status = excluded.status,
         in_time = excluded.in_time,
         out_time = excluded.out_time,
         note = excluded.note,
         updated_at = CURRENT_TIMESTAMP`
    ).run(employeeId, input.date, input.status, inTime, outTime, nullable(input.note, 200));
    logActivity(
      'hr_attendance_set',
      'employee',
      employeeId,
      `date=${input.date} status=${input.status}`,
      uid()
    );
    return { ok: true };
  } catch (e) {
    logError('hr.setAttendance', e);
    return fail(e instanceof Error ? e.message : String(e));
  }
}

/** The shop's configured timezone (fallback: historical Asia/Karachi). */
function shopTimezone(): string {
  try {
    return getAdminSetting('shop_timezone') || 'Asia/Karachi';
  } catch {
    return 'Asia/Karachi';
  }
}

/** `HH:MM` in the shop's timezone — the attendance clock. */
function shopTimeNow(): string {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: shopTimezone(),
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date());
  const hour = parts.find((p) => p.type === 'hour')?.value ?? '00';
  const minute = parts.find((p) => p.type === 'minute')?.value ?? '00';
  return `${hour}:${minute}`;
}

/** The shop's calendar date — not the server's UTC date. */
function shopToday(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: shopTimezone(),
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

/**
 * A shift was opened by `userId`. If that login belongs to an active employee,
 * make sure today has an attendance row and stamp the in-time.
 *
 * Never throws: attendance is a convenience, a shift open must never fail
 * because of it (D96). A MANUAL status is kept — only a missing row becomes
 * `present`.
 */
export function markShiftOpen(userId: number, shiftId: number): void {
  try {
    const employee = employeeByUser(userId);
    if (!employee || employee.status !== 'active') return;
    const db = getDb();
    const date = shopToday();
    const time = shopTimeNow();
    db.prepare(
      `INSERT INTO attendance (employee_id, date, status, in_time, shift_id)
       VALUES (?, ?, 'present', ?, ?)
       ON CONFLICT(employee_id, date) DO UPDATE SET
         in_time = COALESCE(attendance.in_time, excluded.in_time),
         shift_id = COALESCE(attendance.shift_id, excluded.shift_id),
         updated_at = CURRENT_TIMESTAMP`
    ).run(employee.id, date, time, shiftId);
    logActivity('hr_attendance_shift_open', 'employee', employee.id, `shift=${shiftId} at=${time}`, userId);
  } catch (e) {
    logError('hr.markShiftOpen', e);
  }
}

/** A shift was closed — stamp the out-time on its attendance row if unset. */
export function markShiftClose(userId: number, shiftId: number): void {
  try {
    const employee = employeeByUser(userId);
    if (!employee) return;
    const db = getDb();
    const row = db
      .prepare(
        `SELECT id, out_time FROM attendance
          WHERE employee_id = ? AND (shift_id = ? OR date = ?)
          ORDER BY CASE WHEN shift_id = ? THEN 0 ELSE 1 END, date DESC
          LIMIT 1`
      )
      .get(employee.id, shiftId, shopToday(), shiftId) as
      | { id: number; out_time: string | null }
      | undefined;
    if (!row || row.out_time) return;
    db.prepare('UPDATE attendance SET out_time = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?').run(
      shopTimeNow(),
      row.id
    );
    logActivity('hr_attendance_shift_close', 'employee', employee.id, `shift=${shiftId}`, userId);
  } catch (e) {
    logError('hr.markShiftClose', e);
  }
}

// ── Advances ────────────────────────────────────────────────────────────────

function mapAdvance(row: Record<string, any>): HrAdvanceRow {
  const amount = Number(row.amount ?? 0);
  const recoveredFlag = Number(row.recovered ?? 0) === 1;
  let recoveredAmount = Number(row.recovered_amount ?? 0);
  // A pre-`recovered_amount` row (or a manually written one) still behaves.
  if (recoveredFlag && recoveredAmount <= 0) recoveredAmount = amount;
  const outstanding = Math.max(0, round2(amount - recoveredAmount));
  return {
    id: Number(row.id),
    employee_id: Number(row.employee_id),
    employee_code: String(row.employee_code ?? ''),
    employee_name: String(row.employee_name ?? ''),
    amount: round2(amount),
    recovered_amount: round2(recoveredAmount),
    outstanding,
    date: String(row.date ?? ''),
    reason: row.reason ?? null,
    recovered: recoveredFlag ? 1 : 0,
  };
}

export function listAdvances(employeeId?: number): HrAdvanceRow[] {
  const id = employeeId === undefined ? null : Number(employeeId);
  const rows = getDb()
    .prepare(
      `SELECT a.*, e.code AS employee_code, e.name AS employee_name
         FROM salary_advances a
         JOIN employees e ON e.id = a.employee_id
        WHERE (? IS NULL OR a.employee_id = ?)
        ORDER BY a.date DESC, a.id DESC`
    )
    .all(id, id) as unknown as Record<string, any>[];
  return rows.map(mapAdvance);
}

export function createAdvance(
  input: HrAdvanceInput
): { ok: boolean; id?: number; message?: string } {
  try {
    const db = getDb();
    const employeeId = Number(input?.employee_id);
    if (!Number.isFinite(employeeId)) return fail('Choose an employee');
    const employee = db.prepare('SELECT id FROM employees WHERE id = ?').get(employeeId);
    if (!employee) return fail('Employee not found');
    const amount = Number(input.amount);
    if (!Number.isFinite(amount) || amount <= 0) return fail('The advance must be more than zero');
    if (!isValidIsoDate(input.date)) return fail('The advance date must be a real date (YYYY-MM-DD)');
    const res = db
      .prepare(
        'INSERT INTO salary_advances (employee_id, amount, date, reason) VALUES (?, ?, ?, ?)'
      )
      .run(employeeId, round2(amount), input.date, nullable(input.reason, 200));
    const id = Number(res.lastInsertRowid);
    logActivity('hr_advance_created', 'salary_advance', id, `employee=${employeeId} amount=${round2(amount)}`, uid());
    return { ok: true, id };
  } catch (e) {
    logError('hr.createAdvance', e);
    return fail(e instanceof Error ? e.message : String(e));
  }
}

export function deleteAdvance(id: number): { ok: boolean; message?: string } {
  try {
    const db = getDb();
    const row = db.prepare('SELECT * FROM salary_advances WHERE id = ?').get(id) as
      | Record<string, any>
      | undefined;
    if (!row) return fail('Advance not found');
    if (Number(row.recovered ?? 0) === 1 || Number(row.recovered_amount ?? 0) > 0 || row.payroll_run_id) {
      return fail('This advance has already been recovered by a payroll run — it cannot be deleted');
    }
    db.prepare('DELETE FROM salary_advances WHERE id = ?').run(id);
    logActivity('hr_advance_deleted', 'salary_advance', id, '', uid());
    return { ok: true };
  } catch (e) {
    logError('hr.deleteAdvance', e);
    return fail(e instanceof Error ? e.message : String(e));
  }
}
