'use strict';
// Declares a documented test case: module, ID, title, steps and expected result.
// When TEST_CATALOG_DIR is set (by scripts/test-report.js) the catalog of this
// test file is written there so the report can show steps next to each result.
const { test, after } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');

const MODULES = require('./modules');

const cases = [];

// meta: { id: 'AUTH-01', title, steps: [..], expected }
function tc(meta, fn) {
  const module = MODULES[meta.id.split('-')[0]];
  if (!module) throw new Error(`Unknown module prefix in ${meta.id}`);
  cases.push({ ...meta, module, file: path.basename(process.argv[1] || '') });
  return test(`${meta.id} ${meta.title}`, fn);
}

after(() => {
  const dir = process.env.TEST_CATALOG_DIR;
  if (!dir || !cases.length) return;
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${cases[0].file}.json`), JSON.stringify(cases, null, 2));
});

module.exports = { tc, MODULES };
