'use strict';
// Tests for member net banking payments, Secretary email notification and verification.
const { before, after } = require('node:test');
const { tc } = require('./support/testcase');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { createApp } = require('../src/app');
const { openDb } = require('../src/db');
const { seed } = require('../src/seed');
const { TEST_PASSWORDS, TEST_SECRET_KEY } = require('./support/passwords');

let tmpDir;
let server;
let base;
let smtp;
const mails = [];

// Fake SMTP server: accepts AUTH LOGIN with password "goodpass" and records messages.
function startFakeSmtp() {
  const srv = net.createServer((sock) => {
    let buf = '';
    let inData = false;
    let data = '';
    let authStep = 0;
    let msg = { to: [] };
    sock.write('220 fake smtp\r\n');
    sock.on('data', (chunk) => {
      buf += chunk.toString();
      let i;
      while ((i = buf.indexOf('\r\n')) >= 0) {
        const line = buf.slice(0, i);
        buf = buf.slice(i + 2);
        if (inData) {
          if (line === '.') {
            inData = false;
            mails.push({ ...msg, data });
            msg = { to: [] };
            data = '';
            sock.write('250 queued\r\n');
          } else data += `${line}\n`;
        } else if (authStep === 1) {
          msg.user = Buffer.from(line, 'base64').toString();
          authStep = 2;
          sock.write('334 UGFzc3dvcmQ6\r\n');
        } else if (authStep === 2) {
          authStep = 0;
          sock.write(Buffer.from(line, 'base64').toString() === 'goodpass' ? '235 ok\r\n' : '535 bad credentials\r\n');
        } else if (line.startsWith('EHLO')) sock.write('250-fake\r\n250 AUTH LOGIN\r\n');
        else if (line === 'AUTH LOGIN') { authStep = 1; sock.write('334 VXNlcm5hbWU6\r\n'); }
        else if (line.startsWith('MAIL FROM')) { msg.from = line; sock.write('250 ok\r\n'); }
        else if (line.startsWith('RCPT TO')) { msg.to.push(line); sock.write('250 ok\r\n'); }
        else if (line === 'DATA') { inData = true; sock.write('354 go ahead\r\n'); }
        else if (line === 'QUIT') sock.end('221 bye\r\n');
        else sock.write('500 unknown\r\n');
      }
    });
    sock.on('error', () => {});
  });
  return new Promise((resolve) => srv.listen(0, '127.0.0.1', () => resolve(srv)));
}

function mailBody(m) {
  const [, body] = m.data.split(/\n\n/);
  return Buffer.from(body.replace(/\s/g, ''), 'base64').toString('utf8');
}

before(async () => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'society-payments-'));
  const dbFile = path.join(tmpDir, 'seeded.db');
  const db = openDb(dbFile);
  seed(db, TEST_PASSWORDS);
  db.close();
  server = createApp({ dbFile, secretKey: TEST_SECRET_KEY });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
  smtp = await startFakeSmtp();
});

after(async () => {
  await new Promise((resolve) => server.close(resolve));
  await new Promise((resolve) => smtp.close(resolve));
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

async function login(username, password) {
  const res = await fetch(`${base}/api/login`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username, password }),
  });
  assert.equal(res.status, 200);
  const cookie = res.headers.get('set-cookie').split(';')[0];
  const call = async (method, url, body) => {
    const r = await fetch(base + url, {
      method, headers: { cookie, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: r.status, data: await r.json().catch(() => null), raw: r };
  };
  return { cookie, user: (await res.json()).user, get: (u) => call('GET', u), post: (u, b = {}) => call('POST', u, b), put: (u, b = {}) => call('PUT', u, b) };
}

async function waitFor(fn, ms = 5000) {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error('timed out');
    await new Promise((r) => setTimeout(r, 50));
  }
}

const today = () => new Date().toISOString().slice(0, 10);

async function oldestUnpaid(member) {
  const { dues } = (await member.get('/api/my/dues')).data;
  return dues.filter((d) => d.pending > 0 && !d.in_verification).sort((a, b) => a.period.localeCompare(b.period));
}

tc({
  id: 'SET-02',
  title: 'Admin saves bank account and email settings; the email password is never shown',
  steps: [
    'Admin saves an invalid IFSC, an invalid account number, and an email server without sender',
    'Admin saves email server settings with a password',
    'Saves again with the password left blank, then sends a test email',
    'Secretary tries to open Settings',
  ],
  expected: 'Invalid values refused (400). Password is stored but returned blank with "password set". Blank password keeps the saved one; test email is delivered with the saved login. Secretary is refused (403).',
}, async () => {
  const admin = await login('admin', 'test-admin-pw');
  const { settings } = (await admin.get('/api/settings')).data;
  assert.equal(settings.bank_ifsc, 'SMPL0001234');
  assert.equal(settings.smtp_password_set, false);

  assert.equal((await admin.put('/api/settings', { ...settings, bank_ifsc: 'BAD' })).status, 400);
  assert.equal((await admin.put('/api/settings', { ...settings, bank_account_number: '12ab' })).status, 400);
  assert.equal((await admin.put('/api/settings', { ...settings, smtp_host: 'smtp.example.com', smtp_from: '' })).status, 400);

  const smtpSettings = {
    ...settings, smtp_host: '127.0.0.1', smtp_port: String(smtp.address().port), smtp_security: 'none',
    smtp_user: 'society@example.com', smtp_password: 'goodpass', smtp_from: 'society@example.com',
  };
  const saved = await admin.put('/api/settings', smtpSettings);
  assert.equal(saved.status, 200);
  assert.equal(saved.data.settings.smtp_password, '');
  assert.equal(saved.data.settings.smtp_password_set, true);

  // Saving again with a blank password keeps the saved one.
  assert.equal((await admin.put('/api/settings', { ...smtpSettings, smtp_password: '' })).status, 200);
  const sent = await admin.post('/api/settings/test-email', { to: 'admin@example.com' });
  assert.equal(sent.status, 200, JSON.stringify(sent.data));
  assert.equal(mails.at(-1).user, 'society@example.com');
  assert.match(mailBody(mails.at(-1)), /Email notifications are working/);

  assert.equal((await (await login('secretary', 'test-sec-pw')).get('/api/settings')).status, 403);
});

tc({
  id: 'SET-04',
  title: 'The email (SMTP) password is stored encrypted in the database',
  steps: [
    'Admin saves an email password; read the raw value from the database',
    'Open a database that still holds a plain-text email password (older version)',
    'Open that database again with a different encryption key and look at Settings',
  ],
  expected: 'The stored value is AES-256-GCM ciphertext ("enc:v1:...") and does not contain the password. A plain-text password is encrypted when the app starts. With the wrong key the password counts as not set, so Admin must enter it again; nothing crashes.',
}, async () => {
  const secrets = require('../src/secrets');
  const admin = await login('admin', 'test-admin-pw');
  const { settings } = (await admin.get('/api/settings')).data;
  assert.equal((await admin.put('/api/settings', { ...settings, smtp_password: 'Secret-Pass-42' })).status, 200);
  const raw = server.db.prepare("SELECT value FROM settings WHERE key = 'smtp_password'").get().value;
  assert.match(raw, /^enc:v1:/);
  assert.ok(!raw.includes('Secret-Pass-42'), 'plain text must not appear in the database');
  assert.equal(secrets.decryptSecret(raw, TEST_SECRET_KEY), 'Secret-Pass-42');
  assert.notEqual(secrets.encryptSecret('Secret-Pass-42', TEST_SECRET_KEY), raw, 'a fresh IV is used for every save');

  // Older database with a plain-text password: encrypted on start-up.
  const legacyFile = path.join(tmpDir, 'legacy.db');
  const legacy = openDb(legacyFile);
  seed(legacy, TEST_PASSWORDS);
  legacy.prepare("UPDATE settings SET value = 'old-plain-pass' WHERE key = 'smtp_password'").run();
  legacy.close();
  const migrated = createApp({ dbFile: legacyFile, secretKey: TEST_SECRET_KEY });
  const migratedRaw = migrated.db.prepare("SELECT value FROM settings WHERE key = 'smtp_password'").get().value;
  migrated.db.close();
  assert.match(migratedRaw, /^enc:v1:/);
  assert.equal(secrets.decryptSecret(migratedRaw, TEST_SECRET_KEY), 'old-plain-pass');

  // Wrong key: the password is unreadable and reported as not set.
  const otherKey = secrets.parseKey(secrets.generateKey());
  assert.equal(secrets.decryptSecret(migratedRaw, otherKey), null);
  const wrong = createApp({ dbFile: legacyFile, secretKey: otherKey });
  await new Promise((resolve) => wrong.listen(0, '127.0.0.1', resolve));
  try {
    const res = await fetch(`http://127.0.0.1:${wrong.address().port}/api/login`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: 'test-admin-pw' }),
    });
    const cookie = res.headers.get('set-cookie').split(';')[0];
    const shown = await (await fetch(`http://127.0.0.1:${wrong.address().port}/api/settings`, { headers: { cookie } })).json();
    assert.equal(shown.settings.smtp_password_set, false);
    assert.equal(shown.settings.smtp_password, '');
  } finally {
    await new Promise((resolve) => wrong.close(resolve));
  }
  assert.throws(() => createApp({ dbFile: legacyFile, secretKey: 'too-short' }), /SETTINGS_ENCRYPTION_KEY/);
});

tc({
  id: 'SET-03',
  title: 'Test email diagnoses SMTP authentication failures without exposing credentials',
  steps: ['Admin attempts Gmail SMTP with missing authentication', 'Admin saves a wrong email password and sends a test email'],
  expected: 'Sending fails with an actionable 530/535 authentication message and never reveals encoded credentials (502).',
}, async () => {
  const admin = await login('admin', 'test-admin-pw');
  const { settings } = (await admin.get('/api/settings')).data;
  await admin.put('/api/settings', {
    ...settings, smtp_host: 'smtp.gmail.com', smtp_user: '', smtp_password: '',
    smtp_from: 'admin@example.com',
  });
  const missingAuth = await admin.post('/api/settings/test-email', { to: 'admin@example.com' });
  assert.equal(missingAuth.status, 502);
  assert.match(missingAuth.data.error, /Gmail SMTP requires authentication/);

  await admin.put('/api/settings', {
    ...settings, smtp_host: '127.0.0.1', smtp_port: String(smtp.address().port), smtp_security: 'none',
    smtp_user: 'society@example.com', smtp_password: 'wrongpass', smtp_from: 'society@example.com',
  });
  const r = await admin.post('/api/settings/test-email', { to: 'admin@example.com' });
  assert.equal(r.status, 502);
  assert.match(r.data.error, /SMTP authentication failed \(535\)/);
  assert.match(r.data.error, /bad credentials/);
  assert.equal(r.data.error.includes(Buffer.from('wrongpass').toString('base64')), false,
    'SMTP error must not expose the encoded password');
  await admin.put('/api/settings', {
    ...settings, smtp_host: '127.0.0.1', smtp_port: String(smtp.address().port), smtp_security: 'none',
    smtp_user: 'society@example.com', smtp_password: 'goodpass', smtp_from: 'society@example.com',
  });
});

tc({
  id: 'ONL-01',
  title: 'Member pays by net banking: details are checked, status shows verification in progress, Secretary is emailed',
  steps: [
    'a103 opens Pay and sees the society bank details',
    'Submits with: too-short UTR, UTR with spaces, more than pending, future date, another member\'s bill',
    'Submits a valid transfer with UTR utra1030001',
    'Tries to submit again for the same bill, and reuses the same UTR on another bill',
    'Check the email received and the defaulter list',
  ],
  expected: 'Invalid submissions refused. Valid one saved (UTR in capitals) with status pending; bill shows "verification in progress" and is not marked paid. Duplicate bill / UTR refused (409). Secretary gets an email with flat and UTR. The bill is not counted as overdue.',
}, async () => {
  const member = await login('a103', 'test-member-pw');
  const { bank } = (await member.get('/api/my/payment-info')).data;
  assert.equal(bank.account_number, '000123456789');

  const [due] = await oldestUnpaid(member);
  const bad = (body) => member.post('/api/my/payments', { due_id: due.id, amount: due.pending, paid_on: today(), reference: 'UTRA1030001', ...body });
  assert.equal((await bad({ reference: 'abc' })).status, 400);
  assert.equal((await bad({ reference: 'UTR 123-456' })).status, 400);
  assert.equal((await bad({ amount: due.pending + 1 })).status, 400);
  assert.equal((await bad({ paid_on: '2999-01-01' })).status, 400);

  const otherDue = (await (await login('a101', 'test-member-pw')).get('/api/my/dues')).data.dues[0];
  assert.equal((await bad({ due_id: otherDue.id })).status, 404, "cannot pay another member's bill");

  const mailCount = mails.length;
  const ok = await bad({ reference: 'utra1030001' });
  assert.equal(ok.status, 200);
  assert.equal(ok.data.submission.status, 'pending');
  assert.equal(ok.data.submission.reference, 'UTRA1030001');

  const after = (await member.get('/api/my/dues')).data.dues.find((d) => d.id === due.id);
  assert.equal(after.in_verification, true);
  assert.equal(after.status, 'unpaid', 'not paid until the Secretary confirms');
  assert.equal((await bad({ reference: 'UTRA1030002' })).status, 409, 'only one pending payment per bill');

  const [nextDue] = await oldestUnpaid(member);
  assert.equal((await member.post('/api/my/payments', { due_id: nextDue.id, amount: nextDue.pending, paid_on: today(), reference: 'UTRA1030001' })).status, 409, 'UTR reused');

  // Email notification to the Secretary
  const mail = await waitFor(() => mails.length > mailCount && mails.at(-1));
  assert.deepEqual(mail.to, ['RCPT TO:<secretary@example.com>']);
  const body = mailBody(mail);
  assert.match(body, /Flat: A-103/);
  assert.match(body, /Transaction reference \(UTR\): UTRA1030001/);
  assert.match(mail.data, /Subject: =\?UTF-8\?B\?/);

  const sec = await login('secretary', 'test-sec-pw');
  const sub = await waitFor(async () => (await sec.get('/api/finance/submissions?status=pending')).data.submissions
    .find((s) => s.reference === 'UTRA1030001' && s.notify_status));
  assert.equal(sub.notify_status, 'Emailed secretary@example.com');

  // Bill under verification is not listed as overdue for the defaulter / reminder lists.
  const defaulter = (await sec.get('/api/finance/defaulters')).data.defaulters.find((d) => d.flat_no === 'A-103');
  assert.ok(!defaulter.months.includes(due.period));
});

tc({
  id: 'ONL-02',
  title: 'Secretary confirms the transfer: bill becomes Paid and the receipt appears for everyone',
  steps: [
    'Member and Admin try to confirm (not allowed)',
    'Secretary confirms the transfer, then tries to confirm it again',
    'Secretary and Chairman open payment records; member opens bills, online payments and receipts',
    'Member downloads the receipt of the online payment',
  ],
  expected: 'Member/Admin refused (403). Confirmation creates receipt R-xxxxxx, marks the bill Paid; second confirm refused (409). The payment is first in both committee members\' records with UTR and "verified". The member can download the online payment\'s receipt as a PDF file showing Bank Transfer and the UTR.',
}, async () => {
  const sec = await login('secretary', 'test-sec-pw');
  const member = await login('a103', 'test-member-pw');
  const sub = (await sec.get('/api/finance/submissions?status=pending')).data.submissions.find((s) => s.reference === 'UTRA1030001');

  assert.equal((await member.post(`/api/finance/submissions/${sub.id}/confirm`)).status, 403, 'members cannot confirm');
  assert.equal((await (await login('admin', 'test-admin-pw')).post(`/api/finance/submissions/${sub.id}/confirm`)).status, 403);

  const ok = await sec.post(`/api/finance/submissions/${sub.id}/confirm`);
  assert.equal(ok.status, 200);
  assert.equal(ok.data.submission.status, 'confirmed');
  assert.match(ok.data.submission.receipt_no, /^R-\d{6}$/);
  assert.equal(ok.data.submission.reviewed_by, 'Priya Nair');
  assert.equal((await sec.post(`/api/finance/submissions/${sub.id}/confirm`)).status, 409, 'cannot confirm twice');

  // The new receipt is at the top of the committee's payment records straight away.
  for (const who of [sec, await login('chairman', 'test-chair-pw')]) {
    const [top] = (await who.get('/api/finance/payments')).data.payments;
    assert.equal(top.id, ok.data.submission.payment_id);
    assert.equal(top.receipt_no, ok.data.submission.receipt_no);
    assert.equal(top.reference, 'UTRA1030001');
    assert.equal(top.recorded_by, 'Priya Nair');
    assert.ok(top.verified_online);
  }

  const due = (await member.get('/api/my/dues')).data.dues.find((d) => d.id === sub.due_id);
  assert.equal(due.status, 'paid');
  assert.equal(due.in_verification, false);

  const mine = (await member.get('/api/my/submissions')).data.submissions.find((s) => s.id === sub.id);
  assert.equal(mine.status, 'confirmed');
  const receipt = (await member.get('/api/my/receipts')).data.receipts.find((r) => r.receipt_no === mine.receipt_no);
  assert.equal(receipt.id, mine.payment_id, 'the online payment links to its receipt');
  assert.equal(receipt.mode, 'Bank Transfer');
  assert.equal(receipt.reference, 'UTRA1030001');
  // The member downloads the receipt of the online payment.
  const pdf = await fetch(`${base}/api/receipts/${mine.payment_id}/pdf`, { headers: { cookie: member.cookie } });
  assert.equal(pdf.status, 200);
  assert.equal(pdf.headers.get('content-type'), 'application/pdf');
  assert.match(pdf.headers.get('content-disposition'), new RegExp(`attachment; filename="Receipt-${mine.receipt_no}-A-103-`));
  const pdfText = Buffer.from(await pdf.arrayBuffer()).toString('latin1');
  assert.ok(pdfText.includes('(Bank Transfer)') && pdfText.includes('(UTR number)') && pdfText.includes('(UTRA1030001)'),
    'receipt shows the UTR of the verified transfer');
});

tc({
  id: 'ONL-03',
  title: 'Secretary rejects a transfer with a reason; member sees it and can submit again',
  steps: ['a103 submits a transfer', 'Secretary rejects without a reason, then with a reason', 'a103 checks status and submits again with the same UTR'],
  expected: 'Reason is required (400). Rejected status and reason visible to member; bill is no longer "in verification" and not paid; resubmission is accepted.',
}, async () => {
  const member = await login('a103', 'test-member-pw');
  const sec = await login('secretary', 'test-sec-pw');
  const [due] = await oldestUnpaid(member);
  const sub = (await member.post('/api/my/payments', { due_id: due.id, amount: due.pending, paid_on: today(), reference: 'UTRA1030003' })).data.submission;

  assert.equal((await sec.post(`/api/finance/submissions/${sub.id}/reject`, {})).status, 400, 'reason is required');
  const rej = await sec.post(`/api/finance/submissions/${sub.id}/reject`, { note: 'Not found in bank statement' });
  assert.equal(rej.status, 200);
  assert.equal(rej.data.submission.status, 'rejected');

  const mine = (await member.get('/api/my/submissions')).data.submissions.find((s) => s.id === sub.id);
  assert.equal(mine.review_note, 'Not found in bank statement');
  const dueAfter = (await member.get('/api/my/dues')).data.dues.find((d) => d.id === due.id);
  assert.equal(dueAfter.in_verification, false);
  assert.notEqual(dueAfter.status, 'paid');

  const again = await member.post('/api/my/payments', { due_id: due.id, amount: due.pending, paid_on: today(), reference: 'UTRA1030003' });
  assert.equal(again.status, 200, 'the same UTR can be submitted again after a rejection');
});

tc({
  id: 'ONL-04',
  title: 'Secretary\'s own transfer is emailed to the Chairman, and only the Chairman can verify it',
  steps: ['Chairman generates next month\'s bills', 'Secretary pays the Secretary\'s own bill by transfer', 'Secretary tries to confirm/reject it; Chairman confirms'],
  expected: 'Email goes to the Chairman. Secretary is refused (403). Chairman\'s confirmation marks the Secretary\'s bill Paid.',
}, async () => {
  const sec = await login('secretary', 'test-sec-pw');
  const chairman = await login('chairman', 'test-chair-pw');
  const { dues } = (await sec.get('/api/my/dues')).data;
  assert.ok(dues.every((d) => d.flat_no === 'B-201'));

  // Generate next month's bill so the Secretary has something to pay.
  const next = new Date(); next.setMonth(next.getMonth() + 1);
  const period = `${next.getFullYear()}-${String(next.getMonth() + 1).padStart(2, '0')}`;
  await chairman.post('/api/finance/dues/generate', { period });
  const bill = (await sec.get('/api/my/dues')).data.dues.find((d) => d.period === period);

  const mailCount = mails.length;
  const r = await sec.post('/api/my/payments', { due_id: bill.id, amount: bill.pending, paid_on: today(), reference: 'UTRB2010001' });
  assert.equal(r.status, 200);
  const mail = await waitFor(() => mails.length > mailCount && mails.at(-1));
  assert.deepEqual(mail.to, ['RCPT TO:<chairman@example.com>']);

  assert.equal((await sec.post(`/api/finance/submissions/${r.data.submission.id}/confirm`)).status, 403);
  assert.equal((await sec.post(`/api/finance/submissions/${r.data.submission.id}/reject`, { note: 'x' })).status, 403);
  assert.equal((await chairman.post(`/api/finance/submissions/${r.data.submission.id}/confirm`)).status, 200);
  assert.equal((await sec.get('/api/my/dues')).data.dues.find((d) => d.id === bill.id).status, 'paid');
});

tc({
  id: 'ONL-05',
  title: 'Sample pending transfer from B-101 is waiting for verification',
  steps: ['Chairman opens Payment Verification'],
  expected: 'B-101\'s transfer with UTR UTR2026101200001 is listed as waiting.',
}, async () => {
  const sec = await login('chairman', 'test-chair-pw');
  const pending = (await sec.get('/api/finance/submissions?status=pending')).data.submissions;
  assert.ok(pending.some((s) => s.flat_no === 'B-101' && s.reference === 'UTR2026101200001'));
});

tc({
  id: 'ONL-06',
  title: 'Without email settings the status says so; without bank details members cannot pay',
  steps: ['Admin clears email settings; C-101 submits a transfer', 'Admin clears the bank account number; C-101 tries to pay again'],
  expected: 'Submission shows "Email not set up". Without bank details the Pay information is empty and payment is refused (400).',
}, async () => {
  const admin = await login('admin', 'test-admin-pw');
  const { settings } = (await admin.get('/api/settings')).data;
  await admin.put('/api/settings', { ...settings, smtp_host: '', smtp_from: '' });

  const member = await login('c101', 'test-member-pw');
  const [due] = await oldestUnpaid(member);
  const r = await member.post('/api/my/payments', { due_id: due.id, amount: due.pending, paid_on: today(), reference: 'UTRC1010001' });
  assert.equal(r.status, 200);
  const sec = await login('secretary', 'test-sec-pw');
  const sub = (await sec.get('/api/finance/submissions?status=pending')).data.submissions.find((s) => s.reference === 'UTRC1010001');
  assert.equal(sub.notify_status, 'Email not set up');

  await admin.put('/api/settings', { ...settings, smtp_host: '', smtp_from: '', bank_account_number: '' });
  assert.equal((await member.get('/api/my/payment-info')).data.bank, null);
  const [next] = await oldestUnpaid(member);
  assert.equal((await member.post('/api/my/payments', { due_id: next.id, amount: next.pending, paid_on: today(), reference: 'UTRC1010002' })).status, 400);
});
