'use strict';
// Minimal SMTP client (no third-party packages).
// security: 'ssl' (port 465), 'starttls' (port 587) or 'none' (local relay / tests).
const net = require('node:net');
const tls = require('node:tls');
const crypto = require('node:crypto');

const TIMEOUT_MS = 20000;

class SmtpConnection {
  constructor(socket) {
    this.lines = [];
    this.buffer = '';
    this.waiter = null;
    this.error = null;
    this.attach(socket);
  }

  attach(socket) {
    this.socket = socket;
    socket.setTimeout(TIMEOUT_MS, () => this.fail(new Error('Email server did not respond in time')));
    socket.on('data', (chunk) => {
      this.buffer += chunk.toString('utf8');
      let i;
      while ((i = this.buffer.indexOf('\r\n')) >= 0) {
        this.lines.push(this.buffer.slice(0, i));
        this.buffer = this.buffer.slice(i + 2);
      }
      this.check();
    });
    socket.on('error', (err) => this.fail(err));
    socket.on('close', () => this.fail(new Error('Email server closed the connection')));
  }

  fail(err) {
    if (!this.error) this.error = err;
    this.check();
  }

  check() {
    if (!this.waiter) return;
    const idx = this.lines.findIndex((l) => /^\d{3}(?: |$)/.test(l));
    if (idx >= 0) {
      const reply = this.lines.splice(0, idx + 1);
      const w = this.waiter;
      this.waiter = null;
      w.resolve({ code: Number(reply[reply.length - 1].slice(0, 3)), text: reply.join(' | ') });
    } else if (this.error) {
      const w = this.waiter;
      this.waiter = null;
      w.reject(this.error);
    }
  }

  read() {
    return new Promise((resolve, reject) => {
      this.waiter = { resolve, reject };
      this.check();
    });
  }

  async expect(codes, line, stage) {
    if (line !== undefined) this.socket.write(`${line}\r\n`);
    const reply = await this.read();
    if (!codes.includes(reply.code)) {
      const detail = reply.text.replace(/\s+/g, ' ');
      if (reply.code === 530) {
        throw new Error('Email server requires SMTP authentication (530). Configure the SMTP username and password. For Gmail, use the full Gmail address and a Google App Password.');
      }
      if (reply.code === 535) {
        throw new Error(`SMTP authentication failed (535). Check the SMTP username and password. For Gmail, use the full Gmail address and a current Google App Password, not the regular account password. Server reply: ${detail}`);
      }
      throw new Error(`Email server rejected ${stage || 'connection'}: ${detail}`);
    }
    return reply;
  }
}

function connect(cfg) {
  return new Promise((resolve, reject) => {
    const opts = { host: cfg.host, port: cfg.port, servername: cfg.host };
    const socket = cfg.security === 'ssl' ? tls.connect(opts, () => resolve(socket)) : net.connect(opts, () => resolve(socket));
    socket.once('error', reject);
  });
}

function encodeHeader(value) {
  return /^[\x20-\x7E]*$/.test(value) ? value : `=?UTF-8?B?${Buffer.from(value, 'utf8').toString('base64')}?=`;
}

function buildMessage(from, to, subject, text) {
  const body = Buffer.from(text.replace(/\r?\n/g, '\r\n'), 'utf8').toString('base64').replace(/.{76}/g, '$&\r\n');
  return [
    `From: ${from}`,
    `To: ${to.join(', ')}`,
    `Subject: ${encodeHeader(subject)}`,
    `Date: ${new Date().toUTCString()}`,
    `Message-ID: <${crypto.randomUUID()}@society-maintenance.local>`,
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=UTF-8',
    'Content-Transfer-Encoding: base64',
    '',
    body,
  ].join('\r\n');
}

const EMAIL_RE = /^[^\s@<>,;"]+@[^\s@<>,;"]+\.[^\s@<>,;"]+$/;

// cfg: { host, port, security, user, password, from }
async function sendMail(cfg, { to, subject, text }) {
  const recipients = to.filter((t) => EMAIL_RE.test(t));
  if (!recipients.length) throw new Error('No valid recipient email address');
  if (!EMAIL_RE.test(cfg.from)) throw new Error('Sender email address is not valid');
  if (/(^|\.)gmail\.com$/i.test(cfg.host) && (!cfg.user || !cfg.password)) {
    throw new Error('Gmail SMTP requires authentication. Enter the full Gmail address as the SMTP username and a Google App Password.');
  }
  if (!!cfg.user !== !!cfg.password) {
    throw new Error('Enter both the SMTP username and password, or leave both blank for an unauthenticated mail relay.');
  }

  const conn = new SmtpConnection(await connect(cfg));
  try {
    await conn.expect([220], undefined, 'SMTP greeting');
    await conn.expect([250], 'EHLO society-maintenance.local', 'SMTP greeting');
    if (cfg.security === 'starttls') {
      await conn.expect([220], 'STARTTLS', 'STARTTLS negotiation');
      const plain = conn.socket;
      plain.removeAllListeners('data');
      plain.removeAllListeners('close');
      plain.setTimeout(0);
      const secure = await new Promise((resolve, reject) => {
        const s = tls.connect({ socket: plain, servername: cfg.host }, () => resolve(s));
        s.once('error', reject);
      });
      conn.attach(secure);
      await conn.expect([250], 'EHLO society-maintenance.local', 'SMTP greeting after STARTTLS');
    }
    if (cfg.user) {
      await conn.expect([334], 'AUTH LOGIN', 'SMTP authentication');
      await conn.expect([334], Buffer.from(cfg.user).toString('base64'), 'SMTP username authentication');
      await conn.expect([235], Buffer.from(cfg.password).toString('base64'), 'SMTP password authentication');
    }
    await conn.expect([250], `MAIL FROM:<${cfg.from}>`, 'sender address');
    for (const r of recipients) await conn.expect([250, 251], `RCPT TO:<${r}>`, 'recipient address');
    await conn.expect([354], 'DATA', 'message transfer');
    await conn.expect([250], `${buildMessage(cfg.from, recipients, subject, text)}\r\n.`, 'message delivery');
    conn.socket.write('QUIT\r\n');
  } finally {
    conn.socket.removeAllListeners('close');
    conn.socket.end();
  }
}

function mailConfig(settings) {
  if (!settings.smtp_host || !settings.smtp_from) return null;
  return {
    host: settings.smtp_host,
    port: Number(settings.smtp_port) || 465,
    security: settings.smtp_security || 'ssl',
    user: settings.smtp_user,
    password: settings.smtp_password,
    from: settings.smtp_from,
  };
}

module.exports = { sendMail, mailConfig, EMAIL_RE };
