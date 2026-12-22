'use strict';
// node:test reporter that writes every documented test case (IDs like "BILL-03 ...") as JSON.
// A test file that fails outside a test case (e.g. it cannot even load) is reported with
// id "FILE" so it can never go unnoticed.
const path = require('node:path');

module.exports = async function* jsonReporter(source) {
  const results = [];
  for await (const event of source) {
    if (event.type !== 'test:pass' && event.type !== 'test:fail') continue;
    const d = event.data;
    if (d.details?.type === 'suite') continue;
    const documented = /^[A-Z]+-\d+ /.test(d.name);
    if (!documented && event.type === 'test:pass') continue;
    const err = d.details?.error;
    results.push({
      id: documented ? d.name.split(' ')[0] : 'FILE',
      name: d.name,
      file: d.file ? path.basename(d.file) : '',
      status: event.type === 'test:pass' ? 'PASS' : 'FAIL',
      duration_ms: Math.round(d.details?.duration_ms || 0),
      error: err ? String(err.cause?.message || err.message) : null,
    });
  }
  yield `${JSON.stringify(results, null, 2)}\n`;
};
