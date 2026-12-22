'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { createApp } = require('./src/app');
const { startScheduler } = require('./src/scheduler');

const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || '127.0.0.1';
const dbFile = process.env.DB_FILE || path.join(__dirname, 'data', 'society.db');

if (!fs.existsSync(dbFile)) {
  console.error(`Database not found at ${dbFile}. Run "npm run seed" first to create it with sample data.`);
  process.exit(1);
}

const server = createApp({ dbFile });
server.listen(PORT, HOST, () => {
  console.log(`Society Maintenance running at http://${HOST}:${PORT}`);
  startScheduler(server.db);
});
