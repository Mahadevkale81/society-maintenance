'use strict';
const { fromCents, today, monthsBetween, fillTemplate } = require('./util');
const { getSettings, RESIDENT_SQL } = require('./db');

const DUE_SQL = `
  SELECT d.id, d.user_id, u.full_name, u.flat_no, u.phone, d.period, d.amount, d.due_date,
         COALESCE((SELECT SUM(p.amount) FROM payments p WHERE p.due_id = d.id), 0) AS paid,
         EXISTS (SELECT 1 FROM payment_submissions s WHERE s.due_id = d.id AND s.status = 'pending') AS in_verification
  FROM dues d JOIN users u ON u.id = d.user_id`;

function decorateDue(row, asOf) {
  const pending = row.amount - row.paid;
  return {
    id: row.id,
    user_id: row.user_id,
    member_name: row.full_name,
    flat_no: row.flat_no,
    period: row.period,
    due_date: row.due_date,
    amount: fromCents(row.amount),
    paid: fromCents(row.paid),
    pending: fromCents(pending),
    status: pending <= 0 ? 'paid' : row.paid > 0 ? 'partial' : 'unpaid',
    overdue: pending > 0 && row.due_date < asOf,
    in_verification: pending > 0 && !!row.in_verification,
  };
}

function listDues(db, { userId, period, status } = {}) {
  const where = [];
  const args = [];
  if (userId) { where.push('d.user_id = ?'); args.push(userId); }
  if (period) { where.push('d.period = ?'); args.push(period); }
  const sql = `${DUE_SQL}${where.length ? ` WHERE ${where.join(' AND ')}` : ''} ORDER BY d.period DESC, u.flat_no`;
  const asOf = today();
  let rows = db.prepare(sql).all(...args).map((r) => decorateDue(r, asOf));
  if (status === 'overdue') rows = rows.filter((r) => r.overdue);
  else if (status === 'pending') rows = rows.filter((r) => r.status !== 'paid');
  else if (status) rows = rows.filter((r) => r.status === status);
  return rows;
}

function getDue(db, id) {
  const row = db.prepare(`${DUE_SQL} WHERE d.id = ?`).get(id);
  return row ? decorateDue(row, today()) : null;
}

// Members with at least one overdue (past due date, not fully paid) bill.
// Bills with a bank transfer awaiting verification are not counted.
function defaulters(db) {
  const asOf = today();
  const byUser = new Map();
  for (const row of db.prepare(`${DUE_SQL} WHERE u.role IN ${RESIDENT_SQL} ORDER BY d.period`).all()) {
    const pendingCents = row.amount - row.paid;
    if (pendingCents <= 0 || row.due_date >= asOf || row.in_verification) continue;
    let d = byUser.get(row.user_id);
    if (!d) {
      d = { user_id: row.user_id, member_name: row.full_name, flat_no: row.flat_no, phone: row.phone, pendingCents: 0, months: [] };
      byUser.set(row.user_id, d);
    }
    d.pendingCents += pendingCents;
    d.months.push(row.period);
  }
  return [...byUser.values()]
    .map(({ pendingCents, ...d }) => ({ ...d, pending: fromCents(pendingCents) }))
    .sort((a, b) => String(a.flat_no).localeCompare(String(b.flat_no)));
}

function formatAmount(n) {
  return n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function formatPeriod(p) {
  const [y, m] = p.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleString('en-IN', { month: 'short', year: 'numeric', timeZone: 'UTC' });
}

function groupReminderText(db, list = defaulters(db)) {
  const s = getSettings(db);
  const lines = list.map((d) =>
    `- Flat ${d.flat_no} (${d.member_name}): ${s.currency_symbol}${formatAmount(d.pending)} for ${d.months.map(formatPeriod).join(', ')}`);
  return fillTemplate(s.reminder_group_template, {
    society: s.society_name,
    currency: s.currency_symbol,
    defaulters: lines.join('\n'),
    count: list.length,
  });
}

function individualReminderText(db, defaulter) {
  const s = getSettings(db);
  return fillTemplate(s.reminder_individual_template, {
    society: s.society_name,
    currency: s.currency_symbol,
    name: defaulter.member_name,
    flat: defaulter.flat_no,
    amount: formatAmount(defaulter.pending),
    months: defaulter.months.map(formatPeriod).join(', '),
  });
}

function sum(db, sql, ...args) {
  return db.prepare(sql).get(...args).total;
}

// Collection figures for the maintenance bills of months from..to: how much was
// billed, how much of those bills has been paid (whenever it was paid), what is
// still pending and how many flats still owe for those months.
function billStats(db, from, to) {
  const bills = db.prepare(`
    SELECT d.user_id, d.amount, COALESCE((SELECT SUM(p.amount) FROM payments p WHERE p.due_id = d.id), 0) AS paid
    FROM dues d WHERE d.period BETWEEN ? AND ?`).all(from, to);
  let billed = 0;
  let collected = 0;
  const flatsPending = new Set();
  for (const b of bills) {
    billed += b.amount;
    collected += b.paid;
    if (b.amount > b.paid) flatsPending.add(b.user_id);
  }
  const pending = billed - collected;
  // Never show 100% while anything is still pending (e.g. 99.96% must not round up).
  const rate = billed ? Math.floor((collected / billed) * 1000) / 10 : 0;
  return {
    billed: fromCents(billed),
    collected: fromCents(collected),
    pending: fromCents(pending),
    collection_rate: pending > 0 ? Math.min(rate, 99.9) : billed ? 100 : 0,
    flats_with_pending: flatsPending.size,
  };
}

// Financial health for the months from..to (inclusive, YYYY-MM).
// "Period" figures cover only that period; "today" figures cover all months up to now.
function summary(db, from, to) {
  const received = sum(db, 'SELECT COALESCE(SUM(amount), 0) AS total FROM payments WHERE substr(paid_on, 1, 7) BETWEEN ? AND ?', from, to);
  const expenses = sum(db, 'SELECT COALESCE(SUM(amount), 0) AS total FROM expenses WHERE substr(spent_on, 1, 7) BETWEEN ? AND ?', from, to);
  const allPayments = sum(db, 'SELECT COALESCE(SUM(amount), 0) AS total FROM payments');
  const allExpenses = sum(db, 'SELECT COALESCE(SUM(amount), 0) AS total FROM expenses');
  const allBilled = sum(db, 'SELECT COALESCE(SUM(amount), 0) AS total FROM dues');
  const defaulterList = defaulters(db);

  const monthly = monthsBetween(from, to).map((period) => ({
    period,
    ...billStats(db, period, period),
    received: fromCents(sum(db, 'SELECT COALESCE(SUM(amount), 0) AS total FROM payments WHERE substr(paid_on, 1, 7) = ?', period)),
    expenses: fromCents(sum(db, 'SELECT COALESCE(SUM(amount), 0) AS total FROM expenses WHERE substr(spent_on, 1, 7) = ?', period)),
  }));

  const expenseByCategory = db.prepare(`
    SELECT category, SUM(amount) AS total FROM expenses
    WHERE substr(spent_on, 1, 7) BETWEEN ? AND ? GROUP BY category ORDER BY total DESC`).all(from, to)
    .map((r) => ({ category: r.category, amount: fromCents(r.total) }));

  return {
    period_from: from,
    period_to: to,
    as_of: today(),
    ...billStats(db, from, to),
    received: fromCents(received),
    expenses: fromCents(expenses),
    net: fromCents(received - expenses),
    cash_balance: fromCents(allPayments - allExpenses),
    outstanding: fromCents(allBilled - allPayments),
    overdue_outstanding: fromCents(defaulterList.reduce((t, d) => t + Math.round(d.pending * 100), 0)),
    defaulter_count: defaulterList.length,
    monthly,
    expense_by_category: expenseByCategory,
  };
}

// Notice-board message telling residents a report was published and where to find it.
function reportNoticeText(publisherName, publisherRole, title, s) {
  const role = publisherRole === 'chairman' ? 'Chairman' : 'Secretary';
  return `New financial report published by ${publisherName} (${role}): "${title}".\n`
    + `Collection rate ${s.collection_rate}%, pending ${formatAmount(s.pending)}, society cash balance ${formatAmount(s.cash_balance)}.\n`
    + 'Open "Financial Reports" in the menu to see the full report.';
}

module.exports = {
  listDues, getDue, defaulters, groupReminderText, individualReminderText, summary, formatPeriod, formatAmount, reportNoticeText,
};
