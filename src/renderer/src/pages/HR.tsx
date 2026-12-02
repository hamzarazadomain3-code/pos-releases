import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type {
  HrAdvanceInput,
  HrAdvanceRow,
  HrAttendanceInput,
  HrAttendanceRow,
  HrEmployee,
  HrEmployeeInput,
  HrEmployeeStatus,
  HrPayrollDetail,
  HrPayrollLine,
  HrPayrollRun,
  HrPayrollStatus,
  HrSalaryStructure,
  HrStructureInput,
} from '../../../shared/types';
import { formatMoney, getCurrencySymbol } from '../utils/currency';
import { Modal } from '../components/Modal';
import { KeyboardInput } from '../components/KeyboardInput';
import { DateInput } from '../components/DateInput';
import { useListKeyboard } from '../hooks/useListKeyboard';
import { useKeyboardScope } from '../hooks/useKeyboardScope';

type HrTab = 'employees' | 'attendance' | 'payroll' | 'advances' | 'structures';

interface Notice { kind: 'ok' | 'warn' | 'error'; text: string }

export default function HR() {
  const { t } = useTranslation();
  const [tab, setTab] = useState<HrTab>('employees');
  const [notice, setNotice] = useState<Notice | null>(null);

  // Employees
  const [employees, setEmployees] = useState<HrEmployee[]>([]);
  const [empModalOpen, setEmpModalOpen] = useState(false);
  const [empEditing, setEmpEditing] = useState<HrEmployee | null>(null);
  const [empForm, setEmpForm] = useState<HrEmployeeInput>({ name: '' });
  const [structuresForSelect, setStructuresForSelect] = useState<HrSalaryStructure[]>([]);
  const [usersForSelect, setUsersForSelect] = useState<{ id: number; username: string }[]>([]);
  const empListKeys = useListKeyboard({ count: employees.length });

  // Structures
  const [structures, setStructures] = useState<HrSalaryStructure[]>([]);
  const [strModalOpen, setStrModalOpen] = useState(false);
  const [strEditing, setStrEditing] = useState<HrSalaryStructure | null>(null);
  const [strForm, setStrForm] = useState<HrStructureInput>({ name: '', basic: 0, allowances: [], deductions: [] });

  // Attendance
  const [attendanceMonth, setAttendanceMonth] = useState(() => {
    const d = new Date();
    return d.toLocaleDateString('en-CA', { timeZone: 'Asia/Karachi' }).slice(0, 7);
  });
  const [attendance, setAttendance] = useState<HrAttendanceRow[]>([]);
  const [attForm, setAttForm] = useState<HrAttendanceInput>({ employee_id: 0, date: '', status: 'present' });
  const attListKeys = useListKeyboard({ count: attendance.length });

  // Advances
  const [advances, setAdvances] = useState<HrAdvanceRow[]>([]);
  const [advModalOpen, setAdvModalOpen] = useState(false);
  const [advForm, setAdvForm] = useState<HrAdvanceInput>({ employee_id: 0, amount: 0, date: '', reason: '' });
  const advListKeys = useListKeyboard({ count: advances.length });

  // Payroll
  const [payrollRuns, setPayrollRuns] = useState<HrPayrollRun[]>([]);
  const [payrollDetail, setPayrollDetail] = useState<HrPayrollDetail | null>(null);
  const [payrollMonth, setPayrollMonth] = useState(() => {
    const d = new Date();
    return d.toLocaleDateString('en-CA', { timeZone: 'Asia/Karachi' }).slice(0, 7);
  });
  const payrollListKeys = useListKeyboard({ count: payrollRuns.length });
  const payrollLineKeys = useListKeyboard({ count: payrollDetail?.lines.length ?? 0 });

  useEffect(() => {
    loadEmployees();
    loadStructures();
  }, []);

  // Load all tab data when active
  useEffect(() => {
    if (tab === 'attendance') loadAttendance();
    if (tab === 'advances') loadAdvances();
    if (tab === 'payroll') loadPayrollRuns();
  }, [tab, attendanceMonth, payrollMonth]);

  // ── Generic helpers ──────────────────────────────────────────────────────
  function notify(kind: Notice['kind'], text: string) {
    setNotice({ kind, text });
    setTimeout(() => setNotice(null), 4000);
  }

  function dateToday(): string {
    return new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Karachi' });
  }

  // ── Employees ────────────────────────────────────────────────────────────
  async function loadEmployees() {
    try {
      const [emps, structs, users] = await Promise.all([
        window.api.hr.employees(),
        window.api.hr.structures(),
        window.api.users.list(),
      ]);
      setEmployees(emps);
      setStructuresForSelect(structs);
      setUsersForSelect(users.filter((u) => u.active).map((u) => ({ id: u.id, username: u.username })));
    } catch (e) {
      notify('error', e instanceof Error ? e.message : String(e));
    }
  }

  function openEmpModal(emp?: HrEmployee) {
    if (emp) {
      setEmpEditing(emp);
      setEmpForm({
        name: emp.name,
        role: emp.role,
        phone: emp.phone ?? '',
        cnic: emp.cnic ?? '',
        hire_date: emp.hire_date,
        status: emp.status,
        salary_structure_id: emp.salary_structure_id,
        user_id: emp.user_id,
        code: emp.code,
      });
    } else {
      setEmpEditing(null);
      setEmpForm({ name: '' });
    }
    setEmpModalOpen(true);
  }

  async function saveEmployee() {
    try {
      if (!empForm.name.trim()) { notify('warn', t('hr.employee.requiresName')); return; }
      if (empEditing) {
        await window.api.hr.updateEmployee(empEditing.id, empForm);
      } else {
        const res = await window.api.hr.createEmployee(empForm);
        if (res.id) setEmpForm({ ...empForm, code: '' });
      }
      notify('ok', t('hr.employee.saved'));
      setEmpModalOpen(false);
      loadEmployees();
    } catch (e) {
      notify('error', e instanceof Error ? e.message : String(e));
    }
  }

  async function changeEmpStatus(id: number, status: HrEmployeeStatus) {
    try {
      await window.api.hr.setEmployeeStatus(id, status);
      notify('ok', t('hr.employee.saved'));
      loadEmployees();
    } catch (e) {
      notify('error', e instanceof Error ? e.message : String(e));
    }
  }

  // ── Salary structures ───────────────────────────────────────────────────
  async function loadStructures() {
    try {
      const data = await window.api.hr.structures();
      setStructures(data);
      setStructuresForSelect(data);
    } catch (e) {
      notify('error', e instanceof Error ? e.message : String(e));
    }
  }

  function openStrModal(str?: HrSalaryStructure) {
    if (str) {
      setStrEditing(str);
      setStrForm({
        name: str.name,
        basic: str.basic,
        allowances: str.allowances,
        deductions: str.deductions,
      });
    } else {
      setStrEditing(null);
      setStrForm({ name: '', basic: 0, allowances: [], deductions: [] });
    }
    setStrModalOpen(true);
  }

  function strAddItem(list: 'allowances' | 'deductions') {
    setStrForm((prev) => ({ ...prev, [list]: [...(prev[list] || []), { label: '', amount: 0, type: 'fixed' }] }));
  }

  function strUpdateItem(list: 'allowances' | 'deductions', idx: number, field: 'label' | 'amount' | 'type', value: string | number) {
    setStrForm((prev) => {
      const copy = [...(prev[list] || [])];
      copy[idx] = { ...copy[idx], [field]: value };
      return { ...prev, [list]: copy };
    });
  }

  function strRemoveItem(list: 'allowances' | 'deductions', idx: number) {
    setStrForm((prev) => ({ ...prev, [list]: (prev[list] || []).filter((_, i) => i !== idx) }));
  }

  async function saveStructure() {
    try {
      if (!strForm.name.trim()) { notify('warn', t('hr.structure.name') + ' required'); return; }
      if (Number(strForm.basic) < 0) { notify('warn', t('hr.structure.basic') + ' must be >= 0'); return; }
      const cleanAllow = (strForm.allowances || []).filter((a) => a.label.trim() && Number(a.amount) >= 0);
      const cleanDed = (strForm.deductions || []).filter((a) => a.label.trim() && Number(a.amount) >= 0);
      if (strEditing) {
        await window.api.hr.updateStructure(strEditing.id, { ...strForm, allowances: cleanAllow, deductions: cleanDed });
      } else {
        await window.api.hr.createStructure({ ...strForm, allowances: cleanAllow, deductions: cleanDed });
      }
      notify('ok', t('hr.structure.saved'));
      setStrModalOpen(false);
      loadStructures();
    } catch (e) {
      notify('error', e instanceof Error ? e.message : String(e));
    }
  }

  async function deleteStructure(id: number) {
    try {
      await window.api.hr.deleteStructure(id);
      notify('ok', t('hr.structure.saved'));
      loadStructures();
    } catch (e) {
      notify('error', e instanceof Error ? e.message : String(e));
    }
  }

  // ── Attendance ───────────────────────────────────────────────────────────
  async function loadAttendance() {
    try {
      const { from, to } = monthRange(attendanceMonth);
      const data = await window.api.hr.attendance(from, to);
      setAttendance(data);
    } catch (e) {
      notify('error', e instanceof Error ? e.message : String(e));
    }
  }

  function monthRange(ym: string) {
    const [y, m] = ym.split('-').map(Number);
    const first = `${ym}-01`;
    const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
    const last = `${ym}-${String(lastDay).padStart(2, '0')}`;
    return { from: first, to: last };
  }

  function openAttModal(prefill?: Partial<HrAttendanceInput>) {
    const base: HrAttendanceInput = { employee_id: 0, date: dateToday(), status: 'present' };
    setAttForm({ ...base, ...prefill });
  }

  async function saveAttendance() {
    try {
      await window.api.hr.setAttendance(attForm);
      notify('ok', t('hr.attendance.saved'));
      loadAttendance();
    } catch (e) {
      notify('error', e instanceof Error ? e.message : String(e));
    }
  }

  // ── Advances ─────────────────────────────────────────────────────────────
  async function loadAdvances() {
    try {
      const data = await window.api.hr.advances();
      setAdvances(data);
    } catch (e) {
      notify('error', e instanceof Error ? e.message : String(e));
    }
  }

  function openAdvModal(prefill?: Partial<HrAdvanceInput>) {
    const base: HrAdvanceInput = { employee_id: 0, amount: 0, date: dateToday(), reason: '' };
    setAdvForm({ ...base, ...prefill });
    setAdvModalOpen(true);
  }

  async function saveAdvance() {
    try {
      if (Number(advForm.amount) <= 0) { notify('warn', t('hr.advance.amount') + ' > 0'); return; }
      await window.api.hr.createAdvance(advForm);
      notify('ok', t('hr.advance.saved'));
      setAdvModalOpen(false);
      loadAdvances();
    } catch (e) {
      notify('error', e instanceof Error ? e.message : String(e));
    }
  }

  async function deleteAdvance(id: number) {
    try {
      await window.api.hr.deleteAdvance(id);
      notify('ok', t('hr.advance.deleted'));
      loadAdvances();
    } catch (e) {
      notify('error', e instanceof Error ? e.message : String(e));
    }
  }

  // ── Payroll ──────────────────────────────────────────────────────────────
  async function loadPayrollRuns() {
    try {
      const data = await window.api.hr.payrollRuns();
      setPayrollRuns(data);
    } catch (e) {
      notify('error', e instanceof Error ? e.message : String(e));
    }
  }

  async function createPayrollRun() {
    try {
      if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(payrollMonth)) {
        notify('warn', 'Month must be YYYY-MM');
        return;
      }
      const res = await window.api.hr.createPayrollRun(payrollMonth);
      if (res.id) {
        notify('ok', t('hr.payroll.created'));
        loadPayrollRuns();
      } else {
        notify('error', res.message || 'Create failed');
      }
    } catch (e) {
      notify('error', e instanceof Error ? e.message : String(e));
    }
  }

  async function loadPayrollDetail(id: number) {
    try {
      const detail = await window.api.hr.payrollRun(id);
      setPayrollDetail(detail);
    } catch (e) {
      notify('error', e instanceof Error ? e.message : String(e));
    }
  }

  async function recalcRun(id: number) {
    try {
      await window.api.hr.recalculatePayrollRun(id);
      notify('ok', t('hr.payroll.recalculated'));
      loadPayrollDetail(id);
      loadPayrollRuns();
    } catch (e) {
      notify('error', e instanceof Error ? e.message : String(e));
    }
  }

  async function lockRun(id: number) {
    try {
      await window.api.hr.lockPayrollRun(id);
      notify('ok', t('hr.payroll.lockedMsg'));
      loadPayrollDetail(id);
      loadPayrollRuns();
    } catch (e) {
      notify('error', e instanceof Error ? e.message : String(e));
    }
  }

  async function unlockRun(id: number) {
    try {
      await window.api.hr.unlockPayrollRun(id);
      notify('ok', t('hr.payroll.unlockedMsg'));
      loadPayrollDetail(id);
      loadPayrollRuns();
    } catch (e) {
      notify('error', e instanceof Error ? e.message : String(e));
    }
  }

  async function postRun(id: number) {
    try {
      await window.api.hr.postPayrollRun(id);
      notify('ok', t('hr.payroll.postedMsg'));
      loadPayrollDetail(id);
      loadPayrollRuns();
    } catch (e) {
      notify('error', e instanceof Error ? e.message : String(e));
    }
  }

  async function deleteRun(id: number) {
    try {
      await window.api.hr.deletePayrollRun(id);
      notify('ok', t('hr.payroll.deletedMsg'));
      setPayrollDetail(null);
      loadPayrollRuns();
    } catch (e) {
      notify('error', e instanceof Error ? e.message : String(e));
    }
  }

  async function previewPayslip(lineId: number, paper: 'a4' | 'thermal80') {
    try {
      await window.api.hr.previewPayslip(lineId, paper);
    } catch (e) {
      notify('error', e instanceof Error ? e.message : String(e));
    }
  }

  async function printPayslip(lineId: number, paper: 'a4' | 'thermal80') {
    try {
      await window.api.hr.printPayslip(lineId, paper);
    } catch (e) {
      notify('error', e instanceof Error ? e.message : String(e));
    }
  }

  // ── Render helpers ───────────────────────────────────────────────────────
  const fmt = (n: number) => formatMoney(round2(n));
  function round2(n: number) { return Math.round((n + Number.EPSILON) * 100) / 100; }

  const statusBadge = (s: string) =>
    s === 'active' ? <span className="badge badge-ok">{t(`hr.employee.${s}`)}</span> :
    s === 'on_leave' ? <span className="badge badge-warn">{t('hr.employee.onLeave')}</span> :
    <span className="badge badge-danger">{t('hr.employee.terminated')}</span>;

  const runStatusBadge = (s: HrPayrollStatus) =>
    s === 'draft' ? <span className="badge badge-warn">{t('hr.payroll.draft')}</span> :
    s === 'locked' ? <span className="badge badge-info">{t('hr.payroll.locked')}</span> :
    <span className="badge badge-ok">{t('hr.payroll.posted')}</span>;

  // ── Keyboard scopes ──────────────────────────────────────────────────────
  const handleNewRecord = (e: KeyboardEvent) => {
    e.preventDefault();
    if (tab === 'employees') openEmpModal();
    else if (tab === 'structures') openStrModal();
    else if (tab === 'advances') openAdvModal();
    else if (tab === 'payroll') createPayrollRun();
  };

  useKeyboardScope({
    kind: 'page',
    label: t('hr.title'),
    actions: { new_record: handleNewRecord },
    shortcuts: [
      { keys: 'Ctrl+N', label: tab === 'payroll' ? t('hr.payroll.create') : t('hr.employee.add') },
      { keys: 'Ctrl+F', label: t('shared.search') },
    ],
  });

  // ── Tabs UI ──────────────────────────────────────────────────────────────
  const tabs: { key: HrTab; label: string }[] = [
    { key: 'employees', label: t('hr.tabs.employees') },
    { key: 'attendance', label: t('hr.tabs.attendance') },
    { key: 'payroll', label: t('hr.tabs.payroll') },
    { key: 'advances', label: t('hr.tabs.advances') },
    { key: 'structures', label: t('hr.tabs.structures') },
  ];

  // ── Render ───────────────────────────────────────────────────────────────
  return (
    <div className="page">
      <div className="page-header">
        <h1>{t('hr.title')}</h1>
        <span className="muted">{t('hr.hint')}</span>
      </div>

      {notice && (
        <div className={`notice notice-${notice.kind}`} onClick={() => setNotice(null)}>
          {notice.text}
        </div>
      )}

      <div className="tabs" role="tablist">
        {tabs.map((tb) => (
          <button
            key={tb.key}
            role="tab"
            aria-selected={tab === tb.key}
            className={`tab-btn ${tab === tb.key ? 'active' : ''}`}
            onClick={() => setTab(tb.key)}
          >
            {tb.label}
          </button>
        ))}
      </div>

      {/* ────────────── EMPLOYEES ────────────── */}
      {tab === 'employees' && (
        <div className="panel">
          <div className="panel-head">
            <button className="btn btn-primary" onClick={() => openEmpModal()}>{t('hr.employee.add')}</button>
          </div>
          <div className="table-wrap" {...empListKeys.getContainerProps()}>
            <table className="data-table">
              <thead>
                <tr>
                  <th>{t('hr.employee.code')}</th>
                  <th>{t('hr.employee.name')}</th>
                  <th>{t('hr.employee.role')}</th>
                  <th>{t('hr.employee.phone')}</th>
                  <th>{t('hr.employee.status')}</th>
                  <th>{t('hr.employee.structure')}</th>
                  <th>{t('hr.employee.login')}</th>
                  <th>{t('hr.employee.basic')}</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {employees.length === 0 ? (
                  <tr><td colSpan={9} className="muted center pad">{t('hr.employee.none')}</td></tr>
                ) : (
                  employees.map((e, i) => (
                    <tr key={e.id} {...empListKeys.getRowProps(i)}>
                      <td>{e.code}</td>
                      <td>{e.name}</td>
                      <td>{e.role}</td>
                      <td>{e.phone ?? '—'}</td>
                      <td>{statusBadge(e.status)}</td>
                      <td>{e.structure_name ?? t('hr.employee.noStructure')}</td>
                      <td>{e.username ?? t('hr.employee.noLogin')}</td>
                      <td>{fmt(e.basic)}</td>
                      <td>
                        <button className="btn btn-sm" onClick={() => openEmpModal(e)}>
                          {t('hr.employee.edit')}
                        </button>
                        {e.status !== 'terminated' ? (
                          <button className="btn btn-sm btn-danger" onClick={() => changeEmpStatus(e.id, 'terminated')}>
                            {t('hr.employee.terminate')}
                          </button>
                        ) : (
                          <button className="btn btn-sm btn-ok" onClick={() => changeEmpStatus(e.id, 'active')}>
                            {t('hr.employee.reactivate')}
                          </button>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ────────────── SALARY STRUCTURES ────────────── */}
      {tab === 'structures' && (
        <div className="panel">
          <div className="panel-head">
            <button className="btn btn-primary" onClick={() => openStrModal()}>{t('hr.structure.add')}</button>
          </div>
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>{t('hr.structure.name')}</th>
                  <th>{t('hr.structure.basic')}</th>
                  <th>{t('hr.structure.allowances')}</th>
                  <th>{t('hr.structure.deductions')}</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {structures.length === 0 ? (
                  <tr><td colSpan={5} className="muted center pad">{t('hr.structure.none')}</td></tr>
                ) : (
                  structures.map((s) => (
                    <tr key={s.id}>
                      <td>{s.name}</td>
                      <td>{fmt(s.basic)}</td>
                      <td>{s.allowances.length} {s.allowances.reduce((a, b) => a + b.amount, 0) > 0 ? `(${fmt(s.allowances.reduce((a, b) => a + b.amount, 0))})` : ''}</td>
                      <td>{s.deductions.length} {s.deductions.reduce((a, b) => a + b.amount, 0) > 0 ? `(${fmt(s.deductions.reduce((a, b) => a + b.amount, 0))})` : ''}</td>
                      <td>
                        <button className="btn btn-sm" onClick={() => openStrModal(s)}>{t('hr.structure.edit')}</button>
                        <button className="btn btn-sm btn-danger" onClick={() => deleteStructure(s.id)}>
                          Delete
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ────────────── ATTENDANCE ────────────── */}
      {tab === 'attendance' && (
        <div className="panel">
          <div className="panel-head">
            <label className="field">
              <span>{t('hr.attendance.date')}</span>
              <input type="month" value={attendanceMonth} onChange={(e) => setAttendanceMonth(e.target.value)} />
            </label>
            <button className="btn btn-primary" onClick={loadAttendance}>{t('hr.refresh')}</button>
            <p className="muted small">{t('hr.attendance.autoNote')}</p>
          </div>
          <div className="register">
            <h3>{t('hr.attendance.register')}</h3>
            {employees.filter((e) => e.status === 'active').map((emp) => (
              <div key={emp.id} className="att-row">
                <span className="emp-name">{emp.code} — {emp.name}</span>
                <div className="status-btns">
                  {(['present', 'absent', 'leave', 'half'] as const).map((st) => (
                    <button
                      key={st}
                      className={`btn btn-sm ${attForm.employee_id === emp.id && attForm.status === st ? 'active' : ''}`}
                      onClick={() => {
                        openAttModal({ employee_id: emp.id, status: st, date: dateToday() });
                        saveAttendance();
                      }}
                    >
                      {t(`hr.attendance.${st}`)}
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </div>
          <div className="table-wrap" {...attListKeys.getContainerProps()}>
            <table className="data-table">
              <thead>
                <tr>
                  <th>{t('hr.attendance.date')}</th>
                  <th>{t('hr.employee.code')}</th>
                  <th>{t('hr.employee.name')}</th>
                  <th>{t('hr.attendance.status')}</th>
                  <th>{t('hr.attendance.inTime')}</th>
                  <th>{t('hr.attendance.outTime')}</th>
                </tr>
              </thead>
              <tbody>
                {attendance.length === 0 ? (
                  <tr><td colSpan={6} className="muted center pad">{t('hr.attendance.none')}</td></tr>
                ) : (
                  attendance.map((a, i) => (
                    <tr key={a.id} {...attListKeys.getRowProps(i)}>
                      <td>{a.date}</td>
                      <td>{a.employee_code}</td>
                      <td>{a.employee_name}</td>
                      <td>{t(`hr.attendance.${a.status}`)}</td>
                      <td>{a.in_time ?? '—'}</td>
                      <td>{a.out_time ?? '—'}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ────────────── ADVANCES ────────────── */}
      {tab === 'advances' && (
        <div className="panel">
          <div className="panel-head">
            <button className="btn btn-primary" onClick={() => openAdvModal()}>{t('hr.advance.add')}</button>
          </div>
          <div className="table-wrap" {...advListKeys.getContainerProps()}>
            <table className="data-table">
              <thead>
                <tr>
                  <th>{t('hr.employee.code')}</th>
                  <th>{t('hr.employee.name')}</th>
                  <th>{t('hr.advance.date')}</th>
                  <th>{t('hr.advance.amount')}</th>
                  <th>{t('hr.advance.recovered')}</th>
                  <th>{t('hr.advance.outstanding')}</th>
                  <th>{t('hr.advance.reason')}</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {advances.length === 0 ? (
                  <tr><td colSpan={8} className="muted center pad">{t('hr.advance.none')}</td></tr>
                ) : (
                  advances.map((a, i) => (
                    <tr key={a.id} {...advListKeys.getRowProps(i)}>
                      <td>{a.employee_code}</td>
                      <td>{a.employee_name}</td>
                      <td>{a.date}</td>
                      <td>{fmt(a.amount)}</td>
                      <td>{fmt(a.recovered_amount)}</td>
                      <td className={a.outstanding > 0 ? 'text-warn' : 'text-ok'}>{fmt(a.outstanding)}</td>
                      <td>{a.reason ?? '—'}</td>
                      <td>
                        {a.outstanding > 0 ? (
                          <button className="btn btn-sm btn-danger" onClick={() => deleteAdvance(a.id)}>
                            Delete
                          </button>
                        ) : (
                          <span className="muted">—</span>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ────────────── PAYROLL ────────────── */}
      {tab === 'payroll' && (
        <div className="panel">
          <div className="panel-head">
            <label className="field">
              <span>{t('hr.payroll.month')}</span>
              <input type="month" value={payrollMonth} onChange={(e) => setPayrollMonth(e.target.value)} />
            </label>
            <button className="btn btn-primary" onClick={createPayrollRun}>{t('hr.payroll.create')}</button>
            <button className="btn" onClick={loadPayrollRuns}>{t('hr.refresh')}</button>
          </div>

          {/* Run list */}
          <div className="table-wrap" {...payrollListKeys.getContainerProps()}>
            <table className="data-table">
              <thead>
                <tr>
                  <th>{t('hr.payroll.month')}</th>
                  <th>{t('hr.payroll.status')}</th>
                  <th>{t('hr.payroll.employees')}</th>
                  <th>{t('hr.payroll.gross')}</th>
                  <th>{t('hr.payroll.net')}</th>
                  <th>{t('hr.payroll.advances')}</th>
                  <th>{t('hr.payroll.commission')}</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {payrollRuns.length === 0 ? (
                  <tr><td colSpan={8} className="muted center pad">{t('hr.payroll.none')}</td></tr>
                ) : (
                  payrollRuns.map((r, i) => (
                    <tr key={r.id} {...payrollListKeys.getRowProps(i)}>
                      <td>{r.month}</td>
                      <td>{runStatusBadge(r.status)}</td>
                      <td>{r.employee_count}</td>
                      <td>{fmt(r.total_gross)}</td>
                      <td className="text-bold">{fmt(r.total_net)}</td>
                      <td>{fmt(r.total_advances)}</td>
                      <td>{fmt(r.total_commission)}</td>
                      <td>
                        <button className="btn btn-sm" onClick={() => loadPayrollDetail(r.id)}>
                          View
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          {/* Run detail */}
          {payrollDetail && (
            <div className="panel" style={{ marginTop: 16 }}>
              <div className="panel-head">
                <h3>{t('hr.payroll.month')} {payrollDetail.month} — {runStatusBadge(payrollDetail.status)}</h3>
                <p className="muted small">{t('hr.payroll.statusNote')}</p>
              </div>
              <div className="table-wrap" {...payrollLineKeys.getContainerProps()}>
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>{t('hr.payroll.line.employee')}</th>
                      <th>{t('hr.payroll.line.basic')}</th>
                      <th>{t('hr.payroll.line.allowances')}</th>
                      <th>{t('hr.payroll.line.deductions')}</th>
                      <th>{t('hr.payroll.line.commission')}</th>
                      <th>{t('hr.payroll.line.absence')}</th>
                      <th>{t('hr.payroll.line.advance')}</th>
                      <th className="text-bold">{t('hr.payroll.line.net')}</th>
                      <th>{t('hr.payroll.payslip')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {payrollDetail.lines.map((l, i) => (
                      <tr key={l.id} {...payrollLineKeys.getRowProps(i)}>
                        <td>{l.employee_code} — {l.employee_name}</td>
                        <td>{fmt(l.basic)}</td>
                        <td>{fmt(l.allowances)}</td>
                        <td>{fmt(l.deductions)}</td>
                        <td>{fmt(l.commission)}</td>
                        <td>{l.absent_days > 0 ? `${fmt(l.absence_deduction)} (${l.absent_days}d)` : '—'}</td>
                        <td>{l.advance_recovery > 0 ? fmt(l.advance_recovery) : '—'}</td>
                        <td className="text-bold">{fmt(l.net)}</td>
                        <td>
                          <button className="btn btn-sm" onClick={() => previewPayslip(l.id, 'a4')}>
                            {t('hr.payroll.previewA4')}
                          </button>
                          <button className="btn btn-sm" onClick={() => previewPayslip(l.id, 'thermal80')}>
                            {t('hr.payroll.preview80')}
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="panel-foot">
                {payrollDetail.status === 'draft' && (
                  <>
                    <button className="btn" onClick={() => recalcRun(payrollDetail.id)}>{t('hr.payroll.recalculate')}</button>
                    <button className="btn btn-primary" onClick={() => lockRun(payrollDetail.id)}>{t('hr.payroll.lock')}</button>
                    <button className="btn btn-danger" onClick={() => deleteRun(payrollDetail.id)}>{t('hr.payroll.delete')}</button>
                  </>
                )}
                {payrollDetail.status === 'locked' && (
                  <>
                    <button className="btn" onClick={() => unlockRun(payrollDetail.id)}>{t('hr.payroll.unlock')}</button>
                    <button className="btn btn-primary" onClick={() => postRun(payrollDetail.id)}>{t('hr.payroll.post')}</button>
                  </>
                )}
                {payrollDetail.status === 'posted' && (
                  <span className="muted">{t('hr.payroll.postedMsg')}</span>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {/* ── Modals ── */}
      {empModalOpen && (
        <Modal
          onClose={() => setEmpModalOpen(false)}
          onSubmit={saveEmployee}
          title={empEditing ? t('hr.employee.edit') : t('hr.employee.add')}
          shortcuts={[{ action: 'save', label: t('buttons.save') }]}
        >
          <label className="field">
            <span>{t('hr.employee.code')}</span>
            <KeyboardInput value={empForm.code ?? ''} onChange={(e) => setEmpForm({ ...empForm, code: e.target.value })} disabled={!!empEditing} />
          </label>
          <label className="field">
            <span>{t('hr.employee.name')}*</span>
            <KeyboardInput value={empForm.name} onChange={(e) => setEmpForm({ ...empForm, name: e.target.value })} />
          </label>
          <label className="field">
            <span>{t('hr.employee.role')}</span>
            <KeyboardInput value={empForm.role ?? 'staff'} onChange={(e) => setEmpForm({ ...empForm, role: e.target.value })} />
          </label>
          <label className="field">
            <span>{t('hr.employee.phone')}</span>
            <KeyboardInput value={empForm.phone ?? ''} onChange={(e) => setEmpForm({ ...empForm, phone: e.target.value })} />
          </label>
          <label className="field">
            <span>{t('hr.employee.cnic')}</span>
            <KeyboardInput value={empForm.cnic ?? ''} onChange={(e) => setEmpForm({ ...empForm, cnic: e.target.value })} />
          </label>
          <label className="field">
            <span>{t('hr.employee.hireDate')}</span>
            <DateInput value={empForm.hire_date ?? ''} onChange={(v) => setEmpForm({ ...empForm, hire_date: v })} />
          </label>
          <label className="field">
            <span>{t('hr.employee.status')}</span>
            <select value={empForm.status ?? 'active'} onChange={(e) => setEmpForm({ ...empForm, status: e.target.value as HrEmployeeStatus })}>
              <option value="active">{t('hr.employee.active')}</option>
              <option value="on_leave">{t('hr.employee.onLeave')}</option>
              <option value="terminated">{t('hr.employee.terminated')}</option>
            </select>
          </label>
          <label className="field">
            <span>{t('hr.employee.structure')}</span>
            <select value={empForm.salary_structure_id ?? ''} onChange={(e) => setEmpForm({ ...empForm, salary_structure_id: Number(e.target.value) || null })}>
              <option value="">{t('hr.employee.noStructure')}</option>
              {structuresForSelect.map((s) => <option key={s.id} value={s.id}>{s.name} ({fmt(s.basic)})</option>)}
            </select>
          </label>
          <label className="field">
            <span>{t('hr.employee.login')}</span>
            <select value={empForm.user_id ?? ''} onChange={(e) => setEmpForm({ ...empForm, user_id: Number(e.target.value) || null })}>
              <option value="">{t('hr.employee.noLogin')}</option>
              {usersForSelect.map((u) => <option key={u.id} value={u.id}>{u.username}</option>)}
            </select>
          </label>
        </Modal>
      )}

      {strModalOpen && (
        <Modal
          onClose={() => setStrModalOpen(false)}
          onSubmit={saveStructure}
          title={strEditing ? t('hr.structure.edit') : t('hr.structure.add')}
          shortcuts={[{ action: 'save', label: t('buttons.save') }]}
        >
          <label className="field">
            <span>{t('hr.structure.name')}*</span>
            <KeyboardInput value={strForm.name} onChange={(e) => setStrForm({ ...strForm, name: e.target.value })} />
          </label>
          <label className="field">
            <span>{t('hr.structure.basic')}</span>
            <KeyboardInput type="number" value={strForm.basic} onChange={(e) => setStrForm({ ...strForm, basic: Number(e.target.value) })} />
          </label>
          <fieldset>
            <legend>{t('hr.structure.allowances')}</legend>
            {(strForm.allowances || []).map((a, i) => (
              <div key={i} className="row">
                <KeyboardInput value={a.label} onChange={(e) => strUpdateItem('allowances', i, 'label', e.target.value)} placeholder={t('hr.structure.label')} style={{ flex: 1 }} />
                <KeyboardInput type="number" value={a.amount} onChange={(e) => strUpdateItem('allowances', i, 'amount', Number(e.target.value))} placeholder={t('hr.structure.amount')} style={{ width: 120 }} />
                <select value={a.type} onChange={(e) => strUpdateItem('allowances', i, 'type', e.target.value)} style={{ width: 160 }}>
                  <option value="fixed">{t('hr.structure.fixed')}</option>
                  <option value="percent">{t('hr.structure.percent')}</option>
                </select>
                <button type="button" className="btn btn-sm btn-danger" onClick={() => strRemoveItem('allowances', i)}>✕</button>
              </div>
            ))}
            <button type="button" className="btn btn-sm" onClick={() => strAddItem('allowances')}>{t('hr.structure.addRow')}</button>
          </fieldset>
          <fieldset>
            <legend>{t('hr.structure.deductions')}</legend>
            {(strForm.deductions || []).map((a, i) => (
              <div key={i} className="row">
                <KeyboardInput value={a.label} onChange={(e) => strUpdateItem('deductions', i, 'label', e.target.value)} placeholder={t('hr.structure.label')} style={{ flex: 1 }} />
                <KeyboardInput type="number" value={a.amount} onChange={(e) => strUpdateItem('deductions', i, 'amount', Number(e.target.value))} placeholder={t('hr.structure.amount')} style={{ width: 120 }} />
                <select value={a.type} onChange={(e) => strUpdateItem('deductions', i, 'type', e.target.value)} style={{ width: 160 }}>
                  <option value="fixed">{t('hr.structure.fixed')}</option>
                  <option value="percent">{t('hr.structure.percent')}</option>
                </select>
                <button type="button" className="btn btn-sm btn-danger" onClick={() => strRemoveItem('deductions', i)}>✕</button>
              </div>
            ))}
            <button type="button" className="btn btn-sm" onClick={() => strAddItem('deductions')}>{t('hr.structure.addRow')}</button>
          </fieldset>
        </Modal>
      )}

      {advModalOpen && (
        <Modal
          onClose={() => setAdvModalOpen(false)}
          onSubmit={saveAdvance}
          title={t('hr.advance.add')}
          shortcuts={[{ action: 'save', label: t('buttons.save') }]}
        >
          <label className="field">
            <span>{t('hr.advance.employee')}</span>
            <select value={advForm.employee_id} onChange={(e) => setAdvForm({ ...advForm, employee_id: Number(e.target.value) })}>
              <option value="0">—</option>
              {employees.filter((e) => e.status === 'active').map((e) => <option key={e.id} value={e.id}>{e.code} — {e.name}</option>)}
            </select>
          </label>
          <label className="field">
            <span>{t('hr.advance.amount')}*</span>
            <KeyboardInput type="number" value={advForm.amount} onChange={(e) => setAdvForm({ ...advForm, amount: Number(e.target.value) })} />
          </label>
          <label className="field">
            <span>{t('hr.advance.date')}</span>
            <DateInput value={advForm.date} onChange={(v) => setAdvForm({ ...advForm, date: v })} />
          </label>
          <label className="field">
            <span>{t('hr.advance.reason')}</span>
            <KeyboardInput value={advForm.reason ?? ''} onChange={(e) => setAdvForm({ ...advForm, reason: e.target.value })} />
          </label>
        </Modal>
      )}
    </div>
  );
}
