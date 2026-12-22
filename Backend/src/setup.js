'use strict';
// First-start set-up for a hosted (real) installation: an empty database with one Admin user
// and the default settings. No sample users, bills or payments are created.
// The Admin then adds the Chairman, Secretary and members on the Users page.
const fs = require('node:fs');
const path = require('node:path');
const { openDb } = require('./db');
const { hashPassword } = require('./auth');

function createInitialDb(dbFile, { username = 'admin', password }) {
  if (fs.existsSync(dbFile)) throw new Error(`Database already exists at ${dbFile}`);
  if (typeof password !== 'string' || password.length < 10 || password.length > 128) {
    throw new Error('ADMIN_INITIAL_PASSWORD must be 10-128 characters');
  }
  if (!/^[A-Za-z0-9._-]{3,64}$/.test(username)) throw new Error('ADMIN_USERNAME must be 3-64 letters, digits, dot, dash or underscore');
  fs.mkdirSync(path.dirname(dbFile), { recursive: true });
  const db = openDb(dbFile);
  try {
    db.prepare('INSERT INTO users (username, password_hash, full_name, role) VALUES (?, ?, ?, ?)')
      .run(username, hashPassword(password), 'Site Administrator', 'admin');
  } finally {
    db.close();
  }
}

module.exports = { createInitialDb };
