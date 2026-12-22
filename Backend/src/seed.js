'use strict';
const { hashPassword } = require('./auth');
const { transaction } = require('./db');
const { today, currentPeriod, addMonths, monthsBetween, toCents } = require('./util');
const finance = require('./finance');

// Chairman and Secretary are residents too, so they have flats and pay maintenance.
// Passwords are not stored in the code: they are passed to seed() (see passwordsFromEnv).
const STAFF = [
  { username: 'admin', full_name: 'Site Administrator', role: 'admin', phone: '9800000001', email: 'admin@example.com' },
  { username: 'chairman', full_name: 'Rajesh Sharma', role: 'chairman', flat: 'A-201', phone: '9800000002', email: 'chairman@example.com' },
  { username: 'secretary', full_name: 'Priya Nair', role: 'secretary', flat: 'B-201', phone: '9800000003', email: 'secretary@example.com' },
];

// Sample-login passwords come from environment variables (Backend/.env, never committed).
const PASSWORD_ENV = {
  admin: 'SEED_ADMIN_PASSWORD',
  chairman: 'SEED_CHAIRMAN_PASSWORD',
  secretary: 'SEED_SECRETARY_PASSWORD',
  member: 'SEED_MEMBER_PASSWORD',
};

function passwordsFromEnv(env = process.env) {
  const passwords = {};
  const missing = [];
  for (const [who, name] of Object.entries(PASSWORD_ENV)) {
    const value = (env[name] || '').trim();
    if (value.length < 6 || value.length > 128) missing.push(name);
    passwords[who] = value;
  }
  return { passwords, missing };
}

// unpaidMonths = how many of the most recent months are unpaid; partial = last month only half paid.
const MEMBERS = [
  { flat: 'A-101', name: 'Amit Patel', unpaidMonths: 0 },
  { flat: 'A-102', name: 'Sneha Kulkarni', unpaidMonths: 0 },
  { flat: 'A-103', name: 'Vikram Singh', unpaidMonths: 3 },
  { flat: 'A-104', name: 'Meera Iyer', unpaidMonths: 0, plan: 'half_yearly' },
  { flat: 'B-101', name: 'Rahul Deshmukh', unpaidMonths: 1 },
  { flat: 'B-102', name: 'Anjali Gupta', unpaidMonths: 0, plan: 'half_yearly' },
  { flat: 'B-103', name: 'Farhan Shaikh', unpaidMonths: 0, partial: true },
  { flat: 'B-104', name: 'Kavita Joshi', unpaidMonths: 0 },
  { flat: 'C-101', name: 'Suresh Reddy', unpaidMonths: 2 },
  { flat: 'C-102', name: 'Neha Verma', unpaidMonths: 0, plan: 'half_yearly' },
];

// mode decides the proof: UTR for bank/UPI, cheque no. for cheque, cash memo no. for cash.
const MONTHLY_EXPENSES = [
  { category: 'Security', paidTo: 'Sahyadri Security Services', description: 'Security guard salaries', amount: 9000, day: 5, mode: 'Bank Transfer' },
  { category: 'Housekeeping', paidTo: 'Sparkle Housekeeping', description: 'Housekeeping staff salaries', amount: 5000, day: 5, mode: 'UPI' },
  { category: 'Electricity', paidTo: 'State Electricity Board', description: 'Common area electricity bill', amount: 3200, day: 8, mode: 'Bank Transfer' },
  { category: 'Water', paidTo: 'Municipal Water Department', description: 'Water charges', amount: 1800, day: 12, mode: 'Cash' },
];

function clampDate(period, day) {
  const d = `${period}-${String(day).padStart(2, '0')}`;
  return d > today() ? today() : d;
}

function expenseReference(mode, period, n) {
  const ym = period.replace('-', '');
  if (mode === 'Cash') return `CM/${ym}/${String(n).padStart(3, '0')}`;
  if (mode === 'Cheque') return String(400100 + n);
  return `UTR${ym}${String(n).padStart(6, '0')}`;
}

// passwords: { admin, chairman, secretary, member } — plain-text sample passwords to hash.
function seed(db, passwords) {
  for (const who of Object.keys(PASSWORD_ENV)) {
    if (typeof passwords?.[who] !== 'string' || !passwords[who]) throw new Error(`seed(): missing sample password for ${who}`);
  }
  const settings = {
    society_name: 'Green Valley Co-operative Housing Society',
    society_address: 'Plot 12, Sample Nagar, Pune 411001',
    monthly_maintenance: '2500',
    due_day: '10',
    // Sample (not real) bank account for net banking transfers.
    bank_account_name: 'Green Valley Co-op Housing Society',
    bank_account_number: '000123456789',
    bank_ifsc: 'SMPL0001234',
    bank_name: 'Sample Bank, Pune Main Branch',
  };
  const months = monthsBetween(addMonths(currentPeriod(), -5), currentPeriod());

  transaction(db, () => {
    const setSetting = db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value');
    for (const [k, v] of Object.entries(settings)) setSetting.run(k, v);

    const insertUser = db.prepare(`
      INSERT INTO users (username, password_hash, full_name, role, flat_no, phone, email, payment_plan) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`);
    const insertDue = db.prepare('INSERT INTO dues (user_id, period, amount, due_date) VALUES (?, ?, ?, ?)');
    const insertPayment = db.prepare('INSERT INTO payments (due_id, amount, paid_on, mode, reference, recorded_by) VALUES (?, ?, ?, ?, ?, ?)');
    const modes = ['UPI', 'Bank Transfer', 'Cash', 'Cheque'];

    const ids = {};
    for (const s of STAFF) {
      ids[s.username] = Number(insertUser.run(
        s.username, hashPassword(passwords[s.role]), s.full_name, s.role, s.flat || null, s.phone, s.email, 'monthly',
      ).lastInsertRowid);
    }

    // Bills for every month; payments as described by the resident's sample profile.
    // Payments are recorded by someone other than the payer.
    function billAndPay(userId, i, { unpaidMonths = 0, partial = false } = {}, recordedBy) {
      months.forEach((period, idx) => {
        const dueId = Number(insertDue.run(userId, period, toCents(settings.monthly_maintenance), `${period}-${settings.due_day}`).lastInsertRowid);
        if (idx >= months.length - unpaidMonths) return;
        const isLast = idx === months.length - 1;
        const amt = partial && isLast ? toCents(1250) : toCents(settings.monthly_maintenance);
        const mode = modes[(i + idx) % modes.length];
        const ym = period.replace('-', '');
        const seq = String(i * 10 + idx).padStart(5, '0');
        const reference = {
          Cash: null,
          Cheque: String(200100 + i * 10 + idx), // 6-digit cheque number
          UPI: `6${ym}${seq}`, // 12-digit UPI transaction number
          'Bank Transfer': `UTR${ym}${seq}`,
        }[mode];
        insertPayment.run(dueId, amt, clampDate(period, 3 + (i % 6)), mode, reference, recordedBy);
      });
    }

    billAndPay(ids.chairman, 20, {}, ids.secretary);
    billAndPay(ids.secretary, 21, {}, ids.chairman);

    const memberHash = hashPassword(passwords.member);
    MEMBERS.forEach((m, i) => {
      const username = m.flat.replace('-', '').toLowerCase();
      const userId = Number(insertUser.run(
        username, memberHash, m.name, 'member', m.flat, `98100000${String(i + 10)}`, `${username}@example.com`, m.plan || 'monthly',
      ).lastInsertRowid);
      billAndPay(userId, i, m, ids.secretary);
    });

    const insertExpense = db.prepare(`
      INSERT INTO expenses (spent_on, category, paid_to, description, amount, payment_mode, reference, recorded_by)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)`);
    let n = 0;
    const addExpense = (period, day, e, recordedBy) => {
      n += 1;
      insertExpense.run(clampDate(period, day), e.category, e.paidTo, e.description, toCents(e.amount), e.mode,
        expenseReference(e.mode, period, n), recordedBy);
    };
    months.forEach((period, idx) => {
      for (const e of MONTHLY_EXPENSES) addExpense(period, e.day, e, ids.secretary);
      if (idx % 3 === 0) {
        addExpense(period, 15, { category: 'Lift Maintenance', paidTo: 'Metro Lifts Service Co.', description: 'Quarterly lift AMC', amount: 4500, mode: 'Cheque' }, ids.chairman);
      }
    });
    addExpense(months[2], 20, { category: 'Repairs', paidTo: 'Ganesh Pump Repairs', description: 'Water pump motor repair', amount: 6200, mode: 'Cash' }, ids.chairman);

    // B-101 has reported a bank transfer for the current month that the Secretary has not verified yet.
    const b101Due = db.prepare(`
      SELECT d.id, d.user_id, d.amount FROM dues d JOIN users u ON u.id = d.user_id WHERE u.flat_no = 'B-101' AND d.period = ?`)
      .get(months[months.length - 1]);
    db.prepare(`INSERT INTO payment_submissions (due_id, user_id, amount, paid_on, reference, notify_status) VALUES (?, ?, ?, ?, ?, ?)`)
      .run(b101Due.id, b101Due.user_id, b101Due.amount, today(), 'UTR2026101200001', 'Email not set up');

    // Two published reports: the first quarter (fully collected) and the latest quarter (with pending dues).
    // Each published report also puts a notice on the residents' notice board.
    const publish = (from, to, notes) => {
      const title = `Financial Health ${finance.formatPeriod(from)} - ${finance.formatPeriod(to)}`;
      const snapshot = finance.summary(db, from, to);
      db.prepare(`
        INSERT INTO financial_reports (title, period_from, period_to, summary, notes, published_by) VALUES (?, ?, ?, ?, ?, ?)`)
        .run(title, from, to, JSON.stringify(snapshot), notes, ids.chairman);
      db.prepare(`INSERT INTO reminders (kind, user_id, message, sent_by) VALUES ('group', NULL, ?, ?)`)
        .run(finance.reportNoticeText('Rajesh Sharma', 'chairman', title, snapshot), ids.chairman);
    };
    publish(months[0], months[2], 'Water pump motor was repaired this quarter.');
    publish(months[3], months[5], 'Some flats still have maintenance pending for this quarter. Please clear your dues.');
  });

  return { months };
}

module.exports = { seed, passwordsFromEnv, PASSWORD_ENV, STAFF, MEMBERS };
