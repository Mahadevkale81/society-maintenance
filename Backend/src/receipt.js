'use strict';
// Builds a one-page PDF payment receipt using the standard Helvetica fonts.
// Standard PDF fonts cannot draw the rupee sign, so it is written as "Rs.".
const { formatPeriod, formatAmount } = require('./finance');

function receiptNo(paymentId) {
  return `R-${String(paymentId).padStart(6, '0')}`;
}

// Keeps text within the WinAnsi character set and escapes PDF string syntax.
function pdfString(value) {
  const s = String(value ?? '')
    .replace(/₹\s*/g, 'Rs. ')
    .replace(/[–—]/g, '-')
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[^\x20-\x7E\xA0-\xFF]/g, '?');
  return `(${s.replace(/[\\()]/g, '\\$&')})`;
}

function truncate(s, max) {
  const t = String(s ?? '');
  return t.length > max ? `${t.slice(0, max - 3)}...` : t;
}

function formatDate(isoDate) {
  const [y, m, d] = isoDate.slice(0, 10).split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' });
}

function buildPdf(content) {
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R /F2 5 0 R >> >> /Contents 6 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>',
    `<< /Length ${Buffer.byteLength(content, 'latin1')} >>\nstream\n${content}\nendstream`,
  ];
  let out = '%PDF-1.4\n%\xE2\xE3\xCF\xD3\n';
  const offsets = [];
  objects.forEach((obj, i) => {
    offsets.push(Buffer.byteLength(out, 'latin1'));
    out += `${i + 1} 0 obj\n${obj}\nendobj\n`;
  });
  const xrefAt = Buffer.byteLength(out, 'latin1');
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  out += offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('');
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefAt}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}

// The proof-of-payment row, labelled for the payment mode.
const PROOF_LABELS = {
  'Bank Transfer': 'UTR number',
  UPI: 'UPI transaction number',
  Cheque: 'Cheque number',
  Cash: 'Cash memo number',
};

function proofRow(mode, reference) {
  if (mode === 'Cash' && !reference) return [];
  return [[PROOF_LABELS[mode] || 'Reference', reference || 'Not recorded']];
}

// r: { payment_id, paid_on, amount, mode, reference, period, bill_amount, balance_after,
//      member_name, flat_no, recorded_by }  (amounts in currency units)
// settings: society settings
function receiptPdf(r, settings) {
  const cur = settings.currency_symbol === '₹' ? 'Rs. ' : settings.currency_symbol;
  const money = (n) => `${cur}${formatAmount(n)}`;
  const ops = [];
  const text = (x, y, str, { size = 11, bold = false } = {}) =>
    ops.push(`BT /${bold ? 'F2' : 'F1'} ${size} Tf ${x} ${y} Td ${pdfString(str)} Tj ET`);

  ops.push('0.8 w 40 400 515 410 re S');
  text(60, 775, truncate(settings.society_name, 60), { size: 16, bold: true });
  if (settings.society_address) text(60, 757, truncate(settings.society_address, 95), { size: 10 });
  ops.push('0.5 w 60 742 m 535 742 l S');
  text(60, 715, 'MAINTENANCE PAYMENT RECEIPT', { size: 13, bold: true });

  const rows = [
    ['Receipt No.', receiptNo(r.payment_id)],
    ['Payment date', formatDate(r.paid_on)],
    ['Received from', truncate(r.member_name, 60)],
    ['Flat No.', r.flat_no],
    ['Maintenance for', formatPeriod(r.period)],
    ['Bill amount', money(r.bill_amount)],
    ['Amount received', money(r.amount), true],
    ['Payment mode', r.mode],
    ...proofRow(r.mode, r.reference),
    ['Balance for this month', money(r.balance_after)],
    ['Recorded by', r.recorded_by || '-'],
  ];
  let y = 685;
  for (const [label, value, bold] of rows) {
    text(60, y, label, { size: 11 });
    text(220, y, value, { size: 11, bold: !!bold });
    y -= 22;
  }
  text(60, 415, 'This is a computer-generated receipt.', { size: 9 });
  return buildPdf(ops.join('\n'));
}

module.exports = { receiptNo, receiptPdf, PROOF_LABELS };
