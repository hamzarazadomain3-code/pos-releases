/**
 * Migration 100 — Phase F: HR-Lite (staff, attendance, salary).
 *
 * The roadmap sketch called this 097, but 098/099 were taken by Phases D/E,
 * so the next free number is 100 (decision D88).
 *
 * Six tables, all new — nothing existing is renamed, dropped or rewritten:
 *
 *   salary_structures   basic pay + a list of allowances/deductions
 *   employees           the staff record; optionally linked to a login user
 *   attendance          one row per employee per day (UNIQUE employee_id,date)
 *   salary_advances     money paid ahead of salary; recovered across months
 *   payroll_runs        one per month (UNIQUE month), draft -> locked -> posted
 *   payroll_lines       one per employee per run (UNIQUE run_id,employee_id)
 *
 * Two small additions to the sketch, both needed for correctness:
 *   - `salary_advances.recovered_amount` — a 0/1 flag cannot express a partial
 *     recovery, and a month's net-pay cap routinely splits an advance over two
 *     months (decision D93).
 *   - `payroll_runs.expense_id` + posted_at/by — posting creates a real expense
 *     row, and it must be traceable back from the run (decision D95).
 *
 * It also seeds the "Salaries" expense category when the expenses module is
 * present, so posting never depends on the owner having created one by hand.
 *
 * Idempotent and non-destructive: every table is guarded by name, every index
 * by IF NOT EXISTS, and a second run changes nothing. An install that somehow
 * has an older/partial HR table gets the missing columns added, never dropped.
 */
exports.up = function (db) {
  const hasTable = (t) => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(t);
  const hasColumn = (t, c) =>
    db.prepare(`PRAGMA table_info(${t})`).all().some((r) => r.name === c);

  // ── 1. salary_structures ────────────────────────────────────────────────
  // Created FIRST: employees references it, so the FK target must exist.
  if (!hasTable('salary_structures')) {
    db.exec(`
      CREATE TABLE salary_structures (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        basic REAL NOT NULL DEFAULT 0,
        allowances TEXT NOT NULL DEFAULT '[]',
        deductions TEXT NOT NULL DEFAULT '[]',
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
      )
    `);
  }

  // ── 2. employees ────────────────────────────────────────────────────────
  if (!hasTable('employees')) {
    db.exec(`
      CREATE TABLE employees (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER UNIQUE,
        code TEXT UNIQUE,
        name TEXT NOT NULL,
        role TEXT NOT NULL DEFAULT 'staff',
        phone TEXT,
        cnic TEXT,
        hire_date TEXT,
        status TEXT NOT NULL DEFAULT 'active',
        salary_structure_id INTEGER,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (salary_structure_id) REFERENCES salary_structures(id) ON DELETE SET NULL
      )
    `);
  } else {
    // A partial/hand-made install: add what is missing, never drop.
    const ensure = (c, def) => {
      if (!hasColumn('employees', c)) db.exec(`ALTER TABLE employees ADD COLUMN ${c} ${def}`);
    };
    ensure('user_id', 'INTEGER');
    ensure('code', 'TEXT');
    ensure('role', "TEXT NOT NULL DEFAULT 'staff'");
    ensure('phone', 'TEXT');
    ensure('cnic', 'TEXT');
    ensure('hire_date', 'TEXT');
    ensure('status', "TEXT NOT NULL DEFAULT 'active'");
    ensure('salary_structure_id', 'INTEGER');
    ensure('created_at', 'DATETIME DEFAULT CURRENT_TIMESTAMP');
    ensure('updated_at', 'DATETIME DEFAULT CURRENT_TIMESTAMP');
  }

  // ── 3. attendance ───────────────────────────────────────────────────────
  if (!hasTable('attendance')) {
    db.exec(`
      CREATE TABLE attendance (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        employee_id INTEGER NOT NULL,
        date TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'present',
        in_time TEXT,
        out_time TEXT,
        shift_id INTEGER,
        note TEXT,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        UNIQUE(employee_id, date)
      )
    `);
  }

  // ── 4. salary_advances ──────────────────────────────────────────────────
  if (!hasTable('salary_advances')) {
    db.exec(`
      CREATE TABLE salary_advances (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        employee_id INTEGER NOT NULL,
        amount REAL NOT NULL,
        recovered_amount REAL NOT NULL DEFAULT 0,
        date TEXT NOT NULL,
        reason TEXT,
        recovered INTEGER NOT NULL DEFAULT 0,
        payroll_run_id INTEGER,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
      )
    `);
  } else if (!hasColumn('salary_advances', 'recovered_amount')) {
    db.exec('ALTER TABLE salary_advances ADD COLUMN recovered_amount REAL NOT NULL DEFAULT 0');
  }

  // ── 5. payroll_runs ─────────────────────────────────────────────────────
  if (!hasTable('payroll_runs')) {
    db.exec(`
      CREATE TABLE payroll_runs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        month TEXT NOT NULL UNIQUE,
        status TEXT NOT NULL DEFAULT 'draft',
        total_gross REAL NOT NULL DEFAULT 0,
        total_net REAL NOT NULL DEFAULT 0,
        total_advances REAL NOT NULL DEFAULT 0,
        total_commission REAL NOT NULL DEFAULT 0,
        employee_count INTEGER NOT NULL DEFAULT 0,
        created_by INTEGER,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        locked_at TEXT,
        locked_by INTEGER,
        posted_at TEXT,
        posted_by INTEGER,
        expense_id INTEGER,
        note TEXT
      )
    `);
  }

  // ── 6. payroll_lines ────────────────────────────────────────────────────
  if (!hasTable('payroll_lines')) {
    db.exec(`
      CREATE TABLE payroll_lines (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        payroll_run_id INTEGER NOT NULL,
        employee_id INTEGER NOT NULL,
        employee_code TEXT,
        employee_name TEXT,
        basic REAL NOT NULL DEFAULT 0,
        allowances REAL NOT NULL DEFAULT 0,
        deductions REAL NOT NULL DEFAULT 0,
        commission REAL NOT NULL DEFAULT 0,
        advance_recovery REAL NOT NULL DEFAULT 0,
        absence_deduction REAL NOT NULL DEFAULT 0,
        absent_days REAL NOT NULL DEFAULT 0,
        net REAL NOT NULL DEFAULT 0,
        UNIQUE(payroll_run_id, employee_id)
      )
    `);
  }

  // ── 7. Indexes the screens and the month queries need ──────────────────
  db.exec('CREATE INDEX IF NOT EXISTS idx_employees_user ON employees(user_id)');
  db.exec('CREATE INDEX IF NOT EXISTS idx_employees_status ON employees(status)');
  db.exec('CREATE INDEX IF NOT EXISTS idx_attendance_emp_date ON attendance(employee_id, date)');
  db.exec('CREATE INDEX IF NOT EXISTS idx_attendance_date ON attendance(date)');
  db.exec('CREATE INDEX IF NOT EXISTS idx_advances_emp ON salary_advances(employee_id, recovered)');
  db.exec('CREATE INDEX IF NOT EXISTS idx_payroll_lines_run ON payroll_lines(payroll_run_id)');
  db.exec('CREATE INDEX IF NOT EXISTS idx_payroll_lines_emp ON payroll_lines(employee_id)');

  // ── 8. The Salaries expense category ───────────────────────────────────
  // Posting a run writes one expense. The category is created here (once) so
  // the post path never guesses an id and never fails on a fresh install.
  if (hasTable('expense_categories')) {
    const salaries = db.prepare("SELECT id FROM expense_categories WHERE name = 'Salaries'").get();
    if (!salaries) {
      db.prepare(
        "INSERT INTO expense_categories (name, description, color) VALUES (?, ?, ?)"
      ).run('Salaries', 'Monthly payroll runs', '#2563EB');
    }
  }
};

exports.down = function (db) {
  db.exec('DROP TABLE IF EXISTS payroll_lines');
  db.exec('DROP TABLE IF EXISTS payroll_runs');
  db.exec('DROP TABLE IF EXISTS salary_advances');
  db.exec('DROP TABLE IF EXISTS attendance');
  db.exec('DROP TABLE IF EXISTS employees');
  db.exec('DROP TABLE IF EXISTS salary_structures');
};
