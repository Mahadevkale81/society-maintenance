'use strict';
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const {
  openDb, getSettings, transaction, PAYMENT_PLANS, RESIDENT_ROLES, RESIDENT_SQL, EXPENSE_MODES,
} = require('./db');
const auth = require('./auth');
const finance = require('./finance');
const { receiptNo, receiptPdf } = require('./receipt');
const { sendMail, mailConfig, EMAIL_RE } = require('./mailer');
const secrets = require('./secrets');
const {
  HttpError, fromCents, today, isPeriod, isDate, monthsBetween, text, amount,
} = require('./util');

const PUBLIC_DIR = path.join(__dirname, '..', '..', 'Frontend');
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
};

const ROLES = ['admin', 'chairman', 'secretary', 'member'];
const ADMIN = ['admin'];
const FINANCE = ['chairman', 'secretary'];
// Members, Chairman and Secretary all live in a flat and pay maintenance.
const RESIDENT = RESIDENT_ROLES;
const ANY = ROLES;
const PAYMENT_MODES = ['Cash', 'UPI', 'Cheque', 'Bank Transfer'];
const MAX_REPORT_MONTHS = 36;

const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'Content-Security-Policy': "default-src 'self'; style-src 'self'; script-src 'self'; img-src 'self' data:",
};

function parseCookies(header = '') {
  const out = {};
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

function sendJson(res, status, data, extraHeaders = {}) {
  res.writeHead(status, {
    ...SECURITY_HEADERS,
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...extraHeaders,
  });
  res.end(JSON.stringify(data));
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > 1_000_000) {
        reject(new HttpError(413, 'Request too large'));
        req.destroy();
      } else chunks.push(c);
    });
    req.on('end', () => {
      if (!chunks.length) return resolve({});
      try {
        const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error();
        resolve(body);
      } catch {
        reject(new HttpError(400, 'Invalid JSON body'));
      }
    });
    req.on('error', reject);
  });
}

function serveStatic(pathname, res) {
  let rel;
  try {
    rel = decodeURIComponent(pathname === '/' ? '/index.html' : pathname);
  } catch {
    throw new HttpError(400, 'Bad path');
  }
  const file = path.normalize(path.join(PUBLIC_DIR, rel));
  if (!file.startsWith(PUBLIC_DIR + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
    throw new HttpError(404, 'Not found');
  }
  res.writeHead(200, {
    ...SECURITY_HEADERS,
    'Content-Type': MIME[path.extname(file)] || 'application/octet-stream',
    'Cache-Control': 'no-cache',
  });
  fs.createReadStream(file).pipe(res);
}

function publicUser(u) {
  return {
    id: u.id, username: u.username, full_name: u.full_name, role: u.role,
    flat_no: u.flat_no, phone: u.phone, email: u.email, payment_plan: u.payment_plan,
    ...(u.active !== undefined && { active: !!u.active }), ...(u.created_at && { created_at: u.created_at }),
  };
}

function publicSettings(s) {
  return { society_name: s.society_name, society_address: s.society_address, currency_symbol: s.currency_symbol };
}

// Failed logins allowed per client address + username before a pause.
const LOGIN_MAX_FAILURES = 10;
const LOGIN_WINDOW_MS = 15 * 60 * 1000;

// secretKey: 32-byte key (Buffer or base64) that encrypts the SMTP password in the database;
// defaults to SETTINGS_ENCRYPTION_KEY from the environment.
// cookieSecure: add the Secure flag to the session cookie (set COOKIE_SECURE=true behind HTTPS).
// trustProxy: take the client address from X-Forwarded-For (set TRUST_PROXY=true behind a hosting proxy).
function createApp({
  dbFile,
  secretKey = process.env[secrets.KEY_ENV],
  cookieSecure = process.env.COOKIE_SECURE === 'true',
  trustProxy = process.env.TRUST_PROXY === 'true',
}) {
  const cookieFlags = `HttpOnly; SameSite=Strict; Path=/${cookieSecure ? '; Secure' : ''}`;
  if (!secretKey) throw new Error(`${secrets.KEY_ENV} is not set (server.js creates it in Backend/.env)`);
  const key = Buffer.isBuffer(secretKey) ? secretKey : secrets.parseKey(secretKey);
  const db = openDb(dbFile);

  // Encrypt an email password that an older version saved as plain text.
  const storedSmtp = getSettings(db).smtp_password;
  if (storedSmtp && !secrets.isEncrypted(storedSmtp)) {
    db.prepare("UPDATE settings SET value = ? WHERE key = 'smtp_password'").run(secrets.encryptSecret(storedSmtp, key));
  }

  // Settings with the email password decrypted, for sending mail only. Never sent to the browser.
  let warnedUnreadable = false;
  function mailSettings() {
    const s = getSettings(db);
    const plain = secrets.decryptSecret(s.smtp_password, key);
    if (plain === null && !warnedUnreadable) {
      warnedUnreadable = true;
      console.warn(`The saved email password cannot be decrypted with the current ${secrets.KEY_ENV}. Enter it again in Site Settings.`);
    }
    return { ...s, smtp_password: plain || '' };
  }
  const routes = [];
  const route = (method, pattern, roles, handler) => {
    const re = new RegExp(`^${pattern.replace(/:(\w+)/g, '(?<$1>\\d+)')}$`);
    routes.push({ method, re, roles, handler });
  };

  // ---------- Authentication ----------
  // Brute-force protection: after LOGIN_MAX_FAILURES wrong passwords for one username from one
  // address, further attempts are refused until LOGIN_WINDOW_MS has passed since the first failure.
  const loginFailures = new Map();
  function clientAddress(req) {
    if (trustProxy) {
      // The hosting proxy appends the real client address, so the last entry cannot be forged.
      const forwarded = String(req.headers['x-forwarded-for'] || '').split(',').map((s) => s.trim()).filter(Boolean);
      if (forwarded.length) return forwarded[forwarded.length - 1];
    }
    return req.socket.remoteAddress || '';
  }

  route('POST', '/api/login', null, ({ req, body, res }) => {
    const username = text(body, 'username', { required: true, max: 64, label: 'Username' });
    const password = typeof body.password === 'string' ? body.password : '';
    const now = Date.now();
    const attemptKey = `${clientAddress(req)}|${username.toLowerCase()}`;
    const failed = loginFailures.get(attemptKey);
    if (failed && now - failed.first >= LOGIN_WINDOW_MS) loginFailures.delete(attemptKey);
    else if (failed && failed.count >= LOGIN_MAX_FAILURES) {
      const minutes = Math.ceil((failed.first + LOGIN_WINDOW_MS - now) / 60000);
      throw new HttpError(429, `Too many failed login attempts. Try again in ${minutes} minute${minutes === 1 ? '' : 's'}.`);
    }
    const user = db.prepare('SELECT * FROM users WHERE username = ?').get(username);
    if (!user || !user.active || !auth.verifyPassword(password, user.password_hash)) {
      if (loginFailures.size > 10000) {
        for (const [k, v] of loginFailures) if (now - v.first >= LOGIN_WINDOW_MS) loginFailures.delete(k);
      }
      const entry = loginFailures.get(attemptKey) || { count: 0, first: now };
      entry.count += 1;
      loginFailures.set(attemptKey, entry);
      throw new HttpError(401, 'Invalid username or password');
    }
    loginFailures.delete(attemptKey);
    const { token, maxAge } = auth.createSession(db, user.id);
    res.setHeader('Set-Cookie', `sid=${token}; ${cookieFlags}; Max-Age=${maxAge}`);
    return { user: publicUser(user), settings: publicSettings(getSettings(db)) };
  });

  route('POST', '/api/password-reset/request', null, async ({ body }) => {
    const username = text(body, 'username', { required: true, max: 64, label: 'Username' });
    const settings = mailSettings();
    const cfg = mailConfig(settings);
    if (!cfg) {
      return {
        email_configured: false,
        message: 'Password recovery email is not configured. Ask an administrator to configure SMTP in Site Settings.',
      };
    }
    const message = 'If this active account has a registered email, a recovery code will be sent there. If no code arrives, ask an administrator to check the registered email and use Send test email in Site Settings.';
    const user = db.prepare('SELECT id, email FROM users WHERE username = ? COLLATE NOCASE AND active = 1').get(username);
    if (!user || !user.email || !EMAIL_RE.test(user.email)) return { email_configured: true, message };

    const now = Date.now();
    const existing = db.prepare('SELECT requested_at FROM password_reset_codes WHERE user_id = ?').get(user.id);
    if (existing && now - existing.requested_at < 60_000) return { email_configured: true, message };

    const code = String(crypto.randomInt(0, 1_000_000_000_000)).padStart(12, '0');
    const codeHash = crypto.createHash('sha256').update(code).digest('hex');
    db.prepare(`
      INSERT INTO password_reset_codes (user_id, code_hash, requested_at, expires_at, attempts)
      VALUES (?, ?, ?, ?, 0)
      ON CONFLICT(user_id) DO UPDATE SET
        code_hash = excluded.code_hash,
        requested_at = excluded.requested_at,
        expires_at = excluded.expires_at,
        attempts = 0`)
      .run(user.id, codeHash, now, now + 15 * 60_000);

    const societyName = settings.society_name;
    try {
      await sendMail(cfg, {
        to: [user.email],
        subject: `${societyName} password recovery code`,
        text: `A password reset was requested for your ${societyName} account.\n\nYour recovery code is: ${code}\n\nIt expires in 15 minutes and can only be used once. If you did not request this, ignore this email.`,
      });
    } catch (err) {
      db.prepare('UPDATE password_reset_codes SET attempts = 5 WHERE user_id = ? AND code_hash = ?').run(user.id, codeHash);
      console.error('Could not send password recovery email:', err);
    }
    return { email_configured: true, message };
  });

  route('POST', '/api/password-reset/complete', null, ({ body }) => {
    const username = text(body, 'username', { required: true, max: 64, label: 'Username' });
    const code = typeof body.code === 'string' ? body.code : '';
    const newPassword = typeof body.new_password === 'string' ? body.new_password : '';
    if (newPassword.length < 6 || newPassword.length > 128) {
      throw new HttpError(400, 'New password must be 6-128 characters');
    }
    const user = db.prepare('SELECT id FROM users WHERE username = ? COLLATE NOCASE AND active = 1').get(username);
    if (!user || !/^\d{12}$/.test(code)) throw new HttpError(400, 'Invalid or expired recovery code');

    const reset = db.prepare('SELECT code_hash, expires_at, attempts FROM password_reset_codes WHERE user_id = ?')
      .get(user.id);
    if (!reset || reset.expires_at <= Date.now() || reset.attempts >= 5) {
      db.prepare('DELETE FROM password_reset_codes WHERE user_id = ?').run(user.id);
      throw new HttpError(400, 'Invalid or expired recovery code');
    }

    const suppliedHash = crypto.createHash('sha256').update(code).digest();
    const expectedHash = Buffer.from(reset.code_hash, 'hex');
    if (expectedHash.length !== suppliedHash.length || !crypto.timingSafeEqual(suppliedHash, expectedHash)) {
      db.prepare('UPDATE password_reset_codes SET attempts = attempts + 1 WHERE user_id = ?').run(user.id);
      throw new HttpError(400, 'Invalid or expired recovery code');
    }

    transaction(db, () => {
      db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(auth.hashPassword(newPassword), user.id);
      db.prepare('DELETE FROM password_reset_codes WHERE user_id = ?').run(user.id);
      auth.destroyUserSessions(db, user.id);
    });
    return { ok: true };
  });

  route('POST', '/api/logout', null, ({ req, res }) => {
    auth.destroySession(db, parseCookies(req.headers.cookie).sid);
    res.setHeader('Set-Cookie', `sid=; ${cookieFlags}; Max-Age=0`);
    return { ok: true };
  });

  route('GET', '/api/me', ANY, ({ user }) => ({ user: publicUser(user), settings: publicSettings(getSettings(db)) }));

  // ---------- Admin: users ----------
  route('GET', '/api/users', ADMIN, () => ({
    users: db.prepare('SELECT * FROM users ORDER BY role, flat_no, full_name').all().map(publicUser),
  }));

  function validateUser(body, existing) {
    const out = {};
    if (!existing) {
      out.username = text(body, 'username', { required: true, max: 32, label: 'Username' });
      if (!/^[A-Za-z0-9._-]{3,32}$/.test(out.username)) {
        throw new HttpError(400, 'Username must be 3-32 letters, digits, dot, dash or underscore');
      }
    }
    out.full_name = text(body, 'full_name', { required: !existing, max: 100, label: 'Full name' }) || existing?.full_name;
    out.role = body.role === undefined && existing ? existing.role : body.role;
    if (!ROLES.includes(out.role)) throw new HttpError(400, 'Role must be admin, chairman, secretary or member');
    out.flat_no = body.flat_no === undefined && existing ? existing.flat_no : text(body, 'flat_no', { max: 20, label: 'Flat number' });
    const resident = RESIDENT.includes(out.role);
    if (resident && !out.flat_no) throw new HttpError(400, 'Flat number is required for members, chairman and secretary');
    out.payment_plan = body.payment_plan === undefined || body.payment_plan === ''
      ? (existing ? existing.payment_plan : 'monthly') : body.payment_plan;
    if (!PAYMENT_PLANS.includes(out.payment_plan)) throw new HttpError(400, 'Payment option must be monthly or half_yearly');
    out.phone = body.phone === undefined && existing ? existing.phone : text(body, 'phone', { max: 20, label: 'Phone' });
    out.email = body.email === undefined && existing ? existing.email : text(body, 'email', { max: 100, label: 'Email' });
    if (out.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(out.email)) throw new HttpError(400, 'Email is not valid');
    if (body.password !== undefined && body.password !== '') {
      if (typeof body.password !== 'string' || body.password.length < 6 || body.password.length > 128) {
        throw new HttpError(400, 'Password must be 6-128 characters');
      }
      out.password = body.password;
    } else if (!existing) {
      throw new HttpError(400, 'Password is required');
    }
    out.active = body.active === undefined ? (existing ? !!existing.active : true) : body.active === true;
    if (resident && out.active) {
      const clash = db.prepare(`
        SELECT full_name FROM users WHERE role IN ${RESIDENT_SQL} AND active = 1 AND flat_no = ? COLLATE NOCASE AND id != ?`)
        .get(out.flat_no, existing ? existing.id : 0);
      if (clash) throw new HttpError(409, `Flat ${out.flat_no} already belongs to ${clash.full_name}`);
    }
    return out;
  }

  route('POST', '/api/users', ADMIN, ({ body }) => {
    const u = validateUser(body, null);
    if (db.prepare('SELECT id FROM users WHERE username = ?').get(u.username)) {
      throw new HttpError(409, 'Username already exists');
    }
    const { lastInsertRowid } = db.prepare(`
      INSERT INTO users (username, password_hash, full_name, role, flat_no, phone, email, active, payment_plan)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
      u.username, auth.hashPassword(u.password), u.full_name, u.role, u.flat_no || null, u.phone || null, u.email || null,
      u.active ? 1 : 0, u.payment_plan,
    );
    return { user: publicUser(db.prepare('SELECT * FROM users WHERE id = ?').get(lastInsertRowid)) };
  });

  route('PUT', '/api/users/:id', ADMIN, ({ body, params, user }) => {
    const id = Number(params.id);
    const existing = db.prepare('SELECT * FROM users WHERE id = ?').get(id);
    if (!existing) throw new HttpError(404, 'User not found');
    const u = validateUser(body, existing);
    if (id === user.id && (u.role !== 'admin' || !u.active)) {
      throw new HttpError(400, 'You cannot remove your own admin role or deactivate yourself');
    }
    transaction(db, () => {
      db.prepare('UPDATE users SET full_name = ?, role = ?, flat_no = ?, phone = ?, email = ?, active = ?, payment_plan = ? WHERE id = ?')
        .run(u.full_name, u.role, u.flat_no || null, u.phone || null, u.email || null, u.active ? 1 : 0, u.payment_plan, id);
      if (u.password) db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(auth.hashPassword(u.password), id);
      if (u.password || !u.active || u.role !== existing.role) auth.destroyUserSessions(db, id);
    });
    return { user: publicUser(db.prepare('SELECT * FROM users WHERE id = ?').get(id)) };
  });

  // ---------- Admin: site configuration ----------
  // The email password is never sent back to the browser (it is stored encrypted).
  // A password that cannot be decrypted (key changed) counts as not set, so Admin enters it again.
  function adminSettings() {
    const s = getSettings(db);
    return { ...s, smtp_password: '', smtp_password_set: !!secrets.decryptSecret(s.smtp_password, key) };
  }

  route('GET', '/api/settings', ADMIN, () => ({ settings: adminSettings() }));

  route('POST', '/api/settings/test-email', ADMIN, async ({ body, user }) => {
    const cfg = mailConfig(mailSettings());
    if (!cfg) throw new HttpError(400, 'Save the email server and sender address first');
    const to = text(body, 'to', { max: 100, label: 'Test email address' }) || user.email;
    if (!to || !EMAIL_RE.test(to)) throw new HttpError(400, 'Enter a valid email address to send the test to');
    try {
      await sendMail(cfg, { to: [to], subject: 'Test email from Society Maintenance', text: 'Email notifications are working.' });
    } catch (err) {
      throw new HttpError(502, `Could not send email: ${err.message}`);
    }
    return { sent_to: to };
  });

  route('PUT', '/api/settings', ADMIN, ({ body }) => {
    const next = {
      society_name: text(body, 'society_name', { required: true, max: 120, label: 'Society name' }),
      society_address: text(body, 'society_address', { max: 300, label: 'Society address' }),
      currency_symbol: text(body, 'currency_symbol', { required: true, max: 5, label: 'Currency symbol' }),
      reminder_group_template: text(body, 'reminder_group_template', { required: true, max: 2000, label: 'Group reminder template' }),
      reminder_individual_template: text(body, 'reminder_individual_template', { required: true, max: 2000, label: 'Individual reminder template' }),
      reminder_auto_monthly_template: text(body, 'reminder_auto_monthly_template', { required: true, max: 2000, label: 'Automatic monthly reminder template' }),
      reminder_auto_half_yearly_template: text(body, 'reminder_auto_half_yearly_template', { required: true, max: 2000, label: 'Automatic 6-monthly reminder template' }),
    };
    next.monthly_maintenance = String(fromCents(amount(body, 'monthly_maintenance', 'Monthly maintenance')));
    const dueDay = Number(body.due_day);
    if (!Number.isInteger(dueDay) || dueDay < 1 || dueDay > 28) throw new HttpError(400, 'Due day must be a whole number from 1 to 28');
    next.due_day = String(dueDay);

    next.bank_account_name = text(body, 'bank_account_name', { max: 100, label: 'Account name' });
    next.bank_account_number = text(body, 'bank_account_number', { max: 20, label: 'Account number' });
    if (next.bank_account_number && !/^\d{6,20}$/.test(next.bank_account_number)) throw new HttpError(400, 'Account number must be 6-20 digits');
    next.bank_ifsc = text(body, 'bank_ifsc', { max: 11, label: 'IFSC' }).toUpperCase();
    if (next.bank_ifsc && !/^[A-Z]{4}0[A-Z0-9]{6}$/.test(next.bank_ifsc)) throw new HttpError(400, 'IFSC must look like ABCD0123456');
    next.bank_name = text(body, 'bank_name', { max: 100, label: 'Bank and branch' });

    next.smtp_host = text(body, 'smtp_host', { max: 200, label: 'Email server' });
    if (next.smtp_host && !/^[A-Za-z0-9.-]+$/.test(next.smtp_host)) throw new HttpError(400, 'Email server must be a host name like smtp.gmail.com');
    const smtpPort = body.smtp_port === undefined || body.smtp_port === '' ? 465 : Number(body.smtp_port);
    if (!Number.isInteger(smtpPort) || smtpPort < 1 || smtpPort > 65535) throw new HttpError(400, 'Email server port must be 1-65535');
    next.smtp_port = String(smtpPort);
    next.smtp_security = body.smtp_security || 'ssl';
    if (!['ssl', 'starttls', 'none'].includes(next.smtp_security)) throw new HttpError(400, 'Email security must be ssl, starttls or none');
    next.smtp_user = text(body, 'smtp_user', { max: 200, label: 'Email username' });
    if (typeof body.smtp_password === 'string' && body.smtp_password !== '') {
      if (body.smtp_password.length > 200) throw new HttpError(400, 'Email password is too long');
      next.smtp_password = secrets.encryptSecret(body.smtp_password, key);
    }
    next.smtp_from = text(body, 'smtp_from', { max: 100, label: 'Sender email' });
    if (next.smtp_from && !EMAIL_RE.test(next.smtp_from)) throw new HttpError(400, 'Sender email is not valid');
    if (next.smtp_host && !next.smtp_from) throw new HttpError(400, 'Sender email is required when an email server is set');

    const upsert = db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value');
    transaction(db, () => { for (const [k, v] of Object.entries(next)) upsert.run(k, v); });
    return { settings: adminSettings() };
  });

  // ---------- Finance: dues and payments ----------
  route('GET', '/api/finance/dues', FINANCE, ({ query }) => {
    const period = query.get('period') || '';
    if (period && !isPeriod(period)) throw new HttpError(400, 'Period must be YYYY-MM');
    return { dues: finance.listDues(db, { period, status: query.get('status') || '' }) };
  });

  route('POST', '/api/finance/dues/generate', FINANCE, ({ body }) => {
    if (!isPeriod(body.period)) throw new HttpError(400, 'Period must be YYYY-MM');
    const s = getSettings(db);
    const cents = Math.round(Number(s.monthly_maintenance) * 100);
    const dueDate = `${body.period}-${String(s.due_day).padStart(2, '0')}`;
    const members = db.prepare(`SELECT id FROM users WHERE role IN ${RESIDENT_SQL} AND active = 1 AND flat_no IS NOT NULL`).all();
    const insert = db.prepare('INSERT OR IGNORE INTO dues (user_id, period, amount, due_date) VALUES (?, ?, ?, ?)');
    const created = transaction(db, () => members.reduce((n, m) => n + Number(insert.run(m.id, body.period, cents, dueDate).changes), 0));
    return { created, skipped: members.length - created };
  });

  route('GET', '/api/finance/payments', FINANCE, () => ({
    payments: db.prepare(`
      SELECT p.id, p.due_id, p.amount, p.paid_on, p.mode, p.reference, d.period, u.full_name AS member_name, u.flat_no,
             r.full_name AS recorded_by,
             EXISTS (SELECT 1 FROM payment_submissions s WHERE s.payment_id = p.id) AS verified_online
      FROM payments p JOIN dues d ON d.id = p.due_id JOIN users u ON u.id = d.user_id
      LEFT JOIN users r ON r.id = p.recorded_by
      ORDER BY p.created_at DESC, p.id DESC LIMIT 200`).all().map((p) => ({ ...p, amount: fromCents(p.amount), receipt_no: receiptNo(p.id) })),
  }));

  route('POST', '/api/finance/payments', FINANCE, ({ body, user }) => {
    const due = finance.getDue(db, Number(body.due_id));
    if (!due) throw new HttpError(404, 'Maintenance bill not found');
    if (due.user_id === user.id) {
      throw new HttpError(403, 'You cannot record a payment for your own flat. The Chairman or another Secretary must record it.');
    }
    const cents = amount(body, 'amount');
    if (cents > Math.round(due.pending * 100)) throw new HttpError(400, `Amount is more than the pending ${due.pending}`);
    if (!isDate(body.paid_on)) throw new HttpError(400, 'Payment date must be YYYY-MM-DD');
    if (body.paid_on > today()) throw new HttpError(400, 'Payment date cannot be in the future');
    if (!PAYMENT_MODES.includes(body.mode)) throw new HttpError(400, `Mode must be one of ${PAYMENT_MODES.join(', ')}`);
    // Cash maintenance payments need no number (this society receipt is the proof).
    const reference = proofReference(body.mode, body, { cashRequired: false });
    db.prepare('INSERT INTO payments (due_id, amount, paid_on, mode, reference, recorded_by) VALUES (?, ?, ?, ?, ?, ?)')
      .run(due.id, cents, body.paid_on, body.mode, reference || null, user.id);
    return { due: finance.getDue(db, due.id) };
  });

  // ---------- Finance: expenses ----------
  route('GET', '/api/finance/expenses', FINANCE, () => ({
    expenses: db.prepare(`
      SELECT e.id, e.spent_on, e.category, e.paid_to, e.description, e.amount, e.payment_mode, e.reference,
             r.full_name AS recorded_by
      FROM expenses e LEFT JOIN users r ON r.id = e.recorded_by
      ORDER BY e.spent_on DESC, e.id DESC LIMIT 500`).all().map((e) => ({ ...e, amount: fromCents(e.amount) })),
  }));

  // Proof-of-payment number required for each mode: UTR for bank transfer, UPI transaction
  // number for UPI, cheque number for cheque, cash memo number for cash (when cashRequired).
  function proofReference(mode, body, { cashRequired }) {
    if (mode === 'Cash') {
      const memo = text(body, 'reference', { required: cashRequired, max: 30, label: 'Cash memo number' });
      if (memo && !/^[A-Za-z0-9/-]{1,30}$/.test(memo)) throw new HttpError(400, 'Cash memo number can contain letters, digits, / and -');
      return memo.toUpperCase();
    }
    if (mode === 'Cheque') {
      const cheque = text(body, 'reference', { required: true, max: 6, label: 'Cheque number' });
      if (!/^\d{6}$/.test(cheque)) throw new HttpError(400, 'Cheque number must be 6 digits');
      return cheque;
    }
    const label = mode === 'UPI' ? 'UPI transaction number' : 'UTR number';
    const utr = text(body, 'reference', { required: true, max: 30, label }).toUpperCase();
    if (!/^[A-Z0-9]{6,30}$/.test(utr)) throw new HttpError(400, `${label} must be 6-30 letters or digits`);
    return utr;
  }

  route('POST', '/api/finance/expenses', FINANCE, ({ body, user }) => {
    if (!isDate(body.spent_on)) throw new HttpError(400, 'Payment date must be YYYY-MM-DD');
    if (body.spent_on > today()) throw new HttpError(400, 'Payment date cannot be in the future');
    const category = text(body, 'category', { required: true, max: 50, label: 'Category' });
    const paidTo = text(body, 'paid_to', { required: true, max: 100, label: 'Paid to' });
    const description = text(body, 'description', { max: 200, label: 'Description' });
    const cents = amount(body, 'amount');
    if (!EXPENSE_MODES.includes(body.payment_mode)) throw new HttpError(400, `Payment mode must be one of ${EXPENSE_MODES.join(', ')}`);
    const reference = proofReference(body.payment_mode, body, { cashRequired: true });
    const { lastInsertRowid } = db.prepare(`
      INSERT INTO expenses (spent_on, category, paid_to, description, amount, payment_mode, reference, recorded_by)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(body.spent_on, category, paidTo, description || null, cents, body.payment_mode, reference, user.id);
    return { id: Number(lastInsertRowid) };
  });

  // ---------- Finance: financial health and publishing ----------
  function readRange(from, to) {
    if (!isPeriod(from) || !isPeriod(to)) throw new HttpError(400, 'From and To must be YYYY-MM');
    if (from > to) throw new HttpError(400, 'From must not be after To');
    if (monthsBetween(from, to).length > MAX_REPORT_MONTHS) throw new HttpError(400, `Range can be at most ${MAX_REPORT_MONTHS} months`);
    return [from, to];
  }

  route('GET', '/api/finance/summary', FINANCE, ({ query }) => {
    const [from, to] = readRange(query.get('from'), query.get('to'));
    return { summary: finance.summary(db, from, to) };
  });

  route('POST', '/api/finance/reports', FINANCE, ({ body, user }) => {
    const [from, to] = readRange(body.from, body.to);
    const title = text(body, 'title', { required: true, max: 120, label: 'Title' });
    const notes = text(body, 'notes', { max: 2000, label: 'Notes' });
    const snapshot = finance.summary(db, from, to);
    const id = transaction(db, () => {
      const reportId = Number(db.prepare(`
        INSERT INTO financial_reports (title, period_from, period_to, summary, notes, published_by) VALUES (?, ?, ?, ?, ?, ?)`)
        .run(title, from, to, JSON.stringify(snapshot), notes || null, user.id).lastInsertRowid);
      // Tell every resident on the notice board where to find it.
      db.prepare(`INSERT INTO reminders (kind, user_id, message, sent_by) VALUES ('group', NULL, ?, ?)`)
        .run(finance.reportNoticeText(user.full_name, user.role, title, snapshot), user.id);
      return reportId;
    });
    return { id };
  });

  route('GET', '/api/reports', ANY, () => ({
    reports: db.prepare(`
      SELECT f.id, f.title, f.period_from, f.period_to, f.summary, f.notes, f.published_at,
             u.full_name AS published_by, u.role AS published_by_role
      FROM financial_reports f LEFT JOIN users u ON u.id = f.published_by
      ORDER BY f.published_at DESC, f.id DESC`).all().map((r) => ({ ...r, summary: JSON.parse(r.summary) })),
  }));

  // ---------- Finance: defaulters and reminders ----------
  route('GET', '/api/finance/defaulters', FINANCE, () => {
    const list = finance.defaulters(db);
    return {
      defaulters: list.map((d) => ({ ...d, reminder_preview: finance.individualReminderText(db, d) })),
      group_preview: list.length ? finance.groupReminderText(db, list) : '',
    };
  });

  route('POST', '/api/finance/reminders/group', FINANCE, ({ body, user }) => {
    const list = finance.defaulters(db);
    if (!list.length) throw new HttpError(400, 'There are no defaulters to remind');
    const message = text(body, 'message', { max: 5000, label: 'Message' }) || finance.groupReminderText(db, list);
    db.prepare(`INSERT INTO reminders (kind, user_id, message, sent_by) VALUES ('group', NULL, ?, ?)`).run(message, user.id);
    const recipients = db.prepare(`SELECT COUNT(*) AS n FROM users WHERE role IN ${RESIDENT_SQL} AND active = 1`).get().n;
    return { recipients, defaulters: list.length };
  });

  route('POST', '/api/finance/reminders/individual', FINANCE, ({ body, user }) => {
    const target = finance.defaulters(db).find((d) => d.user_id === Number(body.user_id));
    if (!target) throw new HttpError(400, 'This member is not a defaulter');
    const message = text(body, 'message', { max: 5000, label: 'Message' }) || finance.individualReminderText(db, target);
    db.prepare(`INSERT INTO reminders (kind, user_id, message, sent_by) VALUES ('individual', ?, ?, ?)`).run(target.user_id, message, user.id);
    return { sent_to: target.member_name };
  });

  route('GET', '/api/finance/reminders', FINANCE, () => ({
    reminders: db.prepare(`
      SELECT r.id, r.kind, r.message, r.sent_at, t.full_name AS member_name, t.flat_no, s.full_name AS sent_by
      FROM reminders r LEFT JOIN users t ON t.id = r.user_id LEFT JOIN users s ON s.id = r.sent_by
      ORDER BY r.sent_at DESC, r.id DESC LIMIT 200`).all(),
  }));

  // ---------- Member: read-only views ----------
  route('GET', '/api/my/dues', RESIDENT, ({ user }) => {
    const dues = finance.listDues(db, { userId: user.id });
    const total = (rows) => Math.round(rows.reduce((t, d) => t + d.pending * 100, 0)) / 100;
    return {
      dues,
      total_pending: total(dues),
      overdue_pending: total(dues.filter((d) => d.overdue)),
      months_pending: dues.filter((d) => d.status !== 'paid').length,
    };
  });

  route('GET', '/api/my/notices', RESIDENT, ({ user }) => ({
    notices: db.prepare(`
      SELECT r.id, r.kind, r.message, r.sent_at, s.full_name AS sent_by
      FROM reminders r LEFT JOIN users s ON s.id = r.sent_by
      WHERE r.kind = 'group' OR r.user_id = ?
      ORDER BY r.sent_at DESC, r.id DESC LIMIT 100`).all(user.id),
  }));

  // ---------- Online payment by bank transfer ----------
  function bankDetails(s) {
    if (!(s.bank_account_name && s.bank_account_number && s.bank_ifsc)) return null;
    return { account_name: s.bank_account_name, account_number: s.bank_account_number, ifsc: s.bank_ifsc, bank_name: s.bank_name };
  }

  function submissionRows(where, args) {
    return db.prepare(`
      SELECT s.id, s.due_id, s.user_id, s.amount, s.paid_on, s.reference, s.status, s.submitted_at, s.reviewed_at, s.review_note,
             s.payment_id, s.notify_status, d.period, d.amount AS bill_amount, u.full_name AS member_name, u.flat_no,
             r.full_name AS reviewed_by
      FROM payment_submissions s JOIN dues d ON d.id = s.due_id JOIN users u ON u.id = s.user_id
      LEFT JOIN users r ON r.id = s.reviewed_by
      ${where} ORDER BY s.submitted_at DESC, s.id DESC LIMIT 200`).all(...args)
      .map((s) => ({
        ...s, amount: fromCents(s.amount), bill_amount: fromCents(s.bill_amount),
        receipt_no: s.payment_id ? receiptNo(s.payment_id) : null,
      }));
  }

  // Emails the Secretary(ies). If the Secretary made the payment themselves, the
  // Chairman is emailed instead, since nobody verifies their own payment.
  // Runs in the background; the result is stored on the submission.
  function notifySecretary(submissionId) {
    const setStatus = (v) => {
      try { db.prepare('UPDATE payment_submissions SET notify_status = ? WHERE id = ?').run(v.slice(0, 300), submissionId); } catch { /* app closing */ }
    };
    const s = mailSettings();
    const cfg = mailConfig(s);
    if (!cfg) return setStatus('Email not set up');
    const sub = submissionRows('WHERE s.id = ?', [submissionId])[0];
    const emailsOf = (role) => db.prepare(`
      SELECT email FROM users WHERE role = ? AND active = 1 AND id != ? AND email IS NOT NULL AND email != ''`)
      .all(role, sub.user_id).map((r) => r.email);
    let to = emailsOf('secretary');
    if (!to.length) to = emailsOf('chairman');
    if (!to.length) return setStatus('No Secretary email address');
    const amountText = `${s.currency_symbol}${finance.formatAmount(sub.amount)}`;
    sendMail(cfg, {
      to,
      subject: `Payment to verify: Flat ${sub.flat_no}, ${finance.formatPeriod(sub.period)}, ${amountText}`,
      text: [
        'A resident has reported a maintenance payment by bank transfer.',
        '',
        `Flat: ${sub.flat_no}`,
        `Member: ${sub.member_name}`,
        `For month: ${finance.formatPeriod(sub.period)}`,
        `Amount: ${amountText}`,
        `Transfer date: ${sub.paid_on}`,
        `Transaction reference (UTR): ${sub.reference}`,
        '',
        `Please check the ${s.society_name} bank statement, then confirm or reject it in the Society Maintenance app under "Payment Verification".`,
      ].join('\n'),
    }).then(() => setStatus(`Emailed ${to.join(', ')}`), (err) => setStatus(`Email failed: ${err.message}`));
  }

  route('GET', '/api/my/payment-info', RESIDENT, () => ({ bank: bankDetails(getSettings(db)) }));

  route('GET', '/api/my/submissions', RESIDENT, ({ user }) => ({ submissions: submissionRows('WHERE s.user_id = ?', [user.id]) }));

  route('POST', '/api/my/payments', RESIDENT, ({ body, user }) => {
    if (!bankDetails(getSettings(db))) throw new HttpError(400, 'Online payment is not set up yet. Please contact the society office.');
    const due = finance.getDue(db, Number(body.due_id));
    if (!due || due.user_id !== user.id) throw new HttpError(404, 'Maintenance bill not found');
    if (due.pending <= 0) throw new HttpError(400, 'This bill is already paid');
    if (due.in_verification) throw new HttpError(409, 'A payment for this bill is already awaiting verification');
    const cents = amount(body, 'amount');
    if (cents > Math.round(due.pending * 100)) throw new HttpError(400, `Amount is more than the pending ${due.pending}`);
    if (!isDate(body.paid_on)) throw new HttpError(400, 'Transfer date must be YYYY-MM-DD');
    if (body.paid_on > today()) throw new HttpError(400, 'Transfer date cannot be in the future');
    const reference = text(body, 'reference', { required: true, max: 30, label: 'Transaction reference (UTR)' }).toUpperCase();
    if (!/^[A-Z0-9]{6,30}$/.test(reference)) throw new HttpError(400, 'Transaction reference (UTR) must be 6-30 letters or digits');
    if (db.prepare(`SELECT 1 FROM payment_submissions WHERE reference = ? AND status != 'rejected'`).get(reference)) {
      throw new HttpError(409, 'This transaction reference has already been submitted');
    }
    const id = Number(db.prepare('INSERT INTO payment_submissions (due_id, user_id, amount, paid_on, reference) VALUES (?, ?, ?, ?, ?)')
      .run(due.id, user.id, cents, body.paid_on, reference).lastInsertRowid);
    notifySecretary(id);
    return { submission: submissionRows('WHERE s.id = ?', [id])[0] };
  });

  route('GET', '/api/finance/submissions', FINANCE, ({ query }) => {
    const status = query.get('status') || '';
    if (status && !['pending', 'confirmed', 'rejected'].includes(status)) throw new HttpError(400, 'Unknown status');
    return { submissions: status ? submissionRows('WHERE s.status = ?', [status]) : submissionRows('', []) };
  });

  function pendingSubmission(id, reviewer) {
    const sub = db.prepare('SELECT * FROM payment_submissions WHERE id = ?').get(id);
    if (!sub) throw new HttpError(404, 'Payment not found');
    if (sub.status !== 'pending') throw new HttpError(409, 'This payment has already been reviewed');
    if (sub.user_id === reviewer.id) {
      throw new HttpError(403, 'You cannot verify your own payment. The Chairman or another Secretary must verify it.');
    }
    return sub;
  }

  route('POST', '/api/finance/submissions/:id/confirm', FINANCE, ({ params, user }) => {
    const sub = pendingSubmission(Number(params.id), user);
    const due = finance.getDue(db, sub.due_id);
    if (sub.amount > Math.round(due.pending * 100)) {
      throw new HttpError(409, `The bill now has only ${due.pending} pending, less than this payment. Check payments already recorded for this bill.`);
    }
    transaction(db, () => {
      const paymentId = Number(db.prepare(`
        INSERT INTO payments (due_id, amount, paid_on, mode, reference, recorded_by) VALUES (?, ?, ?, 'Bank Transfer', ?, ?)`)
        .run(sub.due_id, sub.amount, sub.paid_on, sub.reference, user.id).lastInsertRowid);
      db.prepare(`UPDATE payment_submissions SET status = 'confirmed', reviewed_by = ?, reviewed_at = datetime('now'), payment_id = ? WHERE id = ?`)
        .run(user.id, paymentId, sub.id);
    });
    return { submission: submissionRows('WHERE s.id = ?', [sub.id])[0] };
  });

  route('POST', '/api/finance/submissions/:id/reject', FINANCE, ({ params, body, user }) => {
    const sub = pendingSubmission(Number(params.id), user);
    const note = text(body, 'note', { required: true, max: 300, label: 'Reason' });
    db.prepare(`UPDATE payment_submissions SET status = 'rejected', reviewed_by = ?, reviewed_at = datetime('now'), review_note = ? WHERE id = ?`)
      .run(user.id, note, sub.id);
    return { submission: submissionRows('WHERE s.id = ?', [sub.id])[0] };
  });

  // ---------- Receipts ----------
  route('GET', '/api/my/receipts', RESIDENT, ({ user }) => ({
    receipts: db.prepare(`
      SELECT p.id, p.amount, p.paid_on, p.mode, p.reference, d.period
      FROM payments p JOIN dues d ON d.id = p.due_id
      WHERE d.user_id = ? ORDER BY p.paid_on DESC, p.id DESC`).all(user.id)
      .map((p) => ({ ...p, amount: fromCents(p.amount), receipt_no: receiptNo(p.id) })),
  }));

  // Members can download only their own receipts; chairman/secretary can download any.
  route('GET', '/api/receipts/:id/pdf', RESIDENT, ({ params, user, res }) => {
    const r = db.prepare(`
      SELECT p.id AS payment_id, p.paid_on, p.amount, p.mode, p.reference, d.user_id, d.period, d.amount AS bill_amount,
             d.amount - (SELECT SUM(x.amount) FROM payments x WHERE x.due_id = d.id AND x.id <= p.id) AS balance_after,
             u.full_name AS member_name, u.flat_no, rb.full_name AS recorded_by
      FROM payments p JOIN dues d ON d.id = p.due_id JOIN users u ON u.id = d.user_id
      LEFT JOIN users rb ON rb.id = p.recorded_by
      WHERE p.id = ?`).get(Number(params.id));
    if (!r || (!FINANCE.includes(user.role) && r.user_id !== user.id)) throw new HttpError(404, 'Receipt not found');
    const pdf = receiptPdf({
      ...r, amount: fromCents(r.amount), bill_amount: fromCents(r.bill_amount), balance_after: fromCents(r.balance_after),
    }, getSettings(db));
    const fileName = `Receipt-${receiptNo(r.payment_id)}-${String(r.flat_no).replace(/[^A-Za-z0-9-]/g, '')}-${r.period}.pdf`;
    res.writeHead(200, {
      ...SECURITY_HEADERS,
      'Content-Type': 'application/pdf',
      'Content-Disposition': `attachment; filename="${fileName}"`,
      'Content-Length': pdf.length,
      'Cache-Control': 'no-store',
    });
    res.end(pdf);
  });

  // ---------- Authentication: change password ----------
  route('POST', '/api/me/password', ANY, ({ body, req, user }) => {
    const currentPassword = typeof body.current_password === 'string' ? body.current_password : '';
    const newPassword = typeof body.new_password === 'string' ? body.new_password : '';
    if (!currentPassword || currentPassword.length > 128) {
      throw new HttpError(400, 'Current password must be 1-128 characters');
    }
    if (newPassword.length < 6 || newPassword.length > 128) {
      throw new HttpError(400, 'New password must be 6-128 characters');
    }
    const existing = db.prepare('SELECT password_hash FROM users WHERE id = ?').get(user.id);
    if (!auth.verifyPassword(currentPassword, existing.password_hash)) {
      throw new HttpError(400, 'Current password is incorrect');
    }
    const token = parseCookies(req.headers.cookie).sid;
    transaction(db, () => {
      db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(auth.hashPassword(newPassword), user.id);
      db.prepare('DELETE FROM sessions WHERE user_id = ? AND token != ?').run(user.id, token);
    });
    return { ok: true };
  });

  // ---------- Request handling ----------
  async function handle(req, res) {
    const url = new URL(req.url, 'http://localhost');
    if (!url.pathname.startsWith('/api/')) {
      if (req.method !== 'GET' && req.method !== 'HEAD') throw new HttpError(405, 'Method not allowed');
      return serveStatic(url.pathname, res);
    }
    let match = null;
    let methodMismatch = false;
    for (const r of routes) {
      const m = r.re.exec(url.pathname);
      if (!m) continue;
      if (r.method !== req.method) { methodMismatch = true; continue; }
      match = { route: r, params: m.groups || {} };
      break;
    }
    if (!match) throw new HttpError(methodMismatch ? 405 : 404, methodMismatch ? 'Method not allowed' : 'Not found');

    const user = auth.sessionUser(db, parseCookies(req.headers.cookie).sid);
    const { roles } = match.route;
    if (roles) {
      if (!user) throw new HttpError(401, 'Please log in');
      if (!roles.includes(user.role)) throw new HttpError(403, 'You do not have access to this');
    }

    let body = {};
    if (req.method !== 'GET') {
      // Requiring JSON blocks cross-site form posts (CSRF) in addition to the SameSite cookie.
      if (!String(req.headers['content-type'] || '').startsWith('application/json')) {
        throw new HttpError(415, 'Content-Type must be application/json');
      }
      body = await readJson(req);
    }
    const result = await match.route.handler({ req, res, user, body, params: match.params, query: url.searchParams });
    if (!res.headersSent) sendJson(res, 200, result ?? { ok: true });
  }

  const server = http.createServer((req, res) => {
    handle(req, res).catch((err) => {
      if (res.headersSent) return res.destroy();
      if (err instanceof HttpError) return sendJson(res, err.status, { error: err.message });
      console.error(err);
      sendJson(res, 500, { error: 'Something went wrong' });
    });
  });
  server.db = db;
  server.on('close', () => db.close());
  return server;
}

module.exports = { createApp };
