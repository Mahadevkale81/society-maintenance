'use strict';
// Automatic reminders, payment option, published reports and PDF receipts.
const { before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createApp } = require('../src/app');
const { openDb } = require('../src/db');
const { seed } = require('../src/seed');
const { TEST_PASSWORDS, TEST_SECRET_KEY } = require('./support/passwords');
const { hashPassword } = require('../src/auth');
const { runAutoReminders } = require('../src/scheduler');
const { tc } = require('./support/testcase');

let tmpDir;
let server;
let base;

before(async () => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'society-features-'));
  const dbFile = path.join(tmpDir, 'seeded.db');
  const db = openDb(dbFile);
  seed(db, TEST_PASSWORDS);
  db.close();
  server = createApp({ dbFile, secretKey: TEST_SECRET_KEY });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  await new Promise((resolve) => server.close(resolve));
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

async function login(username, password) {
  const res = await fetch(`${base}/api/login`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username, password }),
  });
  assert.equal(res.status, 200);
  const cookie = res.headers.get('set-cookie').split(';')[0];
  const user = (await res.json()).user;
  const get = (url) => fetch(base + url, { headers: { cookie } });
  const send = (method, url, body) => fetch(base + url, {
    method, headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify(body),
  });
  return { user, get, send };
}

// ---------------- Automatic Reminders ----------------

// A separate database with members on each payment option, paid / unpaid for April 2030.
function scratchDb() {
  const db = openDb(path.join(tmpDir, `sched-${Date.now()}-${Math.random()}.db`));
  const hash = hashPassword('x123456');
  const addMember = (username, flat, plan, active = 1) => Number(db.prepare(`
    INSERT INTO users (username, password_hash, full_name, role, flat_no, active, payment_plan) VALUES (?, ?, ?, 'member', ?, ?, ?)`)
    .run(username, hash, `Name ${flat}`, flat, active, plan).lastInsertRowid);
  const payMonths = (userId, periods, amount = 250000) => {
    for (const p of periods) {
      const dueId = Number(db.prepare('INSERT INTO dues (user_id, period, amount, due_date) VALUES (?, ?, 250000, ?)').run(userId, p, `${p}-10`).lastInsertRowid);
      db.prepare(`INSERT INTO payments (due_id, amount, paid_on, mode) VALUES (?, ?, '2030-03-01', 'UPI')`).run(dueId, amount);
    }
  };
  const ids = {
    monthlyUnpaid: addMember('m1', 'M-1', 'monthly'),
    monthlyPaid: addMember('m2', 'M-2', 'monthly'),
    halfUnpaid: addMember('h1', 'H-1', 'half_yearly'),
    halfPaid: addMember('h2', 'H-2', 'half_yearly'),
    halfPartly: addMember('h3', 'H-3', 'half_yearly'),
    inactive: addMember('m9', 'M-9', 'monthly', 0),
  };
  payMonths(ids.monthlyPaid, ['2030-04']);
  payMonths(ids.halfPaid, ['2030-04', '2030-05', '2030-06', '2030-07', '2030-08', '2030-09']);
  payMonths(ids.halfPartly, ['2030-04', '2030-05']);
  const remindersFor = (userId) => db.prepare('SELECT message, kind, sent_by FROM reminders WHERE user_id = ? ORDER BY id').all(userId);
  return { db, ids, remindersFor };
}

tc({
  id: 'AUTO-01',
  title: 'No automatic reminder before the 5th of the month',
  steps: ['Run the reminder check on 4 April 2030'],
  expected: 'No reminders are sent.',
}, () => {
  const { db } = scratchDb();
  assert.deepEqual(runAutoReminders(db, new Date(2030, 3, 4, 10)), []);
  db.close();
});

tc({
  id: 'AUTO-02',
  title: 'On 5 April, monthly and 6-monthly members who have not paid get reminders',
  steps: [
    'Run the reminder check on 5 April 2030 at 9:00',
    'Check each member\'s reminders',
    'Run it again later the same day and on 20 April',
  ],
  expected: '1 monthly reminder (unpaid member, Rs 2,500 for Apr 2030 due 10 Apr) and 2 six-monthly reminders (Rs 15,000 for Apr-Sep; Rs 10,000 for the partly paid member). Paid and inactive members get none. Runs only once per month.',
}, () => {
  const { db, ids, remindersFor } = scratchDb();
  const runs = runAutoReminders(db, new Date(2030, 3, 5, 9));
  assert.deepEqual(runs, [
    { plan: 'monthly', period: '2030-04', sent: 1 },
    { plan: 'half_yearly', period: '2030-04', sent: 2 },
  ]);

  const [monthly] = remindersFor(ids.monthlyUnpaid);
  assert.equal(monthly.kind, 'individual');
  assert.equal(monthly.sent_by, null);
  assert.match(monthly.message, /monthly maintenance of ₹2,500\.00 for Apr 2030 is due on 10 Apr 2030/);

  assert.equal(remindersFor(ids.monthlyPaid).length, 0, 'already paid for April');
  assert.equal(remindersFor(ids.halfPaid).length, 0, 'already paid Apr-Sep');
  assert.equal(remindersFor(ids.inactive).length, 0, 'inactive members are skipped');

  const [half] = remindersFor(ids.halfUnpaid);
  assert.match(half.message, /6-monthly maintenance of ₹15,000\.00 for Apr 2030 - Sept? 2030/);
  const [partly] = remindersFor(ids.halfPartly);
  assert.match(partly.message, /₹10,000\.00/, 'only the 4 unpaid months are counted');

  assert.deepEqual(runAutoReminders(db, new Date(2030, 3, 5, 15)), [], 'runs only once per day');
  assert.deepEqual(runAutoReminders(db, new Date(2030, 3, 20)), [], 'runs only once per month');
  db.close();
});

tc({
  id: 'AUTO-03',
  title: '6-monthly reminders only in April and October; a missed 5th is caught up later that month',
  steps: ['Run the check on 5 May, 5 September and 8 October 2030'],
  expected: 'May and September: monthly only. 8 October: monthly and 6-monthly (Oct 2030 - Mar 2031) for all three 6-monthly members.',
}, () => {
  const { db, ids, remindersFor } = scratchDb();
  assert.deepEqual(runAutoReminders(db, new Date(2030, 4, 5)).map((r) => r.plan), ['monthly']);
  assert.deepEqual(runAutoReminders(db, new Date(2030, 8, 5)).map((r) => r.plan), ['monthly']);
  const october = runAutoReminders(db, new Date(2030, 9, 8));
  assert.deepEqual(october.map((r) => r.plan), ['monthly', 'half_yearly']);
  assert.equal(october[1].sent, 3, 'Oct-Mar is unpaid for all three 6-monthly members');
  assert.match(remindersFor(ids.halfPaid)[0].message, /Oct 2030 - Mar 2031/);
  db.close();
});

tc({
  id: 'AUTO-04',
  title: 'Automatic reminders appear in the member\'s Notices and in the Reminder Log as automatic',
  steps: ['Run the check for the 5th of this month on the sample data', 'a103 (unpaid) and a101 (paid) open Notices', 'Chairman opens Reminder Log'],
  expected: 'a103 sees an automatic monthly reminder; a101 does not. The log shows it with sender "Automatic".',
}, async () => {
  const now = new Date();
  const runs = runAutoReminders(server.db, new Date(now.getFullYear(), now.getMonth(), 5, 9));
  assert.ok(runs.length >= 1);
  const member = await login('a103', 'test-member-pw');
  const notices = (await (await member.get('/api/my/notices')).json()).notices;
  assert.ok(notices.some((n) => n.sent_by === null && /monthly maintenance/.test(n.message)));
  const paidUp = await login('a101', 'test-member-pw');
  const paidNotices = (await (await paidUp.get('/api/my/notices')).json()).notices;
  assert.ok(!paidNotices.some((n) => /monthly maintenance/.test(n.message)));
  const chairman = await login('chairman', 'test-chair-pw');
  const log = (await (await chairman.get('/api/finance/reminders')).json()).reminders;
  assert.ok(log.some((r) => r.sent_by === null && r.flat_no === 'A-103'));
});

// ---------------- User Management ----------------

tc({
  id: 'USR-02',
  title: 'Admin sets each resident\'s payment option (monthly / 6-monthly)',
  steps: ['Admin opens Users', 'Sets a101 to "yearly"', 'Sets a101 to 6-monthly, then back to monthly'],
  expected: 'a101 is monthly and a104 is 6-monthly in sample data. "yearly" is refused (400). Changes are saved.',
}, async () => {
  const admin = await login('admin', 'test-admin-pw');
  const users = (await (await admin.get('/api/users')).json()).users;
  const a101 = users.find((u) => u.username === 'a101');
  assert.equal(a101.payment_plan, 'monthly');
  assert.equal(users.find((u) => u.username === 'a104').payment_plan, 'half_yearly');
  assert.equal((await admin.send('PUT', `/api/users/${a101.id}`, { payment_plan: 'yearly' })).status, 400);
  const res = await admin.send('PUT', `/api/users/${a101.id}`, { payment_plan: 'half_yearly' });
  assert.equal((await res.json()).user.payment_plan, 'half_yearly');
  assert.equal((await admin.send('PUT', `/api/users/${a101.id}`, { payment_plan: 'monthly' })).status, 200);
});

// ---------------- Financial Health & Published Reports ----------------

tc({
  id: 'FIN-02',
  title: 'Published reports never show 100% collection while bills are pending',
  steps: ['Member opens Financial Reports (two sample reports: May-Jul and Aug-Oct)'],
  expected: 'May-Jul: 100%, nothing pending, 0 flats with unpaid bills. Aug-Oct: below 100%, amount pending, 4 or more flats with unpaid bills. Every month shows 100% only if nothing is pending.',
}, async () => {
  const member = await login('a101', 'test-member-pw');
  const { reports } = await (await member.get('/api/reports')).json();
  assert.equal(reports.length, 2);
  const [latest, first] = reports.sort((a, b) => b.period_from.localeCompare(a.period_from));
  assert.equal(first.summary.collection_rate, 100);
  assert.equal(first.summary.pending, 0);
  assert.equal(first.summary.flats_with_pending, 0);
  assert.ok(latest.summary.collection_rate < 100);
  assert.ok(latest.summary.pending > 0);
  assert.ok(latest.summary.flats_with_pending >= 4);
  for (const r of reports) {
    for (const m of r.summary.monthly) assert.equal(m.collection_rate === 100, m.pending === 0, `${r.title} ${m.period}`);
  }
});

// ---------------- Receipts ----------------

function checkPdfStructure(buf) {
  const s = buf.toString('latin1');
  assert.ok(s.startsWith('%PDF-1.4'));
  assert.ok(s.trimEnd().endsWith('%%EOF'));
  const xrefAt = Number(/startxref\n(\d+)/.exec(s)[1]);
  assert.equal(s.slice(xrefAt, xrefAt + 4), 'xref', 'startxref points at the xref table');
  const offsets = [...s.slice(xrefAt).matchAll(/^(\d{10}) 00000 n $/gm)].map((m) => Number(m[1]));
  assert.equal(offsets.length, 6);
  offsets.forEach((o, i) => assert.equal(s.slice(o, o + `${i + 1} 0 obj`.length), `${i + 1} 0 obj`));
  return s;
}

tc({
  id: 'RCT-01',
  title: 'Member sees their receipts and downloads a valid PDF',
  steps: ['a101 opens My Receipts', 'Downloads the newest receipt'],
  expected: '6 receipts numbered R-xxxxxx. The download is a valid PDF file named Receipt-R-…-A-101-YYYY-MM.pdf showing receipt number, member name, Rs. 2,500.00 and society name.',
}, async () => {
  const member = await login('a101', 'test-member-pw');
  const { receipts } = await (await member.get('/api/my/receipts')).json();
  assert.equal(receipts.length, 6);
  assert.match(receipts[0].receipt_no, /^R-\d{6}$/);

  const res = await member.get(`/api/receipts/${receipts[0].id}/pdf`);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('content-type'), 'application/pdf');
  assert.match(res.headers.get('content-disposition'), /attachment; filename="Receipt-R-\d{6}-A-101-\d{4}-\d{2}\.pdf"/);
  const pdf = checkPdfStructure(Buffer.from(await res.arrayBuffer()));
  assert.ok(pdf.includes(`(${receipts[0].receipt_no})`));
  assert.ok(pdf.includes('(Amit Patel)'));
  assert.ok(pdf.includes('(Rs. 2,500.00)'));
  assert.ok(pdf.includes('(Green Valley Co-operative Housing Society)'));
});

tc({
  id: 'RCT-02',
  title: 'PDF receipt shows the UTR number, UPI transaction number or cheque number for the payment mode',
  steps: [
    'a101 downloads one receipt for each payment mode in the sample data (Bank Transfer, UPI, Cheque, Cash)',
    'Read the PDF text',
  ],
  expected: 'Bank Transfer receipt has "UTR number" and the UTR; UPI receipt has "UPI transaction number" and the number; Cheque receipt has "Cheque number" and the 6-digit number; Cash receipt has no number row. The old generic "Reference" label is gone.',
}, async () => {
  const member = await login('a101', 'test-member-pw');
  const { receipts } = await (await member.get('/api/my/receipts')).json();
  const byMode = Object.fromEntries(receipts.map((r) => [r.mode, r]));
  const expected = { 'Bank Transfer': 'UTR number', UPI: 'UPI transaction number', Cheque: 'Cheque number' };
  for (const [mode, label] of Object.entries(expected)) {
    const r = byMode[mode];
    assert.ok(r && r.reference, `sample data has a ${mode} payment with a number`);
    const pdf = checkPdfStructure(Buffer.from(await (await member.get(`/api/receipts/${r.id}/pdf`)).arrayBuffer()));
    assert.ok(pdf.includes(`(${label})`), `${mode}: label "${label}"`);
    assert.ok(pdf.includes(`(${r.reference})`), `${mode}: number ${r.reference}`);
    assert.ok(!pdf.includes('(Reference)'));
  }
  assert.match(byMode.Cheque.reference, /^\d{6}$/);
  assert.match(byMode.UPI.reference, /^\d{12}$/);
  assert.match(byMode['Bank Transfer'].reference, /^UTR\d+$/);

  const cash = checkPdfStructure(Buffer.from(await (await member.get(`/api/receipts/${byMode.Cash.id}/pdf`)).arrayBuffer()));
  assert.ok(cash.includes('(Cash)'));
  assert.ok(!cash.includes('(Cash memo number)') && !cash.includes('(Reference)'));
});

tc({
  id: 'RCT-03',
  title: 'Receipt access: members only their own; Chairman/Secretary any; Admin none',
  steps: ['a102 opens a101\'s receipt', 'Secretary and Chairman open it', 'Admin opens it', 'Open it without logging in'],
  expected: 'a102: not found (404). Secretary and Chairman: 200. Admin: 403. Logged out: 401.',
}, async () => {
  const a101 = await login('a101', 'test-member-pw');
  const { receipts } = await (await a101.get('/api/my/receipts')).json();
  const id = receipts[0].id;
  assert.equal((await (await login('a102', 'test-member-pw')).get(`/api/receipts/${id}/pdf`)).status, 404);
  assert.equal((await (await login('secretary', 'test-sec-pw')).get(`/api/receipts/${id}/pdf`)).status, 200);
  assert.equal((await (await login('chairman', 'test-chair-pw')).get(`/api/receipts/${id}/pdf`)).status, 200);
  assert.equal((await (await login('admin', 'test-admin-pw')).get(`/api/receipts/${id}/pdf`)).status, 403);
  assert.equal((await fetch(`${base}/api/receipts/${id}/pdf`)).status, 401);
});

tc({
  id: 'RCT-04',
  title: 'A newly recorded payment gets a receipt showing the amount, cheque number and remaining balance',
  steps: ['Secretary records Rs 1,000 by cheque 654321 for C-101', 'C-101 opens My Receipts and downloads the new receipt'],
  expected: 'New receipt shows Rs. 1,000.00, "Cheque number 654321" and the balance left for that month. Every payment has a receipt number.',
}, async () => {
  const sec = await login('secretary', 'test-sec-pw');
  const dues = (await (await sec.get('/api/finance/dues?status=pending')).json()).dues;
  const due = dues.find((d) => d.flat_no === 'C-101');
  const today = new Date().toISOString().slice(0, 10);
  const r = await sec.send('POST', '/api/finance/payments', { due_id: due.id, amount: 1000, paid_on: today, mode: 'Cheque', reference: '654321' });
  assert.equal(r.status, 200);

  const member = await login('c101', 'test-member-pw');
  const { receipts } = await (await member.get('/api/my/receipts')).json();
  const newest = receipts.find((x) => x.amount === 1000);
  assert.ok(newest);
  const pdf = checkPdfStructure(Buffer.from(await (await member.get(`/api/receipts/${newest.id}/pdf`)).arrayBuffer()));
  assert.ok(pdf.includes('(Rs. 1,000.00)'));
  assert.ok(pdf.includes('(Cheque number)') && pdf.includes('(654321)'));
  assert.ok(pdf.includes(`(Rs. ${(due.pending - 1000).toLocaleString('en-IN', { minimumFractionDigits: 2 })})`), 'balance after payment');

  const payments = (await (await sec.get('/api/finance/payments')).json()).payments;
  assert.ok(payments.every((p) => /^R-\d{6}$/.test(p.receipt_no)));
});
