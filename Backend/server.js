'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { createApp } = require('./src/app');
const { startScheduler } = require('./src/scheduler');
const { loadOrCreateKey } = require('./src/secrets');
const { createInitialDb } = require('./src/setup');

// Locally, Backend/.env (not committed) holds SETTINGS_ENCRYPTION_KEY, created here on first start.
// On a hosting service (NODE_ENV=production) the key must be set as a secret environment variable.
const secretKey = loadOrCreateKey(path.join(__dirname, '.env'), { allowCreate: process.env.NODE_ENV !== 'production' });

const PORT = Number(process.env.PORT) || 3000;
// 127.0.0.1 = this computer only. A hosting service sets HOST=0.0.0.0.
const HOST = process.env.HOST || '127.0.0.1';
const dbFile = process.env.DB_FILE || path.join(__dirname, 'data', 'society.db');

if (!fs.existsSync(dbFile)) {
  if (process.env.ADMIN_INITIAL_PASSWORD) {
    // First start of a hosted installation: empty database with one Admin user only.
    createInitialDb(dbFile, { username: process.env.ADMIN_USERNAME || 'admin', password: process.env.ADMIN_INITIAL_PASSWORD });
    console.log(`Created a new empty database at ${dbFile} with Admin user "${process.env.ADMIN_USERNAME || 'admin'}".`);
  } else {
    console.error(`Database not found at ${dbFile}.`);
    console.error('On this computer: run "npm run seed" to create it with sample data.');
    console.error('On a hosting service: set ADMIN_INITIAL_PASSWORD to create an empty database with one Admin user.');
    process.exit(1);
  }
}

const server = createApp({ dbFile, secretKey });
server.listen(PORT, HOST, () => {
  console.log(`Society Maintenance running at http://${HOST}:${PORT}`);
  startScheduler(server.db);
});
