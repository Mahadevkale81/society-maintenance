'use strict';
const { before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { createApp } = require('../src/app');
const { openDb } = require('../src/db');
const { seed } = require('../src/seed');
const { TEST_PASSWORDS, TEST_SECRET_KEY } = require('./support/passwords');
const { addMonths, currentPeriod } = require('../src/util');
const { tc } = require('./support/testcase');

let server;
let base;
let tmpDir;

before(async () => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'society-test-'));
  const dbFile = path.join(tmpDir, 'test.db');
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

// Minimal client that keeps the session cookie.
function client() {
  let cookie = '';
  const call = async (method, url, body) => {
    const headers = {};
    if (cookie) headers.cookie = cookie;
    if (body !== undefined) headers['content-type'] = 'application/json';
    const res = await fetch(base + url, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    const setCookie = res.headers.get('set-cookie');
    if (setCookie) cookie = setCookie.split(';')[0];
    const data = await res.json().catch(() => null);
    return { status: res.status, data };
  };
  return {
    get: (url) => call('GET', url),
    post: (url, body = {}) => call('POST', url, body),
    put: (url, body = {}) => call('PUT', url, body),
    async login(username, password) {
      const r = await call('POST', '/api/login', { username, password });
      assert.equal(r.status, 200, `login ${username}: ${JSON.stringify(r.data)}`);
      return r.data.user;
    },
  };
}

async function as(username, password) {
  const c = client();
  c.user = await c.login(username, password);
  return c;
}

const today = () => new Date().toISOString().slice(0, 10);

// ---------------- Login & Access Control ----------------

tc({
  id: 'AUTH-01',
  title: 'Login rejects a wrong password and works for every role',
  steps: ['Log in as admin with a wrong password', 'Log in as admin, chairman, secretary and member a101 with correct passwords'],
  expected: 'Wrong password is refused (401). Each correct login returns the right role and never returns the password hash.',
}, async () => {
  const c = client();
  assert.equal((await c.post('/api/login', { username: 'admin', password: 'wrong' })).status, 401);
  for (const [u, p, role] of [['admin', 'test-admin-pw', 'admin'], ['chairman', 'test-chair-pw', 'chairman'],
    ['secretary', 'test-sec-pw', 'secretary'], ['a101', 'test-member-pw', 'member']]) {
    const user = await client().login(u, p);
    assert.equal(user.role, role);
    assert.equal(user.password_hash, undefined, 'password hash must never be returned');
  }
});

tc({
  id: 'AUTH-02',
  title: 'Requests without logging in are refused',
  steps: ['Without logging in, open My Maintenance, Users and Financial Health data'],
  expected: 'All are refused with 401 (Please log in).',
}, async () => {
  assert.equal((await client().get('/api/my/dues')).status, 401);
  assert.equal((await client().get('/api/users')).status, 401);
  assert.equal((await client().get('/api/finance/summary?from=2026-01&to=2026-02')).status, 401);
});

tc({
  id: 'AUTH-03',
  title: 'Each role can only reach its own areas',
  steps: [
    'Admin opens Users, Settings and Financial Health',
    'Chairman and Secretary open Financial Health, Dues, Defaulters, Users and Settings',
    'Member opens My Maintenance, Financial Reports, Users, Dues, record payment and group reminder',
  ],
  expected: 'Admin: users and settings only. Chairman/Secretary: finance only, not users or settings. Member: own data and reports only (403 elsewhere).',
}, async () => {
  const admin = await as('admin', 'test-admin-pw');
  const chairman = await as('chairman', 'test-chair-pw');
  const secretary = await as('secretary', 'test-sec-pw');
  const member = await as('a101', 'test-member-pw');
  const range = `?from=${addMonths(currentPeriod(), -5)}&to=${currentPeriod()}`;

  assert.equal((await admin.get('/api/users')).status, 200);
  assert.equal((await admin.get('/api/settings')).status, 200);
  assert.equal((await admin.get(`/api/finance/summary${range}`)).status, 403);

  for (const fin of [chairman, secretary]) {
    assert.equal((await fin.get(`/api/finance/summary${range}`)).status, 200);
    assert.equal((await fin.get('/api/finance/dues')).status, 200);
    assert.equal((await fin.get('/api/finance/defaulters')).status, 200);
    assert.equal((await fin.get('/api/users')).status, 403);
    assert.equal((await fin.put('/api/settings', {})).status, 403);
  }

  assert.equal((await member.get('/api/my/dues')).status, 200);
  assert.equal((await member.get('/api/reports')).status, 200);
  assert.equal((await member.get('/api/users')).status, 403);
  assert.equal((await member.get('/api/finance/dues')).status, 403);
  assert.equal((await member.post('/api/finance/payments', { due_id: 1, amount: 1 })).status, 403);
  assert.equal((await member.post('/api/finance/reminders/group')).status, 403);
});

tc({
  id: 'AUTH-05',
  title: 'Users can change their own password and other sessions are invalidated',
  steps: ['Log in as a101 in two sessions', 'Reject an incorrect current password and a too-short new password', 'Change the password', 'Verify the active session works, the other session ends, and the new password works'],
  expected: 'Password changes require the current password and a 6-128 character replacement. Existing data is untouched.',
}, async () => {
  const unauthenticated = client();
  assert.equal((await unauthenticated.post('/api/me/password', {
    current_password: 'test-member-pw', new_password: 'another123',
  })).status, 401);

  const current = await as('a101', 'test-member-pw');
  const other = await as('a101', 'test-member-pw');
  const before = (await current.get('/api/me')).data.user;
  assert.equal((await current.post('/api/me/password', {
    current_password: 'wrong', new_password: 'another123',
  })).status, 400);
  assert.equal((await current.post('/api/me/password', {
    current_password: 'test-member-pw', new_password: 'short',
  })).status, 400);
  assert.equal((await current.post('/api/me/password', {
    current_password: 'x'.repeat(129), new_password: 'another123',
  })).status, 400);

  assert.equal((await current.post('/api/me/password', {
    current_password: 'test-member-pw', new_password: 'another123',
  })).status, 200);
  const after = await current.get('/api/me');
  assert.equal(after.status, 200, 'the current session remains active');
  assert.deepEqual(after.data.user, before, 'only the password changes');
  assert.equal((await other.get('/api/me')).status, 401, 'other sessions are invalidated');
  assert.equal((await client().post('/api/login', { username: 'a101', password: 'test-member-pw' })).status, 401);
  assert.equal((await client().post('/api/login', { username: 'a101', password: 'another123' })).status, 200);
  assert.equal((await client().post('/api/login', { username: 'admin', password: 'test-admin-pw' })).status, 200,
    'other users retain their existing passwords');

  assert.equal((await current.post('/api/me/password', {
    current_password: 'another123', new_password: 'test-member-pw',
  })).status, 200, 'restore the seeded test password');
});

tc({
  id: 'AUTH-06',
  title: 'Forgot password sends a one-time code to the registered email',
  steps: ['Request recovery for an unknown username and a real account', 'Receive the code via the configured email server', 'Exhaust attempts, request a fresh code, reset the password, and verify the code cannot be reused'],
  expected: 'Requests do not disclose account existence. Codes expire, allow five attempts and are single-use; resetting a password ends all account sessions.',
}, async () => {
  const receivedCodes = [];
  const codeWaiters = [];
  const waitForCode = () => {
    if (receivedCodes.length) return Promise.resolve(receivedCodes.shift());
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('Timed out waiting for recovery email')), 5000);
      codeWaiters.push((code) => {
        clearTimeout(timeout);
        resolve(code);
      });
    });
  };
  let dataBuffer = '';
  let readingData = false;
  let smtp;
  let setting;
  let original;
  smtp = net.createServer((socket) => {
    socket.write('220 test smtp\r\n');
    socket.on('data', (chunk) => {
      dataBuffer += chunk.toString('utf8');
      while (dataBuffer.includes('\r\n')) {
        if (readingData) {
          const end = dataBuffer.indexOf('\r\n.\r\n');
          if (end < 0) return;
          const message = dataBuffer.slice(0, end);
          dataBuffer = dataBuffer.slice(end + 5);
          readingData = false;
          const encoded = message.split('\r\n\r\n').slice(1).join('\r\n\r\n').replace(/\r\n/g, '');
          const text = Buffer.from(encoded, 'base64').toString('utf8');
          const code = text.match(/recovery code is: (\d{12})/)?.[1];
          if (code) {
            const resolve = codeWaiters.shift();
            if (resolve) resolve(code);
            else receivedCodes.push(code);
          }
          socket.write('250 email accepted\r\n');
          continue;
        }
        const end = dataBuffer.indexOf('\r\n');
        const line = dataBuffer.slice(0, end);
        dataBuffer = dataBuffer.slice(end + 2);
        if (line.startsWith('EHLO')) socket.write('250-test smtp\r\n250 ok\r\n');
        else if (line === 'DATA') {
          readingData = true;
          socket.write('354 send email\r\n');
        } else if (line === 'QUIT') socket.write('221 bye\r\n');
        else socket.write('250 ok\r\n');
      }
    });
  });

  try {
    const unknownWithoutEmail = await client().post('/api/password-reset/request', { username: 'missing-user' });
    const knownWithoutEmail = await client().post('/api/password-reset/request', { username: 'a101' });
    assert.deepEqual(knownWithoutEmail.data, unknownWithoutEmail.data, 'recovery requires configured email delivery');
    assert.equal(knownWithoutEmail.data.email_configured, false);
    const a101 = server.db.prepare('SELECT id FROM users WHERE username = ?').get('a101');
    assert.equal(server.db.prepare('SELECT user_id FROM password_reset_codes WHERE user_id = ?').get(a101.id), undefined);

    await new Promise((resolve, reject) => {
      smtp.once('error', reject);
      smtp.listen(0, '127.0.0.1', resolve);
    });
    setting = server.db.prepare('UPDATE settings SET value = ? WHERE key = ?');
    original = Object.fromEntries(server.db.prepare(
      "SELECT key, value FROM settings WHERE key IN ('smtp_host', 'smtp_port', 'smtp_security', 'smtp_user', 'smtp_password', 'smtp_from')",
    ).all().map((row) => [row.key, row.value]));
    const smtpSettings = {
      smtp_host: '127.0.0.1',
      smtp_port: String(smtp.address().port),
      smtp_security: 'none',
      smtp_user: '',
      smtp_password: '',
      smtp_from: 'admin@example.com',
    };
    for (const [key, value] of Object.entries(smtpSettings)) setting.run(value, key);

    const unknown = await client().post('/api/password-reset/request', { username: 'missing-user' });
    const known = await client().post('/api/password-reset/request', { username: 'a101' });
    assert.equal(unknown.status, 200);
    assert.equal(known.data.email_configured, true);
    assert.deepEqual(known.data, unknown.data, 'unknown and known account requests have the same response');
    const recoveryCode = await waitForCode();
    assert.match(recoveryCode, /^\d{12}$/);

    const throttled = await client().post('/api/password-reset/request', { username: 'a101' });
    assert.deepEqual(throttled.data, known.data, 'requests are throttled without disclosing account state');
    const activeSession = await as('a101', 'test-member-pw');
    const wrongCode = String((BigInt(recoveryCode) + 1n) % 1_000_000_000_000n).padStart(12, '0');
    for (let attempt = 0; attempt < 5; attempt++) {
      assert.equal((await client().post('/api/password-reset/complete', {
        username: 'a101', code: wrongCode, new_password: 'recovered1',
      })).status, 400);
    }
    assert.equal((await client().post('/api/password-reset/complete', {
      username: 'a101', code: recoveryCode, new_password: 'recovered1',
    })).status, 400, 'the code is unusable after five failed attempts');

    const retry = await client().post('/api/password-reset/request', { username: 'a101' });
    assert.deepEqual(retry.data, known.data);
    const nextCode = await waitForCode();
    assert.equal((await client().post('/api/password-reset/complete', {
      username: 'a101', code: nextCode, new_password: 'short',
    })).status, 400);
    assert.equal((await client().post('/api/password-reset/complete', {
      username: 'a101', code: nextCode, new_password: 'recovered1',
    })).status, 200);
    assert.equal((await activeSession.get('/api/me')).status, 401, 'password reset invalidates sessions');
    assert.equal((await client().post('/api/password-reset/complete', {
      username: 'a101', code: nextCode, new_password: 'recovered2',
    })).status, 400, 'recovery code is single-use');
    assert.equal((await client().post('/api/login', { username: 'a101', password: 'recovered1' })).status, 200);

    const restored = await as('a101', 'recovered1');
    assert.equal((await restored.post('/api/me/password', {
      current_password: 'recovered1', new_password: 'test-member-pw',
    })).status, 200, 'restore seeded test account password');

    setting.run('127.0.0.1', 'smtp_host');
    setting.run('1', 'smtp_port');
    setting.run('none', 'smtp_security');
    const failedDelivery = await client().post('/api/password-reset/request', { username: 'admin' });
    assert.equal(failedDelivery.status, 200, 'failed delivery does not reveal account information');
    assert.equal(failedDelivery.data.email_configured, true);
    const admin = server.db.prepare('SELECT id FROM users WHERE username = ?').get('admin');
    assert.equal(server.db.prepare('SELECT attempts FROM password_reset_codes WHERE user_id = ?').get(admin.id).attempts, 5,
      'a code cannot be used when its delivery failed');
  } finally {
    if (setting && original) {
      for (const [key, value] of Object.entries(original)) setting.run(value, key);
    }
    if (smtp.listening) await new Promise((resolve) => smtp.close(resolve));
  }
});

// ---------------- Maintenance Bills & Payments ----------------

tc({
  id: 'BILL-01',
  title: 'Member sees only their own bills with the correct pending amount',
  steps: ['Log in as a103 (3 unpaid months) and open My Maintenance', 'Log in as a101 (fully paid)'],
  expected: 'a103 sees 6 own bills, Rs 7,500 pending over 3 months, older months overdue. a101 has nothing pending.',
}, async () => {
  const member = await as('a103', 'test-member-pw');
  const { data } = await member.get('/api/my/dues');
  assert.equal(data.dues.length, 6);
  assert.ok(data.dues.every((d) => d.user_id === member.user.id));
  assert.equal(data.total_pending, 7500);
  assert.equal(data.months_pending, 3);
  assert.ok(data.overdue_pending >= 5000, 'at least the two older unpaid months are overdue');

  const paidUp = await as('a101', 'test-member-pw');
  assert.equal((await paidUp.get('/api/my/dues')).data.total_pending, 0);
});

tc({
  id: 'BILL-02',
  title: 'Recording a payment reduces the pending amount; overpayment is refused',
  steps: ['Secretary opens C-101 pending bill', 'Records more than pending', 'Records an unknown mode', 'Records Rs 1,000 cash'],
  expected: 'Overpayment and unknown mode refused (400). Rs 1,000 cash accepted; pending drops by 1,000 and status becomes partial.',
}, async () => {
  const sec = await as('secretary', 'test-sec-pw');
  const { data } = await sec.get('/api/finance/dues?status=pending');
  const due = data.dues.find((d) => d.flat_no === 'C-101');
  assert.ok(due);

  const over = await sec.post('/api/finance/payments', { due_id: due.id, amount: due.pending + 1, paid_on: today(), mode: 'UPI', reference: '612345678901' });
  assert.equal(over.status, 400);
  const badMode = await sec.post('/api/finance/payments', { due_id: due.id, amount: 100, paid_on: today(), mode: 'Bitcoin' });
  assert.equal(badMode.status, 400);

  const ok = await sec.post('/api/finance/payments', { due_id: due.id, amount: 1000, paid_on: today(), mode: 'Cash' });
  assert.equal(ok.status, 200);
  assert.equal(ok.data.due.pending, due.pending - 1000);
  assert.equal(ok.data.due.status, 'partial');
});

tc({
  id: 'BILL-03',
  title: 'Recording a payment requires the UTR / UPI transaction / cheque number for that mode',
  steps: [
    'Secretary records a Bank Transfer without UTR, a UPI payment without transaction number, a cheque with a 5-digit number',
    'Secretary records a cheque with number 123456',
  ],
  expected: 'Missing or invalid numbers are refused (400) with the right field name. The valid cheque payment is saved with its number.',
}, async () => {
  const sec = await as('secretary', 'test-sec-pw');
  const due = (await sec.get('/api/finance/dues?status=pending')).data.dues.find((d) => d.flat_no === 'C-101');
  const pay = (body) => sec.post('/api/finance/payments', { due_id: due.id, amount: 100, paid_on: today(), ...body });

  const bank = await pay({ mode: 'Bank Transfer' });
  assert.equal(bank.status, 400);
  assert.match(bank.data.error, /UTR number is required/);
  const upi = await pay({ mode: 'UPI', reference: '' });
  assert.equal(upi.status, 400);
  assert.match(upi.data.error, /UPI transaction number is required/);
  const cheque = await pay({ mode: 'Cheque', reference: '12345' });
  assert.equal(cheque.status, 400);
  assert.match(cheque.data.error, /Cheque number must be 6 digits/);

  assert.equal((await pay({ mode: 'Cheque', reference: '123456' })).status, 200);
  const payments = (await sec.get('/api/finance/payments')).data.payments;
  assert.equal(payments[0].mode, 'Cheque');
  assert.equal(payments[0].reference, '123456');
});

tc({
  id: 'BILL-04',
  title: 'Chairman and Secretary are residents with their own flat, bills, receipts and notices',
  steps: [
    'Chairman opens My Maintenance, receipts, notices and payment info',
    'Secretary opens the Dues list',
    'Secretary tries to record a payment for the Secretary\'s own flat',
    'Admin creates a chairman without a flat, and a member in the chairman\'s flat',
  ],
  expected: 'Chairman has flat A-201 with 6 bills and 6 receipts; both committee flats are in the dues list; recording own payment is refused (403); flat is required and cannot be shared; admin has no flat pages.',
}, async () => {
  const chairman = await as('chairman', 'test-chair-pw');
  assert.equal(chairman.user.flat_no, 'A-201');
  const mine = (await chairman.get('/api/my/dues')).data;
  assert.equal(mine.dues.length, 6);
  assert.ok(mine.dues.every((d) => d.flat_no === 'A-201' && d.user_id === chairman.user.id));
  assert.equal((await chairman.get('/api/my/receipts')).data.receipts.length, 6);
  assert.equal((await chairman.get('/api/my/notices')).status, 200);
  assert.equal((await chairman.get('/api/my/payment-info')).status, 200);

  const sec = await as('secretary', 'test-sec-pw');
  assert.equal(sec.user.flat_no, 'B-201');
  const flats = new Set((await sec.get('/api/finance/dues')).data.dues.map((d) => d.flat_no));
  assert.ok(flats.has('A-201') && flats.has('B-201'), 'committee flats appear in the dues list');

  const ownDue = (await sec.get('/api/my/dues')).data.dues[0];
  const own = await sec.post('/api/finance/payments', { due_id: ownDue.id, amount: 1, paid_on: today(), mode: 'Cash' });
  assert.equal(own.status, 403);

  const admin = await as('admin', 'test-admin-pw');
  assert.equal((await admin.post('/api/users', { username: 'chair2', password: 'secret1', full_name: 'No Flat', role: 'chairman' })).status, 400, 'flat required');
  assert.equal((await admin.post('/api/users', { username: 'm202', password: 'secret1', full_name: 'Dup', role: 'member', flat_no: 'A-201' })).status, 409, "chairman's flat is taken");
  assert.equal((await admin.get('/api/my/dues')).status, 403, 'admin is not a resident');
});

// ---------------- Defaulters & Reminders ----------------

tc({
  id: 'REM-01',
  title: 'Defaulter list, group reminder and one-to-one reminder reach the right people',
  steps: [
    'Chairman opens the defaulter list',
    'Sends a group reminder',
    'Sends a one-to-one reminder to A-103, and tries one to fully-paid A-101',
    'A-103 and A-101 open Notices; Chairman opens Reminder Log',
  ],
  expected: 'A-103 is a defaulter, A-101 is not. Group reminder reaches all 12 residents. One-to-one to A-101 is refused. A-103 sees both messages; A-101 sees only the group one. The log records the one-to-one reminder.',
}, async () => {
  const chairman = await as('chairman', 'test-chair-pw');
  const { data } = await chairman.get('/api/finance/defaulters');
  const flats = data.defaulters.map((d) => d.flat_no);
  assert.ok(flats.includes('A-103'));
  assert.ok(!flats.includes('A-101'));
  assert.match(data.group_preview, /A-103/);

  const group = await chairman.post('/api/finance/reminders/group', { message: 'GROUP-TEST defaulter list' });
  assert.equal(group.status, 200);
  assert.equal(group.data.recipients, 12, '10 members + chairman + secretary');

  const a103 = data.defaulters.find((d) => d.flat_no === 'A-103');
  const one = await chairman.post('/api/finance/reminders/individual', { user_id: a103.user_id, message: 'PERSONAL-TEST for A-103' });
  assert.equal(one.status, 200);

  const a101 = await as('a101', 'test-member-pw');
  const notPaying = await chairman.post('/api/finance/reminders/individual', { user_id: a101.user.id });
  assert.equal(notPaying.status, 400, 'cannot send a defaulter reminder to a member with no overdue dues');

  const defaulterNotices = (await (await as('a103', 'test-member-pw')).get('/api/my/notices')).data.notices.map((n) => n.message);
  assert.ok(defaulterNotices.includes('GROUP-TEST defaulter list'));
  assert.ok(defaulterNotices.includes('PERSONAL-TEST for A-103'));

  const otherNotices = (await a101.get('/api/my/notices')).data.notices.map((n) => n.message);
  assert.ok(otherNotices.includes('GROUP-TEST defaulter list'));
  assert.ok(!otherNotices.includes('PERSONAL-TEST for A-103'), 'personal reminders stay private');

  const log = (await chairman.get('/api/finance/reminders')).data.reminders;
  assert.ok(log.some((r) => r.kind === 'individual' && r.flat_no === 'A-103'));
});

tc({
  id: 'REM-02',
  title: 'Paying all overdue bills removes a member from the defaulter list',
  steps: ['Secretary records UPI payments (with transaction numbers) for all of B-101\'s overdue bills', 'Open the defaulter list'],
  expected: 'Payments are accepted and B-101 is no longer listed as a defaulter.',
}, async () => {
  const sec = await as('secretary', 'test-sec-pw');
  const dues = (await sec.get('/api/finance/dues?status=overdue')).data.dues.filter((d) => d.flat_no === 'B-101');
  for (const [i, d] of dues.entries()) {
    const r = await sec.post('/api/finance/payments', { due_id: d.id, amount: d.pending, paid_on: today(), mode: 'UPI', reference: `61234567890${i}` });
    assert.equal(r.status, 200);
  }
  const flats = (await sec.get('/api/finance/defaulters')).data.defaulters.map((d) => d.flat_no);
  assert.ok(!flats.includes('B-101'));
});

// ---------------- Financial Health & Published Reports ----------------

tc({
  id: 'FIN-01',
  title: 'Financial health figures are consistent and a published report reaches residents',
  steps: [
    'Chairman opens Financial Health for the last 6 months',
    'Tries an invalid range (From after To)',
    'Publishes the report with notes',
    'Member b102 and the Secretary open Financial Reports and Notices',
  ],
  expected: 'Billed = 12 flats x 6 months x Rs 2,500; pending = billed - collected; net = received - expenses; 100% only when nothing is pending. Invalid range refused. Report shows publisher "Rajesh Sharma (Chairman)", notes, and a notice reaches all residents. No defaulter names in the report.',
}, async () => {
  const chairman = await as('chairman', 'test-chair-pw');
  const from = addMonths(currentPeriod(), -5);
  const to = currentPeriod();
  const { data } = await chairman.get(`/api/finance/summary?from=${from}&to=${to}`);
  const s = data.summary;
  assert.equal(s.billed, 12 * 6 * 2500, '10 members + chairman + secretary, 6 months');
  assert.equal(s.monthly.length, 6);
  assert.equal(Math.round((s.received - s.expenses) * 100), Math.round(s.net * 100));
  assert.equal(Math.round((s.billed - s.collected) * 100), Math.round(s.pending * 100));
  assert.equal(Math.round(s.monthly.reduce((t, m) => t + m.expenses, 0) * 100), Math.round(s.expenses * 100));
  assert.equal(Math.round(s.monthly.reduce((t, m) => t + m.pending, 0) * 100), Math.round(s.pending * 100));
  assert.ok(s.collection_rate > 0 && s.collection_rate < 100);
  assert.ok(s.flats_with_pending > 0);
  for (const x of [s, ...s.monthly]) {
    assert.equal(x.collection_rate === 100, x.pending === 0, `${x.period || 'total'}: 100% only when nothing is pending`);
    assert.equal(x.flats_with_pending === 0, x.pending === 0);
  }

  assert.equal((await chairman.get('/api/finance/summary?from=2026-05&to=2026-01')).status, 400);

  const pub = await chairman.post('/api/finance/reports', { title: 'Half-year health', notes: 'Test notes', from, to });
  assert.equal(pub.status, 200);

  const member = await as('b102', 'test-member-pw');
  const { reports } = (await member.get('/api/reports')).data;
  const mine = reports.find((r) => r.title === 'Half-year health');
  assert.ok(mine);
  assert.equal(mine.summary.billed, s.billed);
  assert.equal(mine.notes, 'Test notes');
  assert.equal(mine.published_by, 'Rajesh Sharma');
  assert.equal(mine.published_by_role, 'chairman');
  const notices = (await member.get('/api/my/notices')).data.notices;
  const notice = notices.find((n) => n.message.includes('"Half-year health"'));
  assert.ok(notice, 'publish notice reaches members');
  assert.equal(notice.kind, 'group');
  assert.match(notice.message, /published by Rajesh Sharma \(Chairman\)/);
  assert.match(notice.message, /Financial Reports/);
  const secNotices = (await (await as('secretary', 'test-sec-pw')).get('/api/my/notices')).data.notices;
  assert.ok(secNotices.some((n) => n.message.includes('"Half-year health"')), 'committee residents see it too');
  assert.equal(JSON.stringify(mine.summary).includes('A-103'), false, 'published report does not name defaulters');
});

// ---------------- Expenses ----------------

tc({
  id: 'EXP-01',
  title: 'Expenses record who was paid and the UTR / cheque / cash memo number',
  steps: [
    'Secretary adds expenses with: negative amount, future date, no payee, unknown mode, bank transfer without UTR, bad UTR, 5-digit cheque, cash without memo',
    'Adds valid cash (memo CM/2026/77), bank transfer (UTR) and cheque (400999) expenses',
    'Opens the expense list',
  ],
  expected: 'All invalid entries refused (400). Valid entries saved with payee, mode and number. Seeded security salary has a UTR; every cash expense has a cash memo number.',
}, async () => {
  const sec = await as('secretary', 'test-sec-pw');
  const baseExp = { spent_on: today(), category: 'Gardening', paid_to: 'Green Thumb Gardeners', description: 'Plants', amount: '750.50' };
  const post = (body) => sec.post('/api/finance/expenses', { ...baseExp, ...body });
  assert.equal((await post({ amount: -5, payment_mode: 'Cash', reference: 'CM-1' })).status, 400);
  assert.equal((await post({ spent_on: '2999-01-01', payment_mode: 'Cash', reference: 'CM-1' })).status, 400);
  assert.equal((await post({ paid_to: '', payment_mode: 'Cash', reference: 'CM-1' })).status, 400, 'paid to is required');
  assert.equal((await post({ payment_mode: 'Barter', reference: 'X' })).status, 400);
  assert.equal((await post({ payment_mode: 'Bank Transfer', reference: '' })).status, 400, 'UTR required for bank transfer');
  assert.equal((await post({ payment_mode: 'Bank Transfer', reference: 'UTR 12' })).status, 400);
  assert.equal((await post({ payment_mode: 'Cheque', reference: '12345' })).status, 400, 'cheque number is 6 digits');
  assert.equal((await post({ payment_mode: 'Cash', reference: '' })).status, 400, 'cash memo number required for cash');

  assert.equal((await post({ payment_mode: 'Cash', reference: 'cm/2026/77' })).status, 200);
  assert.equal((await post({ category: 'Security', paid_to: 'Guard Agency', payment_mode: 'Bank Transfer', reference: 'n12345678901', amount: 9000 })).status, 200);
  assert.equal((await post({ category: 'Repairs', paid_to: 'Plumber', payment_mode: 'Cheque', reference: '400999', amount: 1200 })).status, 200);

  const list = (await sec.get('/api/finance/expenses')).data.expenses;
  const cash = list.find((e) => e.reference === 'CM/2026/77');
  assert.equal(cash.payment_mode, 'Cash');
  assert.equal(cash.paid_to, 'Green Thumb Gardeners');
  assert.equal(cash.amount, 750.5);
  assert.ok(list.some((e) => e.payment_mode === 'Bank Transfer' && e.reference === 'N12345678901' && e.paid_to === 'Guard Agency'));
  assert.ok(list.some((e) => e.payment_mode === 'Cheque' && e.reference === '400999'));

  const salary = list.find((e) => e.category === 'Security' && e.paid_to === 'Sahyadri Security Services');
  assert.equal(salary.payment_mode, 'Bank Transfer');
  assert.match(salary.reference, /^UTR\d{12}$/);
  assert.ok(list.filter((e) => e.payment_mode === 'Cash').every((e) => e.reference));
});

// ---------------- User Management ----------------

tc({
  id: 'USR-01',
  title: 'Admin creates, deactivates and resets users; duplicates and self-lockout are prevented',
  steps: [
    'Admin creates member d101 (flat D-101)',
    'Tries duplicate username, duplicate flat, member without flat, 3-character password',
    'Resets d101 password, then deactivates d101',
    'Tries to remove own admin role and to deactivate self',
  ],
  expected: 'User created and can log in. Duplicates/invalid refused. Password reset logs out old sessions and new password works. Deactivated user cannot log in. Admin cannot lock themself out.',
}, async () => {
  const admin = await as('admin', 'test-admin-pw');
  const created = await admin.post('/api/users', { username: 'd101', password: 'secret1', full_name: 'Test Member', role: 'member', flat_no: 'D-101' });
  assert.equal(created.status, 200);
  assert.equal((await admin.post('/api/users', { username: 'd101', password: 'secret1', full_name: 'X', role: 'member', flat_no: 'D-102' })).status, 409);
  assert.equal((await admin.post('/api/users', { username: 'd102', password: 'secret1', full_name: 'X', role: 'member', flat_no: 'D-101' })).status, 409);
  assert.equal((await admin.post('/api/users', { username: 'd103', password: 'secret1', full_name: 'X', role: 'member' })).status, 400);
  assert.equal((await admin.post('/api/users', { username: 'd104', password: '123', full_name: 'X', role: 'admin' })).status, 400);

  const newMember = await as('d101', 'secret1');
  assert.equal((await newMember.get('/api/my/dues')).status, 200);

  const id = created.data.user.id;
  assert.equal((await admin.put(`/api/users/${id}`, { password: 'newpass1' })).status, 200);
  assert.equal((await newMember.get('/api/my/dues')).status, 401, 'password reset ends existing sessions');
  await as('d101', 'newpass1');

  assert.equal((await admin.put(`/api/users/${id}`, { active: false })).status, 200);
  assert.equal((await client().post('/api/login', { username: 'd101', password: 'newpass1' })).status, 401);

  assert.equal((await admin.put(`/api/users/${admin.user.id}`, { role: 'member', flat_no: 'Z-1' })).status, 400);
  assert.equal((await admin.put(`/api/users/${admin.user.id}`, { active: false })).status, 400);
});

// ---------------- Site Settings ----------------

tc({
  id: 'SET-01',
  title: 'Site settings drive generated bills; invalid settings are refused',
  steps: [
    'Admin saves due day 31 and maintenance 0',
    'Admin saves maintenance Rs 3,000, due day 5, new society name',
    'Secretary generates next month\'s bills twice',
  ],
  expected: 'Invalid values refused (400). New name shows for everyone. 12 bills of Rs 3,000 due on the 5th are created; generating again creates none.',
}, async () => {
  const admin = await as('admin', 'test-admin-pw');
  const { settings } = (await admin.get('/api/settings')).data;
  assert.equal((await admin.put('/api/settings', { ...settings, due_day: 31 })).status, 400);
  assert.equal((await admin.put('/api/settings', { ...settings, monthly_maintenance: 0 })).status, 400);
  const saved = await admin.put('/api/settings', { ...settings, monthly_maintenance: '3000', due_day: '5', society_name: 'Renamed Society' });
  assert.equal(saved.status, 200);

  const sec = await as('secretary', 'test-sec-pw');
  assert.equal((await sec.get('/api/me')).data.settings.society_name, 'Renamed Society');
  const period = addMonths(currentPeriod(), 1);
  const gen = await sec.post('/api/finance/dues/generate', { period });
  assert.equal(gen.status, 200);
  assert.equal(gen.data.created, 12);
  assert.equal((await sec.post('/api/finance/dues/generate', { period })).data.created, 0, 'generating twice does not duplicate bills');
  const bills = (await sec.get(`/api/finance/dues?period=${period}`)).data.dues;
  assert.ok(bills.every((b) => b.amount === 3000 && b.due_date === `${period}-05`));
});

// ---------------- Login & Access Control (security) ----------------

tc({
  id: 'AUTH-04',
  title: 'Web page is served and unsafe requests are blocked',
  steps: ['Open the home page and app script', 'Request files outside the web folder using ../ tricks', 'Post a login form from another site (non-JSON)'],
  expected: 'Page and script load (200). Files outside the web folder are not served (404). Non-JSON form post is refused (415).',
}, async () => {
  const page = await fetch(`${base}/`);
  assert.equal(page.status, 200);
  assert.match(await page.text(), /Society Maintenance/);
  assert.equal((await fetch(`${base}/app.js`)).status, 200);
  assert.equal((await fetch(`${base}/..%2fpackage.json`)).status, 404);
  assert.equal((await fetch(`${base}/%2e%2e/src/db.js`)).status, 404);

  const formPost = await fetch(`${base}/api/login`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: 'username=admin&password=test-admin-pw' });
  assert.equal(formPost.status, 415);
});

tc({
  id: 'AUTH-07',
  title: 'Repeated wrong passwords are paused; the session cookie is Secure when hosted on HTTPS',
  steps: [
    'Try to log in as secretary with a wrong password 10 times from one address',
    'Try once more with the correct password',
    'Log in as chairman (another username) from the same address',
    'Start the app with COOKIE_SECURE and TRUST_PROXY (hosting set-up) and log in through two different forwarded addresses',
  ],
  expected: 'The 11th attempt is refused with 429 "Too many failed login attempts" even with the right password; other usernames are not affected. Behind HTTPS the cookie carries the Secure flag, and the pause is counted per forwarded client address.',
}, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'society-limit-'));
  const dbFile = path.join(dir, 'limit.db');
  const db = openDb(dbFile);
  seed(db, TEST_PASSWORDS);
  db.close();
  const hosted = createApp({ dbFile, secretKey: TEST_SECRET_KEY, cookieSecure: true, trustProxy: true });
  await new Promise((resolve) => hosted.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${hosted.address().port}/api/login`;
  const login = (username, password, ip) => fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-forwarded-for': `203.0.113.9, ${ip}` },
    body: JSON.stringify({ username, password }),
  });
  try {
    for (let i = 0; i < 10; i++) assert.equal((await login('secretary', 'wrong-pass', '198.51.100.1')).status, 401);
    const blocked = await login('secretary', TEST_PASSWORDS.secretary, '198.51.100.1');
    assert.equal(blocked.status, 429);
    assert.match((await blocked.json()).error, /Too many failed login attempts/);

    const other = await login('chairman', TEST_PASSWORDS.chairman, '198.51.100.1');
    assert.equal(other.status, 200, 'another username is not affected');
    assert.match(other.headers.get('set-cookie'), /; Secure/);
    assert.match(other.headers.get('set-cookie'), /HttpOnly/);

    const elsewhere = await login('secretary', TEST_PASSWORDS.secretary, '198.51.100.2');
    assert.equal(elsewhere.status, 200, 'the pause applies to the address that failed');
  } finally {
    await new Promise((resolve) => hosted.close(resolve));
    fs.rmSync(dir, { recursive: true, force: true });
  }
  // Running locally (default): no Secure flag, so the cookie still works on http://127.0.0.1.
  const local = await fetch(`${base}/api/login`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: TEST_PASSWORDS.admin }),
  });
  assert.doesNotMatch(local.headers.get('set-cookie'), /Secure/);
});

tc({
  id: 'AUTH-08',
  title: 'First start on a hosting service creates an empty database with only one Admin',
  steps: [
    'Create the first database with a too-short ADMIN_INITIAL_PASSWORD',
    'Create it with a valid password, start the app and log in as that Admin',
    'Try to create it again over the existing database',
  ],
  expected: 'A short password is refused. The new database has exactly one user (Admin), no bills, payments or expenses, and the Admin can log in. An existing database is never overwritten.',
}, async () => {
  const { createInitialDb } = require('../src/setup');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'society-setup-'));
  const dbFile = path.join(dir, 'sub', 'society.db');
  assert.throws(() => createInitialDb(dbFile, { password: 'short' }), /10-128/);
  assert.equal(fs.existsSync(dbFile), false);
  createInitialDb(dbFile, { username: 'owner', password: 'First-Admin-Pass-1' });
  const fresh = createApp({ dbFile, secretKey: TEST_SECRET_KEY });
  await new Promise((resolve) => fresh.listen(0, '127.0.0.1', resolve));
  try {
    const counts = fresh.db.prepare(`SELECT (SELECT count(*) FROM users) AS users, (SELECT count(*) FROM dues) AS dues,
      (SELECT count(*) FROM payments) AS payments, (SELECT count(*) FROM expenses) AS expenses`).get();
    assert.deepEqual({ ...counts }, { users: 1, dues: 0, payments: 0, expenses: 0 });
    const res = await fetch(`http://127.0.0.1:${fresh.address().port}/api/login`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: 'owner', password: 'First-Admin-Pass-1' }),
    });
    assert.equal(res.status, 200);
    assert.equal((await res.json()).user.role, 'admin');
  } finally {
    await new Promise((resolve) => fresh.close(resolve));
  }
  assert.throws(() => createInitialDb(dbFile, { password: 'Another-Pass-123' }), /already exists/);
  fs.rmSync(dir, { recursive: true, force: true });
});