'use strict';

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

// Money is stored as integer paise/cents to avoid floating point errors.
function toCents(value) {
  const n = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
  if (typeof n !== 'number' || !Number.isFinite(n)) return NaN;
  return Math.round(n * 100);
}

function fromCents(cents) {
  return Math.round(cents) / 100;
}

function pad(n) {
  return String(n).padStart(2, '0');
}

function today() {
  const d = new Date();
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function currentPeriod() {
  return today().slice(0, 7);
}

function isPeriod(s) {
  return typeof s === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(s);
}

function isDate(s) {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

function addMonths(period, delta) {
  const [y, m] = period.split('-').map(Number);
  const idx = y * 12 + (m - 1) + delta;
  return `${Math.floor(idx / 12)}-${pad((idx % 12) + 1)}`;
}

function monthsBetween(from, to) {
  const out = [];
  for (let p = from; p <= to; p = addMonths(p, 1)) out.push(p);
  return out;
}

// Validates an optional/required string field and returns the trimmed value.
function text(body, field, { required = false, max = 200, label = field } = {}) {
  const v = body[field];
  if (v === undefined || v === null || (typeof v === 'string' && v.trim() === '')) {
    if (required) throw new HttpError(400, `${label} is required`);
    return '';
  }
  if (typeof v !== 'string') throw new HttpError(400, `${label} must be text`);
  const t = v.trim();
  if (t.length > max) throw new HttpError(400, `${label} must be at most ${max} characters`);
  return t;
}

function amount(body, field, label = 'Amount') {
  const cents = toCents(body[field]);
  if (!Number.isInteger(cents) || cents <= 0) throw new HttpError(400, `${label} must be a positive number`);
  if (cents > 100_000_000_00) throw new HttpError(400, `${label} is too large`);
  return cents;
}

function fillTemplate(template, values) {
  return template.replace(/\{(\w+)\}/g, (m, key) => (key in values ? String(values[key]) : m));
}

module.exports = {
  HttpError, toCents, fromCents, today, currentPeriod, isPeriod, isDate,
  addMonths, monthsBetween, text, amount, fillTemplate,
};
