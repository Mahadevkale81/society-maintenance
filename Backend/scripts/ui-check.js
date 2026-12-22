'use strict';
// End-to-end browser checks: drives the real web pages in headless Edge/Chrome through the
// Chrome DevTools Protocol, on a temporary copy of the sample data (your data is not touched).
//
//   node scripts/ui-check.js [--json results.json] [--shots screenshotDir]
//
// Browser: set BROWSER_PATH, otherwise Edge or Chrome is looked up in the usual places.
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createApp } = require('../src/app');
const { openDb } = require('../src/db');
const { seed } = require('../src/seed');
const { TEST_PASSWORDS, TEST_SECRET_KEY } = require('../test/support/passwords');
const MODULES = require('../test/support/modules');

const args = process.argv.slice(2);
const argValue = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : null; };
const JSON_OUT = argValue('--json');
const SHOTS = argValue('--shots');
const DEBUG_PORT = 9300 + Math.floor(Math.random() * 500);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function findBrowser() {
  const candidates = [
    process.env.BROWSER_PATH,
    `${process.env['ProgramFiles(x86)']}\\Microsoft\\Edge\\Application\\msedge.exe`,
    `${process.env.ProgramFiles}\\Microsoft\\Edge\\Application\\msedge.exe`,
    `${process.env.ProgramFiles}\\Google\\Chrome\\Application\\chrome.exe`,
    '/usr/bin/microsoft-edge', '/usr/bin/google-chrome', '/usr/bin/chromium',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  ];
  return candidates.find((p) => p && fs.existsSync(p));
}

// ---------- results ----------
const results = [];
const counters = {};
function check(mod, title, ok, detail = '') {
  counters[mod] = (counters[mod] || 0) + 1;
  const id = `UI-${mod}-${String(counters[mod]).padStart(2, '0')}`;
  results.push({ id, module: MODULES[mod], title, status: ok ? 'PASS' : 'FAIL', detail: ok ? '' : String(detail) });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${id}  ${title}${!ok && detail ? ` - ${detail}` : ''}`);
}

// ---------- browser plumbing ----------
let ws; let nextId = 1; const pending = new Map(); const problems = [];
let BASE;
function send(method, params = {}) {
  const id = nextId++;
  ws.send(JSON.stringify({ id, method, params }));
  return new Promise((resolve, reject) => pending.set(id, { resolve, reject }));
}
async function evaluate(expr) {
  const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error(`page script failed: ${r.exceptionDetails.exception?.description || r.exceptionDetails.text}`);
  return r.result.value;
}
async function waitFor(expr, ms = 5000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (await evaluate(expr)) return true; await sleep(100); }
  throw new Error(`timed out waiting for: ${expr}`);
}
async function shot(name) {
  if (!SHOTS) return;
  const { data } = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true });
  fs.writeFileSync(path.join(SHOTS, `${name}.png`), Buffer.from(data, 'base64'));
}
async function login(username, password) {
  await send('Network.clearBrowserCookies');
  await send('Page.navigate', { url: `${BASE}/` });
  await waitFor(`!!document.querySelector('input[name=username]')`);
  await evaluate(`(() => { const f = document.querySelector('form');
    f.username.value = ${JSON.stringify(username)}; f.password.value = ${JSON.stringify(password)}; f.requestSubmit(); })()`);
  await waitFor(`!!document.querySelector('.topbar')`);
}
const PAGE_MODULE = {
  myDues: 'BILL', notices: 'REM', reports: 'FIN', dashboard: 'FIN', verification: 'ONL', dues: 'BILL',
  expenses: 'EXP', defaulters: 'REM', reminderLog: 'REM', users: 'USR', settings: 'SET',
};
async function visit(hash, who) {
  await evaluate(`location.hash = '#/${hash}'`);
  await waitFor(`document.querySelector('nav.side a.active')?.getAttribute('href') === '#/${hash}'`);
  await sleep(500);
  const err = await evaluate(`document.querySelector('.flash.error')?.textContent || ''`);
  const h1 = await evaluate(`document.querySelector('main h1')?.textContent || ''`);
  check(PAGE_MODULE[hash], `${who}: "${h1 || hash}" page opens without errors`, !err && !!h1, err || 'no heading');
}
let lastFlash = '';
async function flashText() {
  await waitFor(`(document.querySelector('.flash')?.textContent || '') !== '' && document.querySelector('.flash').textContent !== ${JSON.stringify(lastFlash)}`);
  lastFlash = await evaluate(`document.querySelector('.flash').textContent`);
  return lastFlash;
}
async function clearFlash() {
  await evaluate(`document.querySelectorAll('.flash').forEach(x => x.remove())`);
  lastFlash = '';
}
// Text of a PDF downloaded inside the page (receipt links use the logged-in session).
const pdfTextOf = (hrefExpr) => evaluate(`(async () => { const r = await fetch(${hrefExpr});
  return new TextDecoder('latin1').decode(await r.arrayBuffer()); })()`);

// ---------- the checks ----------
async function runChecks() {
  await send('Page.navigate', { url: `${BASE}/` });
  await waitFor(`!!document.querySelector('input[name=username]')`);
  await shot('01-login');
  await evaluate(`(() => { const f = document.querySelector('form'); f.username.value='admin'; f.password.value='bad'; f.requestSubmit(); })()`);
  check('AUTH', 'Wrong password shows "Invalid username or password"', /Invalid username or password/.test(await flashText()));
  await evaluate(`[...document.querySelectorAll('.login-card button')].find(b => b.textContent === 'Forgot password?').click()`);
  check('AUTH', 'Login page opens the forgot password form', await evaluate(`!!document.querySelector('.login-card input[name=username]') && document.querySelector('.login-card').textContent.includes('Request a recovery code')`));
  await evaluate(`(() => { const f = document.querySelector('.login-card form'); f.username.value = 'unknown-user'; f.requestSubmit(); })()`);
  await waitFor(`!!document.querySelector('.login-card .flash.error')`);
  check('AUTH', 'Forgot password explains when outgoing email is not configured',
    await evaluate(`document.querySelector('.login-card .flash.error')?.textContent.includes('SMTP') && !document.querySelector('.login-card input[name=code]')`));
  await evaluate(`[...document.querySelectorAll('.login-card button')].find(b => b.textContent === 'Back to log in').click()`);
  await waitFor(`!!document.querySelector('.login-card input[name=password]')`);

  // ---- Member a103 ----
  await login('a103', 'test-member-pw');
  await visit('myDues', 'Member');
  check('AUTH', 'Signed-in users can open the password change form',
    await evaluate(`[...document.querySelectorAll('.topbar button')].some(b => b.textContent === 'Change password')`));
  await evaluate(`[...document.querySelectorAll('.topbar button')].find(b => b.textContent === 'Change password').click()`);
  await waitFor(`!!document.querySelector('dialog[open] input[name=current_password]')`);
  await evaluate(`(() => { const f = document.querySelector('dialog form'); f.current_password.value = 'test-member-pw';
    f.new_password.value = 'FirstNew789'; f.confirm_password.value = 'Mismatch789'; f.requestSubmit(); })()`);
  check('AUTH', 'Password change form rejects mismatched confirmation', /do not match/.test(await flashText()));
  await evaluate(`(() => { const f = document.querySelector('dialog form'); f.confirm_password.value = 'FirstNew789'; f.requestSubmit(); })()`);
  check('AUTH', 'Password change succeeds and keeps the current session active',
    /Password updated/.test(await flashText()) && await evaluate(`fetch('/api/me').then(r => r.status === 200)`));
  lastFlash = '';
  await evaluate(`[...document.querySelectorAll('.topbar button')].find(b => b.textContent === 'Change password').click()`);
  await waitFor(`!!document.querySelector('dialog[open] input[name=current_password]')`);
  await evaluate(`(() => { const f = document.querySelector('dialog form'); f.current_password.value = 'FirstNew789';
    f.new_password.value = 'test-member-pw'; f.confirm_password.value = 'test-member-pw'; f.requestSubmit(); })()`);
  check('AUTH', 'Password change restores the original test login', /Password updated/.test(await flashText()));
  await shot('10-member-my-maintenance');
  check('BILL', 'Member dashboard shows total pending Rs 7,500', await evaluate(`document.querySelector('.stat .value').textContent.includes('7,500.00')`));
  check('BILL', 'Member dashboard shows the payment option (Monthly)', await evaluate(`document.querySelector('main p.muted').textContent.includes('Payment option: Monthly')`));
  check('FIN', 'Member dashboard shows the latest report published by the Chairman', await evaluate(`!!document.querySelector('.report-teaser') && document.querySelector('.report-teaser').textContent.includes('(Chairman)')`));
  check('FIN', 'Member menu has "Financial Reports"', await evaluate(`[...document.querySelectorAll('nav.side a')].some(a => a.textContent === 'Financial Reports')`));
  check('FIN', 'Member received a notice for each published report', (await evaluate(`fetch('/api/my/notices').then(r => r.json()).then(d => d.notices.filter(n => n.message.includes('New financial report')).length)`)) === 2);
  check('RCT', 'Member "My Receipts" lists receipts', (await evaluate(`[...document.querySelectorAll('.card')].find(c => c.textContent.includes('My Receipts')).querySelectorAll('tbody tr').length`)) >= 3);
  const dl = await evaluate(`(async () => { const a = [...document.querySelectorAll('a')].find(x => x.textContent === 'Download PDF');
    const r = await fetch(a.href); const b = new Uint8Array(await r.arrayBuffer());
    return r.status + ' ' + r.headers.get('content-type') + ' ' + String.fromCharCode(...b.slice(0, 8)) + ' ' + a.hasAttribute('download'); })()`);
  check('RCT', '"Download PDF" link downloads a PDF file', dl === '200 application/pdf %PDF-1.4 true', dl);
  const upiPdf = await pdfTextOf(`(await (await fetch('/api/my/receipts')).json()).receipts.filter(r => r.mode === 'UPI').map(r => '/api/receipts/' + r.id + '/pdf')[0]`);
  check('RCT', 'UPI receipt PDF shows "UPI transaction number" and the number', upiPdf.includes('(UPI transaction number)') && /\(\d{12}\)/.test(upiPdf));
  const chequePdf = await pdfTextOf(`(await (await fetch('/api/my/receipts')).json()).receipts.filter(r => r.mode === 'Cheque').map(r => '/api/receipts/' + r.id + '/pdf')[0]`);
  check('RCT', 'Cheque receipt PDF shows "Cheque number" and the 6-digit number', chequePdf.includes('(Cheque number)') && /\(\d{6}\)/.test(chequePdf));

  await evaluate(`[...document.querySelectorAll('button')].find(b => b.textContent.startsWith('Pay ')).click()`);
  await waitFor(`!!document.querySelector('dialog[open] form')`);
  check('ONL', 'Pay dialog shows the society bank account and IFSC', await evaluate(`document.querySelector('dialog').textContent.includes('000123456789') && document.querySelector('dialog').textContent.includes('SMPL0001234')`));
  await shot('14-member-pay-dialog');
  await evaluate(`(() => { const f = document.querySelector('dialog form'); f.reference.value = 'UIUTR0000001'; f.requestSubmit(); })()`);
  check('ONL', 'Member submits a net banking transfer with its UTR', /verification in progress/.test(await flashText()));
  check('ONL', 'Bill shows "Payment verification in progress"', await evaluate(`[...document.querySelectorAll('main table')[0].querySelectorAll('tbody tr')].some(r => r.textContent.includes('Payment verification in progress'))`));
  const onlineRow = `[...[...document.querySelectorAll('.card')].find(c => c.textContent.includes('My Online Payments')).querySelectorAll('tbody tr')].find(r => r.textContent.includes('UIUTR0000001'))`;
  check('RCT', 'Before verification, the online payment says "Receipt available after verification" (no download yet)', await evaluate(`(() => { const r = ${onlineRow}; return r.textContent.includes('Receipt available after verification') && !r.querySelector('a'); })()`));
  await shot('15-member-after-pay');
  await visit('notices', 'Member');
  check('AUTO', 'Automatic reminder is shown in the member\'s Notices', await evaluate(`document.body.textContent.includes('automatic reminder')`));
  await visit('reports', 'Member');
  await shot('12-member-financial-reports');
  check('AUTH', 'Member menu has only 3 items (no committee or admin pages)', (await evaluate(`document.querySelectorAll('nav.side a').length`)) === 3);

  // ---- Secretary ----
  await login('secretary', 'test-sec-pw');
  await visit('dashboard', 'Secretary');
  await shot('20-finance-dashboard');
  await waitFor(`!!document.querySelector('nav.side a[href="#/verification"] .count')`);
  check('ONL', 'Menu shows 2 payments waiting for verification', (await evaluate(`document.querySelector('nav.side .count').textContent`)) === '2');
  await visit('verification', 'Secretary');
  await shot('28-verification');
  await evaluate(`[...document.querySelectorAll('tbody tr')].find(r => r.textContent.includes('UIUTR0000001')).querySelector('button').click()`);
  await waitFor(`!!document.querySelector('dialog[open] form')`);
  await evaluate(`document.querySelector('dialog form').requestSubmit()`);
  check('ONL', 'Secretary confirms the transfer; message gives the receipt number', /Payment confirmed.*receipt R-\d{6}/.test(await flashText()));
  await evaluate(`[...document.querySelectorAll('tbody tr')].find(r => r.textContent.includes('UTR2026101200001')).querySelectorAll('button')[1].click()`);
  await waitFor(`!!document.querySelector('dialog[open] textarea')`);
  await evaluate(`document.querySelector('dialog form').requestSubmit()`);
  check('ONL', 'Secretary rejects a transfer with a reason', /Payment rejected/.test(await flashText()));
  await sleep(300);
  check('ONL', 'Waiting count disappears when nothing is left to verify', !(await evaluate(`!!document.querySelector('nav.side .count')`)));
  check('ONL', '"Reviewed" list has the receipt download for the confirmed transfer', await evaluate(`[...document.querySelectorAll('tbody tr')].some(r => r.textContent.includes('UIUTR0000001') && r.textContent.includes('Download PDF'))`));
  const onlinePdf = await pdfTextOf(`[...document.querySelectorAll('tbody tr')].find(r => r.textContent.includes('UIUTR0000001')).querySelector('a').href`);
  check('RCT', 'Receipt for the verified transfer shows "UTR number" and UIUTR0000001', onlinePdf.includes('(UTR number)') && onlinePdf.includes('(UIUTR0000001)'));
  await visit('dashboard', 'Secretary');
  check('FIN', 'Financial Health shows the verified payment first in "Latest payments & receipts"', await evaluate(`(() => { const r = document.querySelector('main table tbody tr'); return r.textContent.includes('UIUTR0000001') && r.textContent.includes('Verified by Priya Nair') && r.textContent.includes('Download PDF'); })()`));
  await shot('20b-dashboard-latest-payments');
  await evaluate(`[...document.querySelectorAll('button')].find(b => b.textContent.startsWith('Publish')).click()`);
  await waitFor(`!!document.querySelector('dialog[open] form')`);
  await evaluate(`document.querySelector('dialog form').requestSubmit()`);
  check('FIN', 'Publishing a report confirms that all residents were notified', /Published\. All residents got a notice/.test(await flashText()));

  await visit('dues', 'Secretary');
  await evaluate(`[...document.querySelectorAll('button')].find(b => b.textContent === 'Record payment').click()`);
  await waitFor(`!!document.querySelector('dialog[open] form')`);
  await evaluate(`(() => { const f = document.querySelector('dialog form'); f.mode.value = 'Cheque'; f.mode.dispatchEvent(new Event('change')); })()`);
  check('BILL', 'Record payment: choosing Cheque asks for a required "Cheque number"', await evaluate(`(() => { const i = document.querySelector('dialog [name=reference]'); return i.parentElement.textContent.includes('Cheque number') && i.required; })()`));
  await evaluate(`(() => { const f = document.querySelector('dialog form'); f.mode.value = 'Cash'; f.mode.dispatchEvent(new Event('change')); })()`);
  check('BILL', 'Record payment: for Cash the number is optional', await evaluate(`!document.querySelector('dialog [name=reference]').required`));
  await evaluate(`(() => { const f = document.querySelector('dialog form'); f.mode.value = 'Cheque'; f.mode.dispatchEvent(new Event('change'));
    f.amount.value = '500'; f.reference.value = '700001'; f.requestSubmit(); })()`);
  await shot('23-payment-dialog');
  check('BILL', 'Secretary records a cheque payment with its number', /Payment recorded/.test(await flashText()));
  await sleep(300);
  check('BILL', 'Recent payments shows the cheque number 700001', await evaluate(`[...document.querySelectorAll('main table')[1].querySelectorAll('tbody tr')][0].textContent.includes('700001')`));
  const manualPdf = await pdfTextOf(`document.querySelectorAll('main table')[1].querySelector('tbody tr a').href`);
  check('RCT', 'Receipt for the recorded cheque payment shows "Cheque number 700001"', manualPdf.includes('(Cheque number)') && manualPdf.includes('(700001)'));
  await evaluate(`(() => { const f = document.querySelectorAll('main form')[1]; f.status.value = 'overdue'; f.requestSubmit(); })()`);
  await sleep(500);
  check('BILL', 'Filtering bills by "Overdue" shows only overdue bills', await evaluate(`[...document.querySelectorAll('main table')[0].querySelectorAll('tbody tr')].every(r => r.textContent.includes('overdue'))`));
  await shot('22-dues-payments');

  await visit('expenses', 'Secretary');
  await evaluate(`(() => { const f = document.querySelector('main form'); f.category.value = 'Gardening'; f.amount.value = '1200';
    f.paid_to.value = 'Green Thumb Gardeners'; f.description.value = 'UI test'; f.payment_mode.value = 'Cash'; f.payment_mode.dispatchEvent(new Event('change')); })()`);
  check('EXP', 'Choosing Cash asks for the "Cash memo number"', (await evaluate(`document.querySelector('[name=reference]').parentElement.textContent`)).includes('Cash memo number'));
  await evaluate(`(() => { const f = document.querySelector('main form'); f.reference.value = 'CM/UI/001'; f.requestSubmit(); })()`);
  check('EXP', 'Cash expense saved with cash memo number CM/UI/001', /Expense added/.test(await flashText()));
  await clearFlash();
  await evaluate(`(() => { const f = document.querySelector('main form'); f.category.value = 'Security'; f.amount.value = '9000';
    f.paid_to.value = 'Guard Agency'; f.payment_mode.value = 'Bank Transfer'; f.payment_mode.dispatchEvent(new Event('change')); f.reference.value = 'UIUTR9000001'; f.requestSubmit(); })()`);
  check('EXP', 'Security salary saved as Bank Transfer with UTR', /Expense added/.test(await flashText()));
  const listed = await waitFor(`document.querySelector('main table').textContent.includes('CM/UI/001') && document.querySelector('main table').textContent.includes('UIUTR9000001')`).catch(() => false);
  check('EXP', 'Expense list shows the cash memo number and UTR', listed);
  check('EXP', 'Cash entries are marked "Original with Secretary"', await evaluate(`document.querySelector('main table').textContent.includes('Original with Secretary')`));
  await shot('24-expenses');

  await visit('defaulters', 'Secretary');
  await shot('25-defaulters');
  await evaluate(`[...document.querySelectorAll('button')].find(b => b.textContent === 'Send reminder').click()`);
  await waitFor(`!!document.querySelector('dialog[open] form')`);
  await evaluate(`document.querySelector('dialog form').requestSubmit()`);
  check('REM', 'One-to-one reminder sent to a defaulter', /Reminder sent to/.test(await flashText()));
  await evaluate(`[...document.querySelectorAll('button')].find(b => b.textContent === 'Send group reminder').click()`);
  await sleep(500);
  check('REM', 'Group reminder sent to all 12 residents', /Group reminder sent to 12/.test(await flashText()));
  await visit('reminderLog', 'Secretary');
  check('AUTO', 'Reminder Log lists automatic reminders as "Automatic"', await evaluate(`[...document.querySelectorAll('tbody tr')].some(r => r.lastChild.textContent === 'Automatic')`));
  await visit('reports', 'Secretary');
  check('AUTH', 'Secretary menu has no admin pages', !(await evaluate(`[...document.querySelectorAll('nav.side a')].some(a => a.textContent === 'Users')`)));
  await visit('myDues', 'Secretary');
  check('BILL', 'Secretary sees own flat B-201 under My Maintenance', await evaluate(`document.querySelector('main p.muted').textContent.includes('Flat B-201')`));

  // ---- Chairman ----
  await login('chairman', 'test-chair-pw');
  await visit('dashboard', 'Chairman');
  check('FIN', 'Chairman sees the payment the Secretary verified, without reloading data by hand', await evaluate(`[...document.querySelector('main table').querySelectorAll('tbody tr')].some(r => r.textContent.includes('UIUTR0000001') && r.textContent.includes('Verified by Priya Nair'))`));
  check('FIN', 'Financial Health has 3 labelled sections (period, money in/out, as of today)', (await evaluate(`document.querySelectorAll('h3.section').length`)) === 3);
  await visit('myDues', 'Chairman');
  check('BILL', 'Chairman sees 6 bills for own flat A-201', await evaluate(`document.querySelector('main p.muted').textContent.includes('Flat A-201') && document.querySelectorAll('main table')[0].querySelectorAll('tbody tr').length === 6`));
  await visit('reports', 'Chairman');
  await shot('19-published-reports');

  // ---- Member after review ----
  await login('a103', 'test-member-pw');
  await visit('myDues', 'Member');
  check('ONL', 'Member sees the confirmed transfer as "Paid"', await evaluate(`[...document.querySelectorAll('.card')].find(c => c.textContent.includes('My Online Payments')).textContent.includes('Paid')`));
  check('RCT', 'After verification, "My Online Payments" has a "Download PDF" link for the receipt', await evaluate(`(() => { const a = ${onlineRow}.querySelector('a'); return !!a && a.textContent === 'Download PDF' && a.hasAttribute('download'); })()`));
  const memberOnlinePdf = await evaluate(`(async () => { const r = await fetch(${onlineRow}.querySelector('a').href);
    return r.status + ' ' + r.headers.get('content-type') + ' ' + new TextDecoder('latin1').decode(await r.arrayBuffer()); })()`);
  check('RCT', 'Member downloads the online payment receipt: PDF with "UTR number" UIUTR0000001',
    memberOnlinePdf.startsWith('200 application/pdf %PDF-1.4') && memberOnlinePdf.includes('(UTR number)') && memberOnlinePdf.includes('(UIUTR0000001)'), memberOnlinePdf.slice(0, 60));
  check('RCT', 'The same receipt number also appears in "My Receipts"', await evaluate(`(() => {
    const no = (${onlineRow}.textContent.match(/R-\\d{6}/) || [])[0];
    return !!no && [...document.querySelectorAll('.card')].find(c => c.textContent.includes('My Receipts')).textContent.includes(no); })()`));
  await shot('16-member-online-payment-receipt');
  await visit('notices', 'Member');
  check('REM', 'Member sees both personal and group notices', await evaluate(`document.querySelectorAll('.notice.individual').length >= 1 && document.querySelectorAll('.notice.group').length >= 1`));
  await shot('13-member-notices');

  // ---- Admin ----
  await login('admin', 'test-admin-pw');
  await visit('users', 'Admin');
  await shot('30-admin-users');
  await evaluate(`[...document.querySelectorAll('button')].find(b => b.textContent === 'Add user').click()`);
  await waitFor(`!!document.querySelector('dialog[open] form')`);
  await evaluate(`(() => { const f = document.querySelector('dialog form'); f.username.value='c103'; f.full_name.value='UI Test Member';
    f.role.value='member'; f.flat_no.value='C-103'; f.payment_plan.value='half_yearly'; f.password.value='test-member-pw'; f.requestSubmit(); })()`);
  check('USR', 'Admin adds a member', /User added/.test(await flashText()));
  check('USR', 'New member is saved with the 6-monthly payment option', await evaluate(`[...document.querySelectorAll('tr')].find(r => r.textContent.includes('c103')).textContent.includes('6-monthly')`));
  await evaluate(`[...document.querySelectorAll('tr')].find(r => r.textContent.includes('c103')).querySelector('button').click()`);
  await waitFor(`!!document.querySelector('dialog[open] form')`);
  await evaluate(`(() => { const f = document.querySelector('dialog form'); f.active.checked = false; f.requestSubmit(); })()`);
  check('USR', 'Admin deactivates the member', /User updated/.test(await flashText()));
  await visit('settings', 'Admin');
  await shot('32-admin-settings');
  check('SET', 'Settings page has bank account and email sections', await evaluate(`!!document.querySelector('[name=bank_ifsc]') && !!document.querySelector('[name=smtp_host]')`));
  await evaluate(`(() => { const f = document.querySelectorAll('main form')[1]; f.requestSubmit(); })()`);
  check('SET', 'Test email without email setup gives a clear message', /Save the email server/.test(await flashText()));
  await evaluate(`document.querySelector('main form').requestSubmit()`);
  check('SET', 'Admin saves settings', /Settings saved/.test(await flashText()));
  check('AUTH', 'Admin menu has no finance pages', !(await evaluate(`[...document.querySelectorAll('nav.side a')].some(a => a.textContent.includes('Dues'))`)));

  // ---- Phone width ----
  await send('Emulation.setDeviceMetricsOverride', { width: 400, height: 860, deviceScaleFactor: 1, mobile: true });
  await login('a103', 'test-member-pw');
  await visit('myDues', 'Member (phone)');
  await shot('40-phone-member');
  check('GEN', 'Pages fit a 400px phone screen (no sideways scrolling)', await evaluate(`document.documentElement.scrollWidth <= 400`));
  check('GEN', 'No JavaScript errors in the browser during all checks', problems.length === 0, problems.join(' | '));
}

(async () => {
  const browserPath = findBrowser();
  if (!browserPath) {
    console.error('No Edge or Chrome found. Set BROWSER_PATH to run the browser checks.');
    if (JSON_OUT) fs.writeFileSync(JSON_OUT, JSON.stringify({ skipped: 'No Edge or Chrome found', results: [] }, null, 2));
    process.exitCode = 2;
    return;
  }
  if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'society-ui-'));
  const dbFile = path.join(tmp, 'ui.db');
  const db = openDb(dbFile);
  seed(db, TEST_PASSWORDS);
  db.close();
  const server = createApp({ dbFile, secretKey: TEST_SECRET_KEY });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  BASE = `http://127.0.0.1:${server.address().port}`;
  // The automatic reminder run that normally happens on start-up.
  require('../src/scheduler').runAutoReminders(server.db);

  const browser = spawn(browserPath, ['--headless=new', `--remote-debugging-port=${DEBUG_PORT}`, `--user-data-dir=${path.join(tmp, 'profile')}`,
    '--window-size=1280,1000', '--no-first-run', '--disable-extensions', 'about:blank'], { stdio: 'ignore' });
  let fatal = null;
  try {
    for (let i = 0; i < 50; i++) { try { await fetch(`http://127.0.0.1:${DEBUG_PORT}/json/version`); break; } catch { await sleep(200); } }
    const page = (await (await fetch(`http://127.0.0.1:${DEBUG_PORT}/json/list`)).json()).find((t) => t.type === 'page');
    ws = new WebSocket(page.webSocketDebuggerUrl);
    await new Promise((r) => ws.addEventListener('open', r));
    ws.addEventListener('message', (e) => {
      const m = JSON.parse(e.data);
      if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); m.error ? p.reject(new Error(m.error.message)) : p.resolve(m.result); }
      if (m.method === 'Runtime.exceptionThrown') problems.push(`JS exception: ${m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text}`);
      if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') problems.push(`console.error: ${m.params.args.map((a) => a.value ?? a.description).join(' ')}`);
      // 400-403 responses are expected in the checks that test refusals.
      if (m.method === 'Log.entryAdded' && m.params.entry.level === 'error' && !/status of 40[0-3]/.test(m.params.entry.text)) problems.push(`log: ${m.params.entry.text}`);
    });
    await send('Page.enable'); await send('Runtime.enable'); await send('Log.enable'); await send('Network.enable');
    await runChecks();
  } catch (err) {
    fatal = err.message;
    check('GEN', 'Browser checks ran to the end', false, fatal);
  } finally {
    try { ws?.close(); } catch { /* ignore */ }
    browser.kill();
    await new Promise((r) => server.close(r));
    await sleep(500);
    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* browser may still hold the profile */ }
  }

  const failed = results.filter((r) => r.status === 'FAIL').length;
  console.log(`\n${results.length - failed} passed, ${failed} failed (browser: ${path.basename(browserPath)})`);
  if (JSON_OUT) fs.writeFileSync(JSON_OUT, JSON.stringify({ browser: path.basename(browserPath), results }, null, 2));
  if (failed) process.exitCode = 1;
})();
