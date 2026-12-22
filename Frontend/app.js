'use strict';

const state = { me: null, settings: null };
const root = document.getElementById('app');

// ---------- Helpers ----------
function h(tag, attrs, ...children) {
  const el = document.createElement(tag);
  let value;
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else if (k === 'value') value = v;
    else if (k === 'style') Object.assign(el.style, v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat(Infinity)) {
    if (c === null || c === undefined || c === false) continue;
    el.append(c instanceof Node ? c : String(c));
  }
  if (value !== undefined) el.value = value;
  return el;
}

async function api(method, url, body) {
  const opts = { method, headers: {} };
  if (method !== 'GET') {
    opts.headers['Content-Type'] = 'application/json';
    opts.body = JSON.stringify(body || {});
  }
  const res = await fetch(url, opts);
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && url !== '/api/login') {
    state.me = null;
    renderLogin('Your session has ended. Please log in again.');
    throw new Error('Please log in again');
  }
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}

function money(n) {
  const sym = state.settings ? state.settings.currency_symbol : '';
  const v = Number(n || 0);
  return `${v < 0 ? '-' : ''}${sym}${Math.abs(v).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function monthName(p) {
  const [y, m] = p.split('-').map(Number);
  return new Date(y, m - 1, 1).toLocaleString('en-IN', { month: 'short', year: 'numeric' });
}

function fmtDate(s) {
  if (!s) return '';
  const d = new Date(s.length === 10 ? `${s}T00:00:00` : `${s.replace(' ', 'T')}Z`);
  return s.length === 10
    ? d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })
    : d.toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

function pad(n) { return String(n).padStart(2, '0'); }
function todayStr() { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; }
function thisMonth() { return todayStr().slice(0, 7); }
function addMonths(p, delta) {
  const [y, m] = p.split('-').map(Number);
  const i = y * 12 + m - 1 + delta;
  return `${Math.floor(i / 12)}-${pad((i % 12) + 1)}`;
}

function formData(form) {
  return Object.fromEntries(new FormData(form).entries());
}

let flashEl = null;
function flash(message, type = 'ok') {
  if (!flashEl) return;
  flashEl.replaceChildren(h('div', { class: `flash ${type}`, role: type === 'error' ? 'alert' : 'status' }, message));
  flashEl.scrollIntoView({ block: 'nearest' });
}

// Runs an action, shows success or the server's error message.
async function run(action, successMessage, button) {
  if (button) button.disabled = true;
  try {
    const result = await action();
    if (successMessage) flash(typeof successMessage === 'function' ? successMessage(result) : successMessage);
    return result;
  } catch (err) {
    flash(err.message, 'error');
    return undefined;
  } finally {
    if (button) button.disabled = false;
  }
}

function table(columns, rows, emptyText = 'Nothing to show.') {
  if (!rows.length) return h('p', { class: 'empty' }, emptyText);
  return h('div', { class: 'table-wrap' }, h('table', null,
    h('thead', null, h('tr', null, columns.map((c) => h('th', { class: c.num ? 'num' : null }, c.label)))),
    h('tbody', null, rows.map((r) => h('tr', null, columns.map((c) => h('td', { class: c.num ? 'num' : null }, c.render(r))))))));
}

function stat(label, value, tone) {
  return h('div', { class: `stat ${tone || ''}` }, h('div', { class: 'label' }, label), h('div', { class: 'value' }, value));
}

// Payment mode select plus the matching proof-number field (UTR / UPI transaction no. /
// cheque no. / cash memo no.). Cash memo is optional unless cashRequired.
const PROOF = {
  'Bank Transfer': { label: 'UTR number', pattern: '[A-Za-z0-9]{6,30}', placeholder: 'e.g. N123456789012' },
  UPI: { label: 'UPI transaction number', pattern: '[A-Za-z0-9]{6,30}', placeholder: 'e.g. 412345678901' },
  Cheque: { label: 'Cheque number', pattern: '[0-9]{6}', placeholder: '6 digits' },
  Cash: { label: 'Cash memo number', pattern: '[A-Za-z0-9\\/\\-]{1,30}', placeholder: 'e.g. CM/2026/015' },
};
function proofFields(selectName, { cashRequired }) {
  const input = h('input', { name: 'reference', maxlength: 30 });
  const label = h('span', null);
  const select = h('select', { name: selectName, required: true }, Object.keys(PROOF).map((m) => h('option', null, m)));
  function update() {
    const p = PROOF[select.value];
    const optional = select.value === 'Cash' && !cashRequired;
    label.textContent = optional ? `${p.label} (optional)` : p.label;
    input.pattern = p.pattern;
    input.placeholder = p.placeholder;
    input.required = !optional;
  }
  select.addEventListener('change', update);
  update();
  return { select, input, label, update };
}

function publisher(r) {
  const role = { chairman: 'Chairman', secretary: 'Secretary' }[r.published_by_role];
  return role ? `${r.published_by} (${role})` : r.published_by || '';
}

function planLabel(plan) { return plan === 'half_yearly' ? '6-monthly' : 'Monthly'; }

function receiptLink(p) {
  return h('a', { href: `/api/receipts/${p.id}/pdf`, download: '' }, 'Download PDF');
}

function badge(text, cls = text) { return h('span', { class: `badge ${cls}` }, text); }

const SUBMISSION_STATUS = {
  pending: ['Payment verification in progress', 'verify'],
  confirmed: ['Paid', 'paid'],
  rejected: ['Not verified', 'unpaid'],
};
function submissionBadge(s) { return badge(...SUBMISSION_STATUS[s.status]); }

function dueStatus(d) {
  if (d.in_verification) return badge('Payment verification in progress', 'verify');
  return d.overdue && d.status !== 'paid' ? [badge(d.status), ' ', badge('overdue')] : badge(d.status); }

function openDialog(title, buildBody) {
  const dlg = h('dialog');
  const close = () => { dlg.close(); dlg.remove(); };
  dlg.append(h('h2', null, title), buildBody(close));
  document.body.append(dlg);
  dlg.addEventListener('cancel', (e) => { e.preventDefault(); close(); });
  dlg.showModal();
  return dlg;
}

// Payments with their receipts, newest recorded first (includes bank transfers once verified).
function paymentsTable(payments) {
  return table([
    { label: 'Paid on', render: (p) => fmtDate(p.paid_on) },
    { label: 'Flat', render: (p) => p.flat_no },
    { label: 'Member', render: (p) => p.member_name },
    { label: 'For month', render: (p) => monthName(p.period) },
    { label: 'Mode', render: (p) => p.mode },
    { label: 'UTR / Reference', render: (p) => p.reference || '' },
    { label: 'Amount', num: true, render: (p) => money(p.amount) },
    { label: 'Recorded by', render: (p) => (p.verified_online ? `Verified by ${p.recorded_by || ''}` : p.recorded_by || '') },
    { label: 'Receipt', render: (p) => [p.receipt_no, ' ', receiptLink(p)] },
  ], payments, 'No payments yet.');
}

// Re-runs fn every 30 s while the same page is open (so a payment verified by the
// other committee member shows up without reloading). Stops when the page changes.
let pageTimer = null;
function autoRefresh(fn) {
  clearInterval(pageTimer);
  const hash = location.hash;
  pageTimer = setInterval(() => {
    if (location.hash !== hash || !state.me) { clearInterval(pageTimer); return; }
    if (!document.querySelector('dialog[open]')) fn();
  }, 30000);
}

// ---------- Financial health view (shared by summary and published reports) ----------
function healthView(s) {
  const rate = Math.min(100, Math.max(0, s.collection_rate));
  const range = s.period_from === s.period_to ? monthName(s.period_from) : `${monthName(s.period_from)} – ${monthName(s.period_to)}`;
  return h('div', null,
    h('h3', { class: 'section' }, `Maintenance collection for ${range}`),
    h('p', { class: 'muted' }, `Bills raised for these months and how much of them has been paid (as of ${fmtDate(s.as_of)}).`),
    h('div', { class: 'stats' },
      stat('Maintenance billed', money(s.billed)),
      stat('Collected against these bills', money(s.collected), 'good'),
      stat('Still pending', money(s.pending), s.pending > 0 ? 'bad' : 'good'),
      h('div', { class: `stat ${s.pending > 0 ? 'bad' : 'good'}` }, h('div', { class: 'label' }, 'Collection rate'), h('div', { class: 'value' }, `${s.collection_rate}%`),
        h('div', { class: 'bar' }, h('span', { style: { width: `${rate}%` } }))),
      stat('Flats with unpaid bills', String(s.flats_with_pending), s.flats_with_pending ? 'bad' : 'good')),
    h('h3', { class: 'section' }, `Money in and out during ${range}`),
    h('div', { class: 'stats' },
      stat('Money received', money(s.received)),
      stat('Expenses paid', money(s.expenses)),
      stat('Net (received − expenses)', money(s.net), s.net < 0 ? 'bad' : 'good')),
    h('p', { class: 'muted' }, 'Money received counts every payment received in these months, including old dues paid late.'),
    h('h3', { class: 'section' }, `Overall position as of ${fmtDate(s.as_of)} (all months)`),
    h('div', { class: 'stats' },
      stat('Society cash balance', money(s.cash_balance)),
      stat('Total outstanding dues', money(s.outstanding), s.outstanding > 0 ? 'bad' : 'good'),
      stat('Flats with overdue dues', String(s.defaulter_count), s.defaulter_count ? 'bad' : 'good')),
    h('div', { class: 'card' }, h('h3', null, 'Month by month'),
      table([
        { label: 'Month', render: (m) => monthName(m.period) },
        { label: 'Billed', num: true, render: (m) => money(m.billed) },
        { label: 'Collected', num: true, render: (m) => money(m.collected) },
        { label: 'Pending', num: true, render: (m) => money(m.pending) },
        { label: 'Rate', num: true, render: (m) => `${m.collection_rate}%` },
        { label: 'Flats pending', num: true, render: (m) => String(m.flats_with_pending) },
        { label: 'Received', num: true, render: (m) => money(m.received) },
        { label: 'Expenses', num: true, render: (m) => money(m.expenses) },
        { label: 'Net', num: true, render: (m) => money(m.received - m.expenses) },
      ], s.monthly)),
    h('div', { class: 'card' }, h('h3', null, 'Expenses by category'),
      table([
        { label: 'Category', render: (c) => c.category },
        { label: 'Amount', num: true, render: (c) => money(c.amount) },
      ], s.expense_by_category, 'No expenses in this period.')));
}

// ---------- Pages ----------
const pages = {
  // ----- Member -----
  async myDues(main) {
    const [d, { receipts }, { bank }, { submissions }, { reports }] = await Promise.all([
      api('GET', '/api/my/dues'), api('GET', '/api/my/receipts'), api('GET', '/api/my/payment-info'), api('GET', '/api/my/submissions'),
      api('GET', '/api/reports'),
    ]);
    const latest = reports[0];
    const reload = () => renderShell();

    function payDialog(due) {
      openDialog(`Pay maintenance – ${monthName(due.period)}`, (close) => {
        const detail = (label, value, strong) => h('div', { class: 'bank-row' }, h('span', { class: 'muted' }, label), h(strong ? 'strong' : 'span', null, value));
        const f = h('form', null,
          h('p', null, h('strong', null, 'Step 1: '), 'Transfer the amount from your bank\'s net banking (NEFT / IMPS) to the society account.'),
          h('div', { class: 'bank' },
            detail('Account name', bank.account_name),
            detail('Account number', bank.account_number, true),
            detail('IFSC', bank.ifsc, true),
            bank.bank_name ? detail('Bank / branch', bank.bank_name) : null,
            detail('Amount', money(due.pending), true),
            detail('Remarks', `${state.me.flat_no} ${due.period}`)),
          h('p', null, h('strong', null, 'Step 2: '), 'After the transfer, enter the details below. The Secretary will verify it with the bank statement and then mark it paid.'),
          h('div', { class: 'row' },
            h('label', null, 'Amount transferred', h('input', { type: 'number', name: 'amount', step: '0.01', min: '0.01', max: due.pending, value: due.pending, required: true })),
            h('label', null, 'Transfer date', h('input', { type: 'date', name: 'paid_on', value: todayStr(), max: todayStr(), required: true }))),
          h('label', null, 'Transaction reference (UTR)', h('input', { name: 'reference', required: true, minlength: 6, maxlength: 30, pattern: '[A-Za-z0-9]{6,30}', placeholder: 'e.g. N123456789012' })),
          h('div', { class: 'actions' }, h('button', { type: 'submit' }, 'Submit for verification'),
            h('button', { type: 'button', class: 'secondary', onclick: close }, 'Cancel')));
        f.addEventListener('submit', async (e) => {
          e.preventDefault();
          const ok = await run(() => api('POST', '/api/my/payments', { ...formData(f), due_id: due.id }), null, e.submitter);
          if (ok) {
            close();
            await reload();
            flash('Payment submitted. Status: Payment verification in progress.');
          }
        });
        return f;
      });
    }
    main.append(
      h('h1', null, 'My Maintenance'),
      h('p', { class: 'muted' }, `Flat ${state.me.flat_no} · Payment option: ${planLabel(state.me.payment_plan)}`),
      h('div', { class: 'stats' },
        stat('Total pending', money(d.total_pending), d.total_pending > 0 ? 'bad' : 'good'),
        stat('Overdue', money(d.overdue_pending), d.overdue_pending > 0 ? 'bad' : 'good'),
        stat('Months not fully paid', String(d.months_pending))),
      latest ? h('div', { class: 'card report-teaser' },
        h('div', { class: 'page-head' },
          h('div', null,
            h('h3', null, `Latest financial report: ${latest.title}`),
            h('p', { class: 'meta' }, `Published ${fmtDate(latest.published_at)} by ${publisher(latest)}`)),
          h('a', { class: 'button', href: '#/reports' }, 'View full report')),
        h('div', { class: 'stats' },
          stat('Collection rate', `${latest.summary.collection_rate}%`, latest.summary.pending > 0 ? 'bad' : 'good'),
          stat('Still pending', money(latest.summary.pending), latest.summary.pending > 0 ? 'bad' : 'good'),
          stat('Expenses paid', money(latest.summary.expenses)),
          stat('Society cash balance', money(latest.summary.cash_balance)))) : null,
      h('div', { class: 'card' }, table([
        { label: 'Month', render: (r) => monthName(r.period) },
        { label: 'Due date', render: (r) => fmtDate(r.due_date) },
        { label: 'Amount', num: true, render: (r) => money(r.amount) },
        { label: 'Paid', num: true, render: (r) => money(r.paid) },
        { label: 'Pending', num: true, render: (r) => money(r.pending) },
        { label: 'Status', render: dueStatus },
        { label: '', render: (r) => (bank && r.pending > 0 && !r.in_verification
          ? h('button', { class: 'small', onclick: () => payDialog(r) }, `Pay ${money(r.pending)}`) : '') },
      ], d.dues, 'No maintenance bills yet.'),
      bank ? null : h('p', { class: 'muted' }, 'Online payment is not set up yet. Please contact the society office.')),
      h('div', { class: 'card' }, h('h3', null, 'My Online Payments'),
        table([
          { label: 'Submitted', render: (s) => fmtDate(s.submitted_at) },
          { label: 'For month', render: (s) => monthName(s.period) },
          { label: 'Amount', num: true, render: (s) => money(s.amount) },
          { label: 'Transfer date', render: (s) => fmtDate(s.paid_on) },
          { label: 'Reference (UTR)', render: (s) => s.reference },
          { label: 'Status', render: submissionBadge },
          { label: 'Receipt / note', render: (s) => (s.status === 'rejected' ? s.review_note
            : s.payment_id ? [s.receipt_no, ' ', receiptLink({ id: s.payment_id })]
              : h('span', { class: 'meta' }, 'Receipt available after verification')) },
        ], submissions, 'No online payments yet.')),
      h('div', { class: 'card' }, h('h3', null, 'My Receipts'),
        h('p', { class: 'muted' }, 'Download a PDF receipt for each payment to keep or print.'),
        table([
          { label: 'Receipt No.', render: (r) => r.receipt_no },
          { label: 'Payment date', render: (r) => fmtDate(r.paid_on) },
          { label: 'For month', render: (r) => monthName(r.period) },
          { label: 'Mode', render: (r) => r.mode },
          { label: 'Amount', num: true, render: (r) => money(r.amount) },
          { label: '', render: receiptLink },
        ], receipts, 'No payments yet.')));
  },

  async notices(main) {
    const { notices } = await api('GET', '/api/my/notices');
    main.append(h('h1', null, 'Notices & Reminders'), h('div', { class: 'card' },
      notices.length ? notices.map((n) => h('div', { class: `notice ${n.kind}` },
        badge(n.kind === 'group' ? 'Society group' : 'Personal', n.kind),
        h('span', { class: 'meta' }, `  ${fmtDate(n.sent_at)} · ${n.sent_by ? `from ${n.sent_by}` : 'automatic reminder'}`),
        h('p', { class: 'message' }, n.message)))
        : h('p', { class: 'empty' }, 'No notices.')));
  },

  async reports(main) {
    const { reports } = await api('GET', '/api/reports');
    main.append(h('h1', null, 'Financial Reports'),
      h('p', { class: 'muted' }, 'Society financial health reports published by the Chairman and Secretary, newest first.'));
    if (!reports.length) {
      main.append(h('div', { class: 'card' }, h('p', { class: 'empty' }, 'No financial reports have been published yet.')));
      return;
    }
    for (const r of reports) {
      main.append(h('div', { class: 'card' },
        h('h2', null, r.title),
        h('p', { class: 'meta' }, `${monthName(r.period_from)} to ${monthName(r.period_to)} · published ${fmtDate(r.published_at)} by ${publisher(r)} · figures as of ${fmtDate(r.summary.as_of)}`),
        r.notes ? h('p', { class: 'message' }, r.notes) : null,
        healthView(r.summary)));
    }
  },

  // ----- Chairman / Secretary -----
  async dashboard(main) {
    const form = h('form', { class: 'toolbar' },
      h('label', null, 'From', h('input', { type: 'month', name: 'from', value: addMonths(thisMonth(), -5), required: true })),
      h('label', null, 'To', h('input', { type: 'month', name: 'to', value: thisMonth(), required: true })),
      h('button', { type: 'submit' }, 'Show'));
    const result = h('div');
    const paymentsBox = h('div');
    let current = null;

    async function load() {
      const { from, to } = formData(form);
      const [data, pay] = await Promise.all([
        run(() => api('GET', `/api/finance/summary?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`)),
        run(() => api('GET', '/api/finance/payments')),
      ]);
      if (pay) paymentsBox.replaceChildren(paymentsTable(pay.payments.slice(0, 10)));
      if (!data) return;
      current = data.summary;
      result.replaceChildren(healthView(current));
    }
    form.addEventListener('submit', (e) => { e.preventDefault(); load(); });
    autoRefresh(() => { load(); updateVerificationCount(); });

    const publishBtn = h('button', { type: 'button' }, 'Publish to members…');
    publishBtn.addEventListener('click', () => {
      if (!current) return;
      openDialog('Publish financial health', (close) => {
        const f = h('form', null,
          h('p', { class: 'muted' }, `Members will see the figures for ${monthName(current.period_from)} to ${monthName(current.period_to)} as they are now.`),
          h('label', null, 'Title', h('input', { name: 'title', required: true, maxlength: 120,
            value: `Financial Health ${monthName(current.period_from)} - ${monthName(current.period_to)}` })),
          h('label', null, 'Notes for members (optional)', h('textarea', { name: 'notes', maxlength: 2000 })),
          h('div', { class: 'actions' }, h('button', { type: 'submit' }, 'Publish'),
            h('button', { type: 'button', class: 'secondary', onclick: close }, 'Cancel')));
        f.addEventListener('submit', async (e) => {
          e.preventDefault();
          const ok = await run(() => api('POST', '/api/finance/reports', { ...formData(f), from: current.period_from, to: current.period_to }),
            'Published. All residents got a notice and can see it under "Financial Reports" in their menu.', e.submitter);
          if (ok) close();
        });
        return f;
      });
    });

    main.append(h('div', { class: 'page-head' }, h('h1', null, 'Financial Health'), publishBtn),
      h('div', { class: 'card' }, h('h3', null, 'Latest payments & receipts'),
        h('p', { class: 'muted' }, 'Newest first, including bank transfers as soon as they are verified. Updates automatically.'),
        paymentsBox),
      h('div', { class: 'card' }, form), result);
    await load();
  },

  async dues(main) {
    const genForm = h('form', { class: 'toolbar' },
      h('label', null, 'Month', h('input', { type: 'month', name: 'period', value: thisMonth(), required: true })),
      h('button', { type: 'submit' }, 'Generate maintenance bills'));
    genForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const r = await run(() => api('POST', '/api/finance/dues/generate', formData(genForm)),
        (x) => `Created ${x.created} bill(s). ${x.skipped} member(s) already had a bill for that month.`, e.submitter);
      if (r) loadDues();
    });

    const filter = h('form', { class: 'toolbar' },
      h('label', null, 'Month', h('input', { type: 'month', name: 'period' })),
      h('label', null, 'Status', h('select', { name: 'status' },
        h('option', { value: '' }, 'All'), h('option', { value: 'pending' }, 'Not fully paid'),
        h('option', { value: 'overdue' }, 'Overdue'), h('option', { value: 'paid' }, 'Paid'),
        h('option', { value: 'partial' }, 'Partially paid'), h('option', { value: 'unpaid' }, 'Unpaid'))),
      h('button', { type: 'submit', class: 'secondary' }, 'Filter'));
    filter.addEventListener('submit', (e) => { e.preventDefault(); loadDues(); });

    const duesBox = h('div');
    const paymentsBox = h('div');

    function paymentDialog(due) {
      openDialog(`Record payment – Flat ${due.flat_no}, ${monthName(due.period)}`, (close) => {
        const proof = proofFields('mode', { cashRequired: false });
        const f = h('form', null,
          h('p', { class: 'muted' }, `${due.member_name} · pending ${money(due.pending)}`),
          h('div', { class: 'row' },
            h('label', null, 'Amount', h('input', { type: 'number', name: 'amount', step: '0.01', min: '0.01', max: due.pending, value: due.pending, required: true })),
            h('label', null, 'Paid on', h('input', { type: 'date', name: 'paid_on', value: todayStr(), max: todayStr(), required: true }))),
          h('div', { class: 'row' },
            h('label', null, 'Mode', proof.select),
            h('label', null, proof.label, proof.input)),
          h('p', { class: 'muted' }, 'This number is printed on the member\'s receipt.'),
          h('div', { class: 'actions' }, h('button', { type: 'submit' }, 'Save payment'),
            h('button', { type: 'button', class: 'secondary', onclick: close }, 'Cancel')));
        f.addEventListener('submit', async (e) => {
          e.preventDefault();
          const ok = await run(() => api('POST', '/api/finance/payments', { ...formData(f), due_id: due.id }), 'Payment recorded.', e.submitter);
          if (ok) { close(); loadDues(); loadPayments(); }
        });
        return f;
      });
    }

    async function loadDues() {
      const { period, status } = formData(filter);
      const q = new URLSearchParams({ period, status });
      const data = await run(() => api('GET', `/api/finance/dues?${q}`));
      if (!data) return;
      const pendingTotal = data.dues.reduce((t, d) => t + d.pending, 0);
      duesBox.replaceChildren(
        h('p', { class: 'muted' }, `${data.dues.length} bill(s) · pending ${money(pendingTotal)}`),
        table([
          { label: 'Flat', render: (r) => r.flat_no },
          { label: 'Member', render: (r) => r.member_name },
          { label: 'Month', render: (r) => monthName(r.period) },
          { label: 'Amount', num: true, render: (r) => money(r.amount) },
          { label: 'Paid', num: true, render: (r) => money(r.paid) },
          { label: 'Pending', num: true, render: (r) => money(r.pending) },
          { label: 'Status', render: dueStatus },
          { label: '', render: (r) => (r.pending <= 0 ? ''
            : r.user_id === state.me.id ? h('span', { class: 'meta' }, 'Your flat') : h('button', { class: 'small', onclick: () => paymentDialog(r) }, 'Record payment')) },
        ], data.dues, 'No bills match.'));
    }

    async function loadPayments() {
      const data = await run(() => api('GET', '/api/finance/payments'));
      if (!data) return;
      paymentsBox.replaceChildren(paymentsTable(data.payments));
    }

    main.append(h('h1', null, 'Dues & Payments'),
      h('div', { class: 'card' }, h('h3', null, 'Monthly maintenance bills'),
        h('p', { class: 'muted' }, 'Creates one bill per active member for the month, using the amount and due day from Settings.'), genForm),
      h('div', { class: 'card' }, h('h3', null, 'Bills'), filter, duesBox),
      h('div', { class: 'card' }, h('h3', null, 'Recent payments'), paymentsBox));
    await Promise.all([loadDues(), loadPayments()]);
  },

  async expenses(main) {
    const categories = ['Security', 'Housekeeping', 'Electricity', 'Water', 'Lift Maintenance', 'Repairs', 'Gardening', 'Other'];
    const proof = proofFields('payment_mode', { cashRequired: true });

    const form = h('form', null,
      h('div', { class: 'row' },
        h('label', null, 'Payment date', h('input', { type: 'date', name: 'spent_on', value: todayStr(), max: todayStr(), required: true })),
        h('label', null, 'Category', h('input', { name: 'category', list: 'categories', required: true, maxlength: 50 })),
        h('label', null, 'Amount', h('input', { type: 'number', name: 'amount', step: '0.01', min: '0.01', required: true }))),
      h('div', { class: 'row' },
        h('label', null, 'Paid to (person / company)', h('input', { name: 'paid_to', required: true, maxlength: 100 })),
        h('label', null, 'Payment mode', proof.select),
        h('label', null, proof.label, proof.input)),
      h('label', null, 'Description (optional)', h('input', { name: 'description', maxlength: 200, placeholder: 'e.g. Security guard salaries for October' })),
      h('datalist', { id: 'categories' }, categories.map((c) => h('option', { value: c }))),
      h('button', { type: 'submit' }, 'Add expense'));
    const list = h('div');
    async function load() {
      const data = await run(() => api('GET', '/api/finance/expenses'));
      if (!data) return;
      list.replaceChildren(table([
        { label: 'Payment date', render: (e) => fmtDate(e.spent_on) },
        { label: 'Category', render: (e) => e.category },
        { label: 'Paid to', render: (e) => e.paid_to || '' },
        { label: 'Description', render: (e) => e.description || '' },
        { label: 'Mode', render: (e) => e.payment_mode || '' },
        { label: 'UTR / Cheque / Cash memo No.', render: (e) => (e.payment_mode === 'Cash' && e.reference
          ? [e.reference, h('div', { class: 'meta' }, 'Original with Secretary')] : e.reference || '') },
        { label: 'Amount', num: true, render: (e) => money(e.amount) },
        { label: 'Recorded by', render: (e) => e.recorded_by || '' },
      ], data.expenses, 'No expenses yet.'));
    }
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const ok = await run(() => api('POST', '/api/finance/expenses', formData(form)), 'Expense added.', e.submitter);
      if (ok) { form.reset(); form.spent_on.value = todayStr(); proof.update(); load(); }
    });
    main.append(h('h1', null, 'Expenses'),
      h('p', { class: 'muted' }, 'Record every society payment (salaries, bills, maintenance work) with who was paid and the proof: UTR for bank / UPI, cheque number, or cash memo number for cash. For cash payments, enter the cash memo number here; the Secretary keeps the original paper cash memo as the record.'),
      h('div', { class: 'card' }, h('h3', null, 'Add expense'), form), h('div', { class: 'card' }, list));
    await load();
  },

  async defaulters(main) {
    const data = await api('GET', '/api/finance/defaulters');
    main.append(h('h1', null, 'Defaulters & Reminders'));
    if (!data.defaulters.length) {
      main.append(h('div', { class: 'card' }, h('p', { class: 'empty' }, 'No defaulters. All due maintenance has been paid.')));
      return;
    }
    const total = data.defaulters.reduce((t, d) => t + d.pending, 0);

    const groupForm = h('form', null,
      h('label', null, 'Message (sent to every member on the society notice board)',
        h('textarea', { name: 'message', rows: 10, maxlength: 5000, value: data.group_preview, required: true })),
      h('button', { type: 'submit' }, 'Send group reminder'));
    groupForm.addEventListener('submit', (e) => {
      e.preventDefault();
      run(() => api('POST', '/api/finance/reminders/group', formData(groupForm)),
        (r) => `Group reminder sent to ${r.recipients} member(s).`, e.submitter);
    });

    function reminderDialog(d) {
      openDialog(`Reminder to ${d.member_name} (Flat ${d.flat_no})`, (close) => {
        const f = h('form', null,
          h('p', { class: 'muted' }, 'Only this member will see this message.'),
          h('label', null, 'Message', h('textarea', { name: 'message', maxlength: 5000, value: d.reminder_preview, required: true })),
          h('div', { class: 'actions' }, h('button', { type: 'submit' }, 'Send reminder'),
            h('button', { type: 'button', class: 'secondary', onclick: close }, 'Cancel')));
        f.addEventListener('submit', async (e) => {
          e.preventDefault();
          const ok = await run(() => api('POST', '/api/finance/reminders/individual', { ...formData(f), user_id: d.user_id }),
            (r) => `Reminder sent to ${r.sent_to}.`, e.submitter);
          if (ok) close();
        });
        return f;
      });
    }

    main.append(
      h('div', { class: 'stats' }, stat('Defaulters', String(data.defaulters.length), 'bad'), stat('Overdue amount', money(total), 'bad')),
      h('div', { class: 'card' }, h('h3', null, 'Defaulter list'), table([
        { label: 'Flat', render: (d) => d.flat_no },
        { label: 'Member', render: (d) => d.member_name },
        { label: 'Phone', render: (d) => d.phone || '' },
        { label: 'Months overdue', render: (d) => d.months.map(monthName).join(', ') },
        { label: 'Overdue amount', num: true, render: (d) => money(d.pending) },
        { label: '', render: (d) => h('button', { class: 'small', onclick: () => reminderDialog(d) }, 'Send reminder') },
      ], data.defaulters)),
      h('div', { class: 'card' }, h('h3', null, 'Reminder to society group'), groupForm));
  },

  async verification(main) {
    const pendingBox = h('div');
    const historyBox = h('div');

    function reviewDialog(s, action) {
      const confirming = action === 'confirm';
      openDialog(confirming ? 'Confirm payment' : 'Reject payment', (close) => {
        const f = h('form', null,
          h('p', null, `Flat ${s.flat_no} (${s.member_name}) · ${monthName(s.period)} · ${money(s.amount)}`),
          h('p', null, `Transfer date ${fmtDate(s.paid_on)} · UTR `, h('strong', null, s.reference)),
          confirming
            ? h('p', { class: 'muted' }, 'Confirm only after finding this transfer in the society bank statement. The bill will be marked paid and a receipt generated.')
            : h('label', null, 'Reason (shown to the member)', h('textarea', { name: 'note', required: true, maxlength: 300, value: 'Transfer not found in the bank statement. Please check the UTR and submit again.' })),
          h('div', { class: 'actions' },
            h('button', { type: 'submit', class: confirming ? null : 'danger' }, confirming ? 'Confirm – mark as paid' : 'Reject'),
            h('button', { type: 'button', class: 'secondary', onclick: close }, 'Cancel')));
        f.addEventListener('submit', async (e) => {
          e.preventDefault();
          const ok = await run(() => api('POST', `/api/finance/submissions/${s.id}/${action}`, formData(f)),
            (r) => (confirming
              ? `Payment confirmed. Flat ${s.flat_no} ${monthName(s.period)} is marked paid and receipt ${r.submission.receipt_no} is ready (see Reviewed below, Financial Health and Dues & Payments).`
              : 'Payment rejected. The member can see the reason.'), e.submitter);
          if (ok) { close(); load(); updateVerificationCount(); }
        });
        return f;
      });
    }

    async function load() {
      const data = await run(() => api('GET', '/api/finance/submissions'));
      if (!data) return;
      const pending = data.submissions.filter((s) => s.status === 'pending');
      pendingBox.replaceChildren(table([
        { label: 'Submitted', render: (s) => fmtDate(s.submitted_at) },
        { label: 'Flat', render: (s) => s.flat_no },
        { label: 'Member', render: (s) => s.member_name },
        { label: 'For month', render: (s) => monthName(s.period) },
        { label: 'Amount', num: true, render: (s) => money(s.amount) },
        { label: 'Transfer date', render: (s) => fmtDate(s.paid_on) },
        { label: 'UTR', render: (s) => s.reference },
        { label: 'Email', render: (s) => h('span', { class: 'meta' }, s.notify_status || 'Sending…') },
        { label: '', render: (s) => (s.user_id === state.me.id
          ? h('span', { class: 'meta' }, 'Your own payment – another committee member verifies it')
          : h('div', { class: 'actions' },
            h('button', { class: 'small', onclick: () => reviewDialog(s, 'confirm') }, 'Confirm'),
            h('button', { class: 'small secondary', onclick: () => reviewDialog(s, 'reject') }, 'Reject'))) },
      ], pending, 'No payments waiting for verification.'));
      historyBox.replaceChildren(table([
        { label: 'Reviewed', render: (s) => fmtDate(s.reviewed_at) },
        { label: 'Flat', render: (s) => s.flat_no },
        { label: 'For month', render: (s) => monthName(s.period) },
        { label: 'Amount', num: true, render: (s) => money(s.amount) },
        { label: 'UTR', render: (s) => s.reference },
        { label: 'Result', render: submissionBadge },
        { label: 'By', render: (s) => s.reviewed_by || '' },
        { label: 'Receipt / note', render: (s) => (s.status === 'rejected' ? s.review_note
          : s.payment_id ? [s.receipt_no, ' ', receiptLink({ id: s.payment_id })] : '') },
      ], data.submissions.filter((s) => s.status !== 'pending'), 'Nothing reviewed yet.'));
    }
    autoRefresh(() => { load(); updateVerificationCount(); });

    main.append(h('h1', null, 'Payment Verification'),
      h('p', { class: 'muted' }, 'Bank transfers reported by members. Check each one against the society bank statement, then confirm or reject it.'),
      h('div', { class: 'card' }, h('h3', null, 'Waiting for verification'), pendingBox),
      h('div', { class: 'card' }, h('h3', null, 'Reviewed'), historyBox));
    await load();
  },

  async reminderLog(main) {
    const { reminders } = await api('GET', '/api/finance/reminders');
    main.append(h('h1', null, 'Reminder Log'), h('div', { class: 'card' }, table([
      { label: 'Sent', render: (r) => fmtDate(r.sent_at) },
      { label: 'Type', render: (r) => badge(r.kind === 'group' ? 'group' : 'one-to-one', r.kind) },
      { label: 'To', render: (r) => (r.kind === 'group' ? 'All members' : `${r.member_name} (Flat ${r.flat_no})`) },
      { label: 'Message', render: (r) => h('div', { class: 'message' }, r.message) },
      { label: 'Sent by', render: (r) => r.sent_by || 'Automatic' },
    ], reminders, 'No reminders sent yet.')));
  },

  // ----- Admin -----
  async users(main) {
    const list = h('div');
    async function load() {
      const data = await run(() => api('GET', '/api/users'));
      if (!data) return;
      list.replaceChildren(table([
        { label: 'Username', render: (u) => u.username },
        { label: 'Name', render: (u) => u.full_name },
        { label: 'Role', render: (u) => u.role },
        { label: 'Flat', render: (u) => u.flat_no || '' },
        { label: 'Payment option', render: (u) => (u.role !== 'admin' ? planLabel(u.payment_plan) : '') },
        { label: 'Phone', render: (u) => u.phone || '' },
        { label: 'Email', render: (u) => u.email || '' },
        { label: 'Status', render: (u) => badge(u.active ? 'active' : 'inactive') },
        { label: '', render: (u) => h('button', { class: 'small secondary', onclick: () => userDialog(u) }, 'Edit') },
      ], data.users));
    }

    function userDialog(u) {
      const editing = !!u;
      openDialog(editing ? `Edit ${u.username}` : 'Add user', (close) => {
        const f = h('form', null,
          editing ? null : h('label', null, 'Username', h('input', { name: 'username', required: true, pattern: '[A-Za-z0-9._\\-]{3,32}', maxlength: 32 })),
          h('label', null, 'Full name', h('input', { name: 'full_name', required: true, maxlength: 100, value: u?.full_name })),
          h('div', { class: 'row' },
            h('label', null, 'Role', h('select', { name: 'role', value: u?.role || 'member' },
              h('option', { value: 'member' }, 'Member'), h('option', { value: 'secretary' }, 'Secretary'),
              h('option', { value: 'chairman' }, 'Chairman'), h('option', { value: 'admin' }, 'Admin'))),
            h('label', null, 'Flat number (member, chairman, secretary)', h('input', { name: 'flat_no', maxlength: 20, value: u?.flat_no || '' }))),
          h('label', null, 'Payment option (residents)', h('select', { name: 'payment_plan', value: u?.payment_plan || 'monthly' },
            h('option', { value: 'monthly' }, 'Monthly – reminder on the 5th of every month'),
            h('option', { value: 'half_yearly' }, '6-monthly – reminder on 5 April and 5 October'))),
          h('div', { class: 'row' },
            h('label', null, 'Phone', h('input', { name: 'phone', maxlength: 20, value: u?.phone || '' })),
            h('label', null, 'Email', h('input', { type: 'email', name: 'email', maxlength: 100, value: u?.email || '' }))),
          h('label', null, editing ? 'New password (leave blank to keep current)' : 'Password',
            h('input', { type: 'password', name: 'password', minlength: 6, maxlength: 128, required: !editing, autocomplete: 'new-password' })),
          editing ? h('label', { class: 'check' }, h('input', { type: 'checkbox', name: 'active', checked: u.active }), 'Active (can log in)') : null,
          h('div', { class: 'actions' }, h('button', { type: 'submit' }, 'Save'),
            h('button', { type: 'button', class: 'secondary', onclick: close }, 'Cancel')));
        f.addEventListener('submit', async (e) => {
          e.preventDefault();
          const body = formData(f);
          if (editing) body.active = f.active.checked;
          const ok = await run(() => (editing ? api('PUT', `/api/users/${u.id}`, body) : api('POST', '/api/users', body)),
            editing ? 'User updated.' : 'User added.', e.submitter);
          if (ok) { close(); load(); }
        });
        return f;
      });
    }

    main.append(h('div', { class: 'page-head' }, h('h1', null, 'Users'), h('button', { onclick: () => userDialog(null) }, 'Add user')),
      h('div', { class: 'card' }, list));
    await load();
  },

  async settings(main) {
    const { settings: s } = await api('GET', '/api/settings');
    const form = h('form', null,
      h('h3', null, 'Society'),
      h('label', null, 'Society name', h('input', { name: 'society_name', required: true, maxlength: 120, value: s.society_name })),
      h('label', null, 'Address', h('input', { name: 'society_address', maxlength: 300, value: s.society_address })),
      h('h3', null, 'Maintenance'),
      h('div', { class: 'row' },
        h('label', null, 'Currency symbol', h('input', { name: 'currency_symbol', required: true, maxlength: 5, value: s.currency_symbol })),
        h('label', null, 'Monthly maintenance amount', h('input', { type: 'number', name: 'monthly_maintenance', step: '0.01', min: '0.01', required: true, value: s.monthly_maintenance })),
        h('label', null, 'Due day of month (1-28)', h('input', { type: 'number', name: 'due_day', min: 1, max: 28, required: true, value: s.due_day }))),
      h('h3', null, 'Reminder messages'),
      h('p', { class: 'muted' }, 'Placeholders: {society}, {currency}. Group: {defaulters}, {count}. One-to-one: {name}, {flat}, {amount}, {months}.'),
      h('label', null, 'Group reminder', h('textarea', { name: 'reminder_group_template', required: true, maxlength: 2000, value: s.reminder_group_template })),
      h('label', null, 'One-to-one reminder', h('textarea', { name: 'reminder_individual_template', required: true, maxlength: 2000, value: s.reminder_individual_template })),
      h('h3', null, 'Automatic reminders'),
      h('p', { class: 'muted' }, 'Sent automatically on the 5th of every month to monthly members, and on 5 April and 5 October to 6-monthly members. Members who have already paid for the period are skipped. Placeholders: {society}, {currency}, {name}, {flat}, {amount}, {period}, {due_date}.'),
      h('label', null, 'Monthly members', h('textarea', { name: 'reminder_auto_monthly_template', required: true, maxlength: 2000, value: s.reminder_auto_monthly_template })),
      h('label', null, '6-monthly members', h('textarea', { name: 'reminder_auto_half_yearly_template', required: true, maxlength: 2000, value: s.reminder_auto_half_yearly_template })),
      h('h3', null, 'Society bank account (for member net banking payments)'),
      h('p', { class: 'muted' }, 'Shown to members when they click Pay. Members cannot pay online until account name, number and IFSC are filled.'),
      h('div', { class: 'row' },
        h('label', null, 'Account name', h('input', { name: 'bank_account_name', maxlength: 100, value: s.bank_account_name })),
        h('label', null, 'Account number', h('input', { name: 'bank_account_number', maxlength: 20, pattern: '[0-9]{6,20}', value: s.bank_account_number }))),
      h('div', { class: 'row' },
        h('label', null, 'IFSC', h('input', { name: 'bank_ifsc', maxlength: 11, pattern: '[A-Za-z]{4}0[A-Za-z0-9]{6}', value: s.bank_ifsc })),
        h('label', null, 'Bank and branch', h('input', { name: 'bank_name', maxlength: 100, value: s.bank_name }))),
      h('h3', null, 'Email notifications to Secretary'),
      h('p', { class: 'muted' }, 'When a member submits a bank transfer, an email goes to every active Secretary\'s email address (set on the Users page). SMTP username/password are the sending mailbox credentials, separate from recipients\' email addresses. For Gmail use server smtp.gmail.com, port 465, SSL, your full Gmail address as username and sender, and a current Google App Password (not your regular Gmail password). Enter the App Password without spaces. Use Send test email after saving.'),
      h('div', { class: 'row' },
        h('label', null, 'Email server (SMTP)', h('input', { name: 'smtp_host', maxlength: 200, placeholder: 'smtp.gmail.com', value: s.smtp_host })),
        h('label', null, 'Port', h('input', { type: 'number', name: 'smtp_port', min: 1, max: 65535, value: s.smtp_port })),
        h('label', null, 'Security', h('select', { name: 'smtp_security', value: s.smtp_security },
          h('option', { value: 'ssl' }, 'SSL (port 465)'), h('option', { value: 'starttls' }, 'STARTTLS (port 587)'), h('option', { value: 'none' }, 'None')))),
      h('div', { class: 'row' },
        h('label', null, 'Username', h('input', { name: 'smtp_user', maxlength: 200, autocomplete: 'off', value: s.smtp_user })),
        h('label', null, 'Password', h('input', { type: 'password', name: 'smtp_password', maxlength: 200, autocomplete: 'new-password',
          placeholder: s.smtp_password_set ? 'Saved – leave blank to keep' : '' }))),
      h('label', null, 'Sender email address', h('input', { type: 'email', name: 'smtp_from', maxlength: 100, value: s.smtp_from })),
      h('button', { type: 'submit' }, 'Save settings'));

    const testForm = h('form', { class: 'toolbar' },
      h('label', null, 'Send a test email to', h('input', { type: 'email', name: 'to', value: state.me.email || '', required: true })),
      h('button', { type: 'submit', class: 'secondary' }, 'Send test email'));
    testForm.addEventListener('submit', (e) => {
      e.preventDefault();
      run(() => api('POST', '/api/settings/test-email', formData(testForm)), (r) => `Test email sent to ${r.sent_to}.`, e.submitter);
    });
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const ok = await run(() => api('PUT', '/api/settings', formData(form)), 'Settings saved.', e.submitter);
      if (ok) {
        state.settings = { ...state.settings, ...ok.settings };
        document.querySelector('.topbar .brand').textContent = state.settings.society_name;
      }
    });
    main.append(h('h1', null, 'Site Settings'), h('div', { class: 'card' }, form),
      h('div', { class: 'card' }, h('h3', null, 'Test email'), h('p', { class: 'muted' }, 'Save the settings first.'), testForm));
  },
};

const NAV = {
  member: [['myDues', 'My Maintenance'], ['notices', 'Notices'], ['reports', 'Financial Reports']],
  chairman: [['dashboard', 'Financial Health'], ['verification', 'Payment Verification'], ['dues', 'Dues & Payments'], ['expenses', 'Expenses'],
    ['defaulters', 'Defaulters & Reminders'], ['reminderLog', 'Reminder Log'], ['reports', 'Published Reports'],
    ['myDues', 'My Maintenance'], ['notices', 'My Notices']],
  admin: [['users', 'Users'], ['settings', 'Site Settings']],
};
NAV.secretary = NAV.chairman;

// Shows how many bank transfers are waiting for verification next to the menu item.
async function updateVerificationCount() {
  const link = document.querySelector('nav.side a[href="#/verification"]');
  if (!link) return;
  try {
    const { submissions } = await api('GET', '/api/finance/submissions?status=pending');
    link.querySelector('.count')?.remove();
    if (submissions.length) link.append(' ', h('span', { class: 'count' }, String(submissions.length)));
  } catch { /* the page itself reports errors */ }
}

// ---------- Shell ----------
function renderLogin(message, messageType = 'error') {
  flashEl = h('div');
  const form = h('form', null,
    h('label', null, 'Username', h('input', { name: 'username', required: true, autocomplete: 'username', autofocus: true })),
    h('label', null, 'Password', h('input', { type: 'password', name: 'password', required: true, autocomplete: 'current-password' })),
    h('button', { type: 'submit' }, 'Log in'));
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const data = await run(() => api('POST', '/api/login', formData(form)), null, e.submitter);
    if (data) {
      state.me = data.user;
      state.settings = data.settings;
      history.replaceState(null, '', location.pathname);
      renderShell();
    }
  });

  const card = h('div', { class: 'card login-card' },
    h('h1', null, 'Society Maintenance'), h('p', { class: 'sub' }, 'Log in to continue'),
    flashEl, form,
    h('button', { type: 'button', class: 'text-button', onclick: showRecovery }, 'Forgot password?'));

  function showRecovery() {
    const back = h('button', { type: 'button', class: 'text-button', onclick: () => renderLogin() }, 'Back to log in');
    const requestForm = h('form', null,
      h('p', { class: 'muted' }, 'Recovery codes go to the email address saved on your user account. Email delivery must be configured in Site Settings. If no code arrives, ask an administrator to check your saved email address and use Send test email.'),
      h('label', null, 'Username', h('input', { name: 'username', required: true, maxlength: 64, autocomplete: 'username' })),
      h('div', { class: 'actions' },
        h('button', { type: 'submit' }, 'Send recovery code'), back));
    requestForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const result = await run(() => api('POST', '/api/password-reset/request', formData(requestForm)), null, e.submitter);
      if (!result) return;
      if (!result.email_configured) {
        flash(result.message, 'error');
        return;
      }
      const username = formData(requestForm).username;
      const resetForm = h('form', null,
        h('p', { class: 'muted' }, 'If your account has a registered email, enter the 12-digit code sent there. Check spam if needed. The code expires in 15 minutes.'),
        h('input', { type: 'hidden', name: 'username', value: username }),
        h('label', null, 'Recovery code', h('input', { name: 'code', required: true, inputmode: 'numeric', pattern: '[0-9]{12}', minlength: 12, maxlength: 12, autocomplete: 'one-time-code' })),
        h('label', null, 'New password (6-128 characters)', h('input', { type: 'password', name: 'new_password', required: true, minlength: 6, maxlength: 128, autocomplete: 'new-password' })),
        h('label', null, 'Confirm new password', h('input', { type: 'password', name: 'confirm_password', required: true, minlength: 6, maxlength: 128, autocomplete: 'new-password' })),
        h('div', { class: 'actions' },
          h('button', { type: 'submit' }, 'Reset password'),
          h('button', { type: 'button', class: 'text-button', onclick: showRecovery }, 'Request another code'),
          back));
      resetForm.addEventListener('submit', async (submitEvent) => {
        submitEvent.preventDefault();
        const body = formData(resetForm);
        if (body.new_password !== body.confirm_password) {
          flash('New passwords do not match.', 'error');
          return;
        }
        const done = await run(() => api('POST', '/api/password-reset/complete', {
          username: body.username,
          code: body.code,
          new_password: body.new_password,
        }), null, submitEvent.submitter);
        if (done) renderLogin('Password reset. Log in with your new password.', 'ok');
      });
      flash(result.message, 'ok');
      card.replaceChildren(h('h1', null, 'Reset password'), h('p', { class: 'sub' }, 'Verify your account'), flashEl, resetForm);
    });
    card.replaceChildren(h('h1', null, 'Forgot password'), h('p', { class: 'sub' }, 'Request a recovery code'), flashEl, requestForm);
  }

  root.replaceChildren(h('div', { class: 'login-wrap' }, card));
  if (message) flash(message, messageType);
}

async function renderShell() {
  const nav = NAV[state.me.role];
  const key = location.hash.slice(2);
  const current = nav.find(([k]) => k === key) ? key : nav[0][0];
  const main = h('main');
  flashEl = h('div');

  const changePassword = h('button', { class: 'small secondary', onclick: () => {
    openDialog('Change password', (close) => {
      const form = h('form', null,
        h('label', null, 'Current password',
          h('input', { type: 'password', name: 'current_password', required: true, maxlength: 128, autocomplete: 'current-password' })),
        h('label', null, 'New password (6-128 characters)',
          h('input', { type: 'password', name: 'new_password', required: true, minlength: 6, maxlength: 128, autocomplete: 'new-password' })),
        h('label', null, 'Confirm new password',
          h('input', { type: 'password', name: 'confirm_password', required: true, minlength: 6, maxlength: 128, autocomplete: 'new-password' })),
        h('div', { class: 'actions' },
          h('button', { type: 'submit' }, 'Update password'),
          h('button', { type: 'button', class: 'secondary', onclick: close }, 'Cancel')));
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        const body = formData(form);
        if (body.new_password !== body.confirm_password) {
          flash('New passwords do not match.', 'error');
          return;
        }
        const ok = await run(() => api('POST', '/api/me/password', {
          current_password: body.current_password,
          new_password: body.new_password,
        }), 'Password updated. Other sessions have been signed out.', e.submitter);
        if (ok) close();
      });
      return form;
    });
  } }, 'Change password');

  const logout = h('button', { class: 'small', onclick: async () => {
    await api('POST', '/api/logout').catch(() => {});
    state.me = null;
    renderLogin();
  } }, 'Log out');

  root.replaceChildren(
    h('header', { class: 'topbar' },
      h('div', { class: 'brand' }, state.settings.society_name),
      h('div', { class: 'who' }, h('span', null, state.me.full_name), h('span', { class: 'role' }, state.me.role), changePassword, logout)),
    h('div', { class: 'shell' },
      h('nav', { class: 'side' }, nav.map(([k, label]) => [
        k === 'myDues' && state.me.role !== 'member' ? h('div', { class: 'nav-label' }, `My flat ${state.me.flat_no || ''}`) : null,
        h('a', { href: `#/${k}`, class: k === current ? 'active' : null }, label)])),
      main));

  main.append(flashEl);
  const content = h('div');
  main.append(content);
  updateVerificationCount();
  try {
    await pages[current](content);
  } catch (err) {
    flash(err.message, 'error');
  }
}

window.addEventListener('hashchange', () => { if (state.me) renderShell(); });

(async function start() {
  try {
    const data = await fetch('/api/me').then((r) => (r.ok ? r.json() : null));
    if (data) {
      state.me = data.user;
      state.settings = data.settings;
      renderShell();
      return;
    }
  } catch { /* fall through to login */ }
  renderLogin();
}());
