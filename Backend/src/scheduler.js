'use strict';
// Automatic payment reminders:
//   - monthly plan:     every month on the 5th, for that month
//   - half_yearly plan: on 5 April (for Apr-Sep) and 5 October (for Oct-Mar)
// Members who have already paid for the whole period are skipped.
// Each run happens once; if the app was not running on the 5th, the run happens
// the next time the app is running during that month.
const { getSettings, transaction, RESIDENT_SQL } = require('./db');
const { addMonths, monthsBetween, fillTemplate } = require('./util');
const { formatPeriod, formatAmount } = require('./finance');

const REMINDER_DAY = 5;
const HALF_YEAR_START_MONTHS = ['04', '10'];
const CHECK_EVERY_MS = 60 * 60 * 1000;

function pad(n) {
  return String(n).padStart(2, '0');
}

function formatDate(isoDate) {
  const [y, m, d] = isoDate.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' });
}

// Amount (in cents) a member still owes for the given months. Months without a
// bill yet count at the current monthly maintenance amount. Bank transfers
// awaiting verification count as paid.
function owedFor(db, userId, months, monthlyCents) {
  const pendingByPeriod = new Map(db.prepare(`
    SELECT d.period, d.amount
      - COALESCE((SELECT SUM(p.amount) FROM payments p WHERE p.due_id = d.id), 0)
      - COALESCE((SELECT SUM(s.amount) FROM payment_submissions s WHERE s.due_id = d.id AND s.status = 'pending'), 0) AS pending
    FROM dues d WHERE d.user_id = ? AND d.period BETWEEN ? AND ?`)
    .all(userId, months[0], months[months.length - 1]).map((r) => [r.period, r.pending]));
  return months.reduce((t, m) => t + (pendingByPeriod.has(m) ? Math.max(0, pendingByPeriod.get(m)) : monthlyCents), 0);
}

function runAutoReminders(db, now = new Date()) {
  if (now.getDate() < REMINDER_DAY) return [];
  const period = `${now.getFullYear()}-${pad(now.getMonth() + 1)}`;
  const jobs = [{ plan: 'monthly', months: [period], template: 'reminder_auto_monthly_template' }];
  if (HALF_YEAR_START_MONTHS.includes(period.slice(5))) {
    jobs.push({ plan: 'half_yearly', months: monthsBetween(period, addMonths(period, 5)), template: 'reminder_auto_half_yearly_template' });
  }

  const s = getSettings(db);
  const monthlyCents = Math.round(Number(s.monthly_maintenance) * 100);
  const results = [];
  for (const job of jobs) {
    const runKey = `${job.plan}:${period}`;
    const first = job.months[0];
    const last = job.months[job.months.length - 1];
    const sent = transaction(db, () => {
      if (db.prepare('SELECT 1 FROM auto_reminder_runs WHERE run_key = ?').get(runKey)) return null;
      const members = db.prepare(`
        SELECT id, full_name, flat_no FROM users WHERE role IN ${RESIDENT_SQL} AND active = 1 AND payment_plan = ?`).all(job.plan);
      const insert = db.prepare(`INSERT INTO reminders (kind, user_id, message, sent_by) VALUES ('individual', ?, ?, NULL)`);
      let count = 0;
      for (const m of members) {
        const owed = owedFor(db, m.id, job.months, monthlyCents);
        if (owed <= 0) continue;
        insert.run(m.id, fillTemplate(s[job.template], {
          society: s.society_name,
          currency: s.currency_symbol,
          name: m.full_name,
          flat: m.flat_no,
          amount: formatAmount(owed / 100),
          period: first === last ? formatPeriod(first) : `${formatPeriod(first)} - ${formatPeriod(last)}`,
          due_date: formatDate(`${first}-${pad(s.due_day)}`),
        }));
        count += 1;
      }
      db.prepare('INSERT INTO auto_reminder_runs (run_key, sent) VALUES (?, ?)').run(runKey, count);
      return count;
    });
    if (sent !== null) results.push({ plan: job.plan, period, sent });
  }
  return results;
}

function startScheduler(db, log = console.log) {
  const tick = () => {
    try {
      for (const r of runAutoReminders(db)) log(`Automatic ${r.plan} reminders for ${r.period}: sent to ${r.sent} member(s)`);
    } catch (err) {
      console.error('Automatic reminder run failed:', err);
    }
  };
  tick();
  const timer = setInterval(tick, CHECK_EVERY_MS);
  timer.unref();
  return timer;
}

module.exports = { runAutoReminders, startScheduler };
