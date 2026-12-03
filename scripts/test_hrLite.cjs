/**
 * HR-Lite (Phase F) — permanent suite.
 *
 * The ad-hoc probe that shipped with the phase was never committed. This suite
 * covers the actual rules: employee lifecycle, salary structure maths,
 * attendance upsert + shift hooks, advances, payroll lifecycle (draft -> locked
 * -> posted), the real expense row, and the owner-only IPC guard.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { app } = require('electron');

const PROJECT_ROOT = path.resolve(__dirname, '..');
app.getAppPath = () => PROJECT_ROOT;
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rokar-hr-'));
process.env.POS_DB_PATH = path.join(tmpDir, 'hr.db');
app.setPath('userData', path.join(tmpDir, 'userdata'));

let checks = 0;
let failures = 0;
function check(name, condition, detail) {
  checks++;
  if (!condition) failures++;
  console.log(`  [${condition ? 'PASS' : 'FAIL'}] ${name}${detail ? ' -- ' + detail : ''}`);
}
function section(name) {
  console.log(`\n=== ${name} ===`);
}
const near = (a, b) => Math.abs(Number(a) - Number(b)) < 0.01;
function throws(fn) {
  try {
    fn();
    return null;
  } catch (e) {
    return e;
  }
}

async function run() {
  const { initDatabase, getDb } = require('../dist/main/db.js');
  await initDatabase();
  const db = getDb();
  const hr = require('../dist/main/services/hr.js');
  const payroll = require('../dist/main/services/payroll.js');
  const admin = require('../dist/main/services/admin.js');
  const auth = require('../dist/main/services/auth.js');
  const settings = require('../dist/main/services/settings.js');

  const owner = db.prepare("SELECT id, username FROM users WHERE role = 'owner' ORDER BY id LIMIT 1").get();
  auth.setSessionUser(owner.id);
  settings.setSetting('license_lifetime', '1');
  settings.setSetting('license_expires', '2099-12-31');

  section('1 - salary structures');
  const structure = hr.createStructure({
    name: 'Shop staff',
    basic: 30000,
    allowances: [{ label: 'House rent', amount: 5000, type: 'fixed' }],
    deductions: [{ label: 'Tax', amount: 1000, type: 'fixed' }],
  });
  check('a structure is created', structure.ok === true && structure.id > 0, JSON.stringify(structure));
  check('a blank structure name is refused', hr.createStructure({ name: ' ', basic: 1 }).ok === false);
  check('a negative basic is refused', hr.createStructure({ name: 'Bad', basic: -1 }).ok === false);
  const loadedStructure = hr.listStructures().find((s) => s.id === structure.id);
  check('allowances are normalised', loadedStructure.allowances.length === 1 && loadedStructure.allowances[0].amount === 5000);
  check('deductions are normalised', loadedStructure.deductions.length === 1 && loadedStructure.deductions[0].amount === 1000);

  section('2 - employees');
  check('the first generated code is EMP001', hr.nextEmployeeCode() === 'EMP001');
  const employee = hr.createEmployee({
    user_id: owner.id,
    name: 'Test Cashier',
    role: 'cashier',
    hire_date: '2026-01-05',
    salary_structure_id: structure.id,
  });
  check('an employee is created', employee.ok === true && employee.id > 0, JSON.stringify(employee));
  check(
    'the linked login is visible',
    hr.listEmployees().find((e) => e.id === employee.id)?.username === owner.username,
    hr.listEmployees().find((e) => e.id === employee.id)?.username
  );
  check('a duplicate login is refused', hr.createEmployee({ user_id: owner.id, name: 'Other' }).ok === false);
  check('a bad hire date is refused', hr.createEmployee({ name: 'Bad Date', hire_date: '2026-02-30' }).ok === false);
  const employee2 = hr.createEmployee({ name: 'Second Person', role: 'staff' });
  check('the next code increments', employee2.ok && hr.listEmployees().find((e) => e.id === employee2.id)?.code === 'EMP002');
  check('employeeByUser finds the linked person', hr.employeeByUser(owner.id)?.id === employee.id);
  check('the structure cannot be deleted while linked', hr.deleteStructure(structure.id).ok === false);

  section('3 - attendance');
  const present = hr.setAttendance({
    employee_id: employee.id,
    date: '2026-11-01',
    status: 'present',
    in_time: '09:00',
    out_time: '18:00',
  });
  check('attendance is recorded', present.ok === true, present.message);
  const upsert = hr.setAttendance({
    employee_id: employee.id,
    date: '2026-11-01',
    status: 'present',
    in_time: '09:15',
    out_time: '18:05',
    note: 'late but present',
  });
  check('the same day is an upsert, not a duplicate', upsert.ok === true);
  check('the day appears once', hr.listAttendance('2026-11-01', '2026-11-01').length === 1);
  check('the upserted time wins', hr.listAttendance('2026-11-01', '2026-11-01')[0].in_time === '09:15');
  check('a bad date is refused', hr.setAttendance({ employee_id: employee.id, date: '2026-13-01', status: 'present' }).ok === false);
  check('a bad status is refused', hr.setAttendance({ employee_id: employee.id, date: '2026-11-02', status: 'holiday' }).ok === false);
  check('a bad time is refused', hr.setAttendance({ employee_id: employee.id, date: '2026-11-02', status: 'present', in_time: '25:00' }).ok === false);
  check('a reversed range throws', !!throws(() => hr.listAttendance('2026-11-05', '2026-11-01')));
  hr.setAttendance({ employee_id: employee.id, date: '2026-11-02', status: 'absent' });
  hr.setAttendance({ employee_id: employee.id, date: '2026-11-03', status: 'half' });

  // Shift hooks: a manual status must never be flipped to present.
  hr.markShiftOpen(owner.id, 9001);
  const shiftRow = db
    .prepare('SELECT * FROM attendance WHERE employee_id = ? AND shift_id = 9001')
    .get(employee.id);
  check('opening a shift stamps an attendance row', !!shiftRow, String(shiftRow?.id));
  check('the shift row has an in-time', !!shiftRow?.in_time, String(shiftRow?.in_time));
  const manualBefore = hr.listAttendance('2026-11-02', '2026-11-02')[0];
  hr.markShiftOpen(owner.id, 9002);
  const manualAfter = hr.listAttendance('2026-11-02', '2026-11-02')[0];
  check('a manual absent day is not flipped by a shift', manualBefore.status === 'absent' && manualAfter.status === 'absent');
  hr.markShiftClose(owner.id, 9001);
  const closed = db.prepare('SELECT out_time FROM attendance WHERE employee_id = ? AND shift_id = 9001').get(employee.id);
  check('closing the shift stamps an out-time', !!closed?.out_time, String(closed?.out_time));

  section('4 - advances');
  const advance = hr.createAdvance({
    employee_id: employee.id,
    amount: 4000,
    date: '2026-11-01',
    reason: 'Medical',
  });
  check('an advance is created', advance.ok === true && advance.id > 0, JSON.stringify(advance));
  check('the advance starts outstanding', hr.listAdvances(employee.id)[0].outstanding === 4000);
  check('a zero advance is refused', hr.createAdvance({ employee_id: employee.id, amount: 0, date: '2026-11-01' }).ok === false);
  check('a missing employee is refused', hr.createAdvance({ employee_id: 99999, amount: 100, date: '2026-11-01' }).ok === false);

  section('5 - payroll draft');
  const badMonth = payroll.createRun('2026-13');
  check('a bad month is refused', badMonth.ok === false, badMonth.message);
  const draft = payroll.createRun('2026-11');
  check('a payroll run is created', draft.ok === true && draft.id > 0, JSON.stringify(draft));
  check('a second run for the same month is refused', payroll.createRun('2026-11').ok === false);
  const detail = payroll.getRun(draft.id);
  check('the run has a line for every active employee', detail?.lines?.length === 2, String(detail?.lines?.length));
  const line = detail.lines.find((l) => l.employee_id === employee.id);
  check('basic is 30,000', near(line.basic, 30000), String(line.basic));
  check('allowances are 5,000', near(line.allowances, 5000), String(line.allowances));
  check('deductions are 1,000', near(line.deductions, 1000), String(line.deductions));
  check('1.5 absent days are deducted', near(line.absence_deduction, 1500), String(line.absence_deduction));
  check('the advance is recovered in full', near(line.advance_recovery, 4000), String(line.advance_recovery));
  check('net pay is 28,500', near(line.net, 28500), String(line.net));
  check('the run totals agree', near(detail.total_net, 28500) && near(detail.total_gross, 35000));

  const locked = payroll.lockRun(draft.id);
  check('the run can be locked', locked.ok === true, locked.message);
  check('a locked run cannot be deleted', payroll.deleteRun(draft.id).ok === false);
  check('a locked run cannot be recalculated', payroll.recalculateRun(draft.id).ok === false);

  section('6 - posting');
  const posted = payroll.postRun(draft.id);
  check('the run can be posted', posted.ok === true, posted.message);
  const runRow = db.prepare('SELECT * FROM payroll_runs WHERE id = ?').get(draft.id);
  check('the run status is posted', runRow.status === 'posted');
  check('an expense id was written', Number(runRow.expense_id) > 0, String(runRow.expense_id));
  const expense = db.prepare('SELECT * FROM expenses WHERE id = ?').get(runRow.expense_id);
  check('the expense is the net payroll', expense && near(expense.amount, 28500), JSON.stringify(expense));
  check('the expense is in the Salaries category', expense?.category_id === db.prepare("SELECT id FROM expense_categories WHERE name='Salaries'").get()?.id);
  const recovered = db.prepare('SELECT * FROM salary_advances WHERE id = ?').get(advance.id);
  check('the advance is marked recovered', recovered.recovered === 1);
  check('the recovered amount is 4,000', near(recovered.recovered_amount, 4000), String(recovered.recovered_amount));
  check('a posted run cannot be unlocked', payroll.unlockRun(draft.id).ok === false);
  check('a posted run cannot be deleted', payroll.deleteRun(draft.id).ok === false);

  section('7 - employee lifecycle and guards');
  const terminated = hr.setEmployeeStatus(employee.id, 'terminated');
  check('an employee can be terminated', terminated.ok === true, terminated.message);
  check('a terminated employee is kept', hr.listEmployees().some((e) => e.id === employee.id && e.status === 'terminated'));
  check('an unknown status is refused', hr.setEmployeeStatus(employee.id, 'gone').ok === false);
  check('a terminated employee is skipped by the next run', payroll.createRun('2026-12').ok === true);
  const dec = payroll.listRuns().find((r) => r.month === '2026-12');
  check('the December run has only the active employee', payroll.getRun(dec.id).lines.length === 1);

  // The HR channels are owner-gated in ipc.ts; a cashier must not manage staff.
  const cashier = db.prepare("SELECT id FROM users WHERE role = 'cashier' ORDER BY id LIMIT 1").get();
  if (cashier) {
    auth.setSessionUser(cashier.id);
    check('a cashier is not an owner', auth.can('owner') === false);
    auth.setSessionUser(owner.id);
  }
  const ipcSource = fs.readFileSync(path.join(PROJECT_ROOT, 'src/main/ipc.ts'), 'utf8');
  check('HR owner gate exists', ipcSource.includes('requireHrOwner'));
  const hrBlocks = ipcSource.split("handle('hr:").slice(1);
  check('HR has IPC channels', hrBlocks.length >= 15, String(hrBlocks.length));
  const ungated = hrBlocks.filter((block) => !block.split('\n  });')[0].includes('requireHrOwner()'));
  check('every HR channel is owner-gated', ungated.length === 0, `${ungated.length} ungated`);

  console.log(`\n${checks - failures}/${checks} checks passed.`);
  if (failures > 0) {
    console.log(`${failures} FAILED`);
    app.exit(1);
    return;
  }
  console.log('All HR-Lite checks passed.');
  app.exit(0);
}

run().catch((e) => {
  console.error('HR-Lite suite crashed:', e);
  app.exit(1);
});
