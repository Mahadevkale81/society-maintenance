'use strict';
const { DatabaseSync } = require('node:sqlite');

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  username      TEXT NOT NULL UNIQUE COLLATE NOCASE,
  password_hash TEXT NOT NULL,
  full_name     TEXT NOT NULL,
  role          TEXT NOT NULL CHECK (role IN ('admin', 'chairman', 'secretary', 'member')),
  flat_no       TEXT,
  phone         TEXT,
  email         TEXT,
  active        INTEGER NOT NULL DEFAULT 1,
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS sessions (
  token      TEXT PRIMARY KEY,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS settings (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS password_reset_codes (
  user_id       INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  code_hash     TEXT NOT NULL,
  requested_at INTEGER NOT NULL,
  expires_at    INTEGER NOT NULL,
  attempts      INTEGER NOT NULL DEFAULT 0
);

-- One maintenance bill per member per month. Amounts are in paise/cents.
CREATE TABLE IF NOT EXISTS dues (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id    INTEGER NOT NULL REFERENCES users(id),
  period     TEXT NOT NULL,
  amount     INTEGER NOT NULL CHECK (amount > 0),
  due_date   TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (user_id, period)
);

CREATE TABLE IF NOT EXISTS payments (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  due_id      INTEGER NOT NULL REFERENCES dues(id),
  amount      INTEGER NOT NULL CHECK (amount > 0),
  paid_on     TEXT NOT NULL,
  mode        TEXT NOT NULL,
  reference   TEXT,
  recorded_by INTEGER REFERENCES users(id),
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS expenses (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  spent_on    TEXT NOT NULL,
  category    TEXT NOT NULL,
  description TEXT,
  amount      INTEGER NOT NULL CHECK (amount > 0),
  recorded_by INTEGER REFERENCES users(id),
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Snapshots of financial health published to members.
CREATE TABLE IF NOT EXISTS financial_reports (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  title        TEXT NOT NULL,
  period_from  TEXT NOT NULL,
  period_to    TEXT NOT NULL,
  summary      TEXT NOT NULL,
  notes        TEXT,
  published_by INTEGER REFERENCES users(id),
  published_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- kind = 'group' is visible to every member, 'individual' only to user_id.
CREATE TABLE IF NOT EXISTS reminders (
  id      INTEGER PRIMARY KEY AUTOINCREMENT,
  kind    TEXT NOT NULL CHECK (kind IN ('group', 'individual')),
  user_id INTEGER REFERENCES users(id),
  message TEXT NOT NULL,
  sent_by INTEGER REFERENCES users(id),
  sent_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Bank transfers reported by members, waiting for the Secretary to verify.
-- On confirmation a row is added to payments (payment_id) and a receipt becomes available.
CREATE TABLE IF NOT EXISTS payment_submissions (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  due_id        INTEGER NOT NULL REFERENCES dues(id),
  user_id       INTEGER NOT NULL REFERENCES users(id),
  amount        INTEGER NOT NULL CHECK (amount > 0),
  paid_on       TEXT NOT NULL,
  reference     TEXT NOT NULL,
  status        TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'confirmed', 'rejected')),
  submitted_at  TEXT NOT NULL DEFAULT (datetime('now')),
  reviewed_by   INTEGER REFERENCES users(id),
  reviewed_at   TEXT,
  review_note   TEXT,
  payment_id    INTEGER REFERENCES payments(id),
  notify_status TEXT
);
CREATE INDEX IF NOT EXISTS idx_submissions_due ON payment_submissions(due_id, status);

-- One row per automatic reminder run, so each run happens only once.
CREATE TABLE IF NOT EXISTS auto_reminder_runs (
  run_key TEXT PRIMARY KEY,
  sent    INTEGER NOT NULL,
  ran_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_payments_due ON payments(due_id);
CREATE INDEX IF NOT EXISTS idx_dues_period ON dues(period);
`;

const DEFAULT_SETTINGS = {
  society_name: 'My Housing Society',
  society_address: '',
  currency_symbol: '₹',
  monthly_maintenance: '2500',
  due_day: '10',
  reminder_group_template:
    'Dear residents,\nThis is a reminder from {society}. Maintenance is pending for the following flats:\n{defaulters}\nKindly clear the dues at the earliest.',
  reminder_individual_template:
    'Dear {name} (Flat {flat}),\nYour maintenance of {currency}{amount} for {months} is pending with {society}. Kindly pay at the earliest.',
  reminder_auto_monthly_template:
    'Dear {name} (Flat {flat}),\nThis is a reminder that your monthly maintenance of {currency}{amount} for {period} is due on {due_date}. Kindly pay on time.\n- {society}',
  reminder_auto_half_yearly_template:
    'Dear {name} (Flat {flat}),\nThis is a reminder that your 6-monthly maintenance of {currency}{amount} for {period} is due on {due_date}. Kindly pay on time.\n- {society}',
  // Society bank account shown to members for net banking transfers.
  bank_account_name: '',
  bank_account_number: '',
  bank_ifsc: '',
  bank_name: '',
  // Outgoing email used to notify the Secretary of submitted payments.
  smtp_host: '',
  smtp_port: '465',
  smtp_security: 'ssl',
  smtp_user: '',
  smtp_password: '',
  smtp_from: '',
};

const PAYMENT_PLANS = ['monthly', 'half_yearly'];
// Roles that live in a flat and pay maintenance. Admin is a site role only.
const RESIDENT_ROLES = ['member', 'chairman', 'secretary'];
const RESIDENT_SQL = `('member', 'chairman', 'secretary')`;
const EXPENSE_MODES = ['Bank Transfer', 'UPI', 'Cheque', 'Cash'];

// Adds columns introduced after the first release to existing databases.
function migrate(db) {
  const cols = db.prepare('PRAGMA table_info(users)').all().map((c) => c.name);
  if (!cols.includes('payment_plan')) {
    db.exec(`ALTER TABLE users ADD COLUMN payment_plan TEXT NOT NULL DEFAULT 'monthly' CHECK (payment_plan IN ('monthly', 'half_yearly'))`);
  }
  // Expense payment details: who was paid, how, and the UTR / cheque no. / cash memo no.
  const expenseCols = db.prepare('PRAGMA table_info(expenses)').all().map((c) => c.name);
  if (!expenseCols.includes('paid_to')) db.exec('ALTER TABLE expenses ADD COLUMN paid_to TEXT');
  if (!expenseCols.includes('payment_mode')) db.exec('ALTER TABLE expenses ADD COLUMN payment_mode TEXT');
  if (!expenseCols.includes('reference')) db.exec('ALTER TABLE expenses ADD COLUMN reference TEXT');
}

function openDb(file) {
  const db = new DatabaseSync(file);
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec(SCHEMA);
  migrate(db);
  const insert = db.prepare('INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)');
  for (const [key, value] of Object.entries(DEFAULT_SETTINGS)) insert.run(key, value);
  return db;
}

function getSettings(db) {
  const out = {};
  for (const row of db.prepare('SELECT key, value FROM settings').all()) out[row.key] = row.value;
  return out;
}

function transaction(db, fn) {
  db.exec('BEGIN');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

module.exports = {
  openDb, getSettings, transaction, DEFAULT_SETTINGS, PAYMENT_PLANS, RESIDENT_ROLES, RESIDENT_SQL, EXPENSE_MODES,
};
