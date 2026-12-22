'use strict';
// Deletes the database and recreates it with sample users and data.
// Sample-login passwords are read from Backend/.env (copy .env.example to .env first).
const fs = require('node:fs');
const path = require('node:path');
const { openDb } = require('../src/db');
const { seed, passwordsFromEnv, STAFF } = require('../src/seed');

const envFile = path.join(__dirname, '..', '.env');
if (fs.existsSync(envFile)) process.loadEnvFile(envFile);

// Check the passwords before touching the existing database.
const { passwords, missing } = passwordsFromEnv();
if (missing.length) {
  console.error(`Sample passwords are not set (6-128 characters each): ${missing.join(', ')}`);
  console.error(`Copy Backend${path.sep}.env.example to Backend${path.sep}.env and fill them in. The database was not changed.`);
  process.exit(1);
}

const dbFile = process.env.DB_FILE || path.join(__dirname, '..', 'data', 'society.db');
fs.mkdirSync(path.dirname(dbFile), { recursive: true });
for (const f of [dbFile, `${dbFile}-wal`, `${dbFile}-shm`]) fs.rmSync(f, { force: true });

const db = openDb(dbFile);
const { months } = seed(db, passwords);
db.close();

console.log(`Sample data created in ${dbFile} for ${months[0]} to ${months[months.length - 1]}`);
console.log('Logins (passwords as set in Backend/.env):');
for (const s of STAFF) console.log(`  ${s.role.padEnd(10)} ${s.username}${s.flat ? `   (flat ${s.flat})` : ''}`);
console.log('  member     a101, a102, a103, a104, b101, b102, b103, b104, c101, c102');
console.log('  6-monthly payment option: a104, b102, c102 (others monthly)');
