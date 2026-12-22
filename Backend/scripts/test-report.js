'use strict';
// Runs all automated tests and browser checks, then writes a module-wise test report to
// Test_result_and_Summary/:
//   00_Test_Summary.md            overall result and per-module totals
//   NN_<Module>.md                test cases of one module: steps, expected and actual result
//   All_Test_Cases.csv            every test case in one sheet (opens in Excel)
//   raw/                          console output and JSON results of the runs
//   screenshots/                  screens captured during the browser checks
//
//   npm run test:report
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const MODULES = require('../test/support/modules');

const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, '..', 'Test_result_and_Summary');
const RAW = path.join(OUT, 'raw');
const SHOTS = path.join(OUT, 'screenshots');
const CATALOG = path.join(RAW, 'catalog');

// Start from an empty folder so nothing stale is left behind.
fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(CATALOG, { recursive: true });

const started = new Date();

// ---------- 1. Automated (server / API) tests ----------
console.log('Running automated tests...');
const unitJson = path.join(RAW, 'automated-test-results.json');
const unitSpec = path.join(RAW, 'automated-test-output.txt');
const unit = spawnSync(process.execPath, [
  '--test',
  '--test-reporter=spec', `--test-reporter-destination=${unitSpec}`,
  '--test-reporter=./scripts/json-reporter.js', `--test-reporter-destination=${unitJson}`,
  'test/*.test.js',
], { cwd: ROOT, env: { ...process.env, TEST_CATALOG_DIR: CATALOG }, encoding: 'utf8' });
const unitResults = fs.existsSync(unitJson) ? JSON.parse(fs.readFileSync(unitJson, 'utf8')) : [];
const catalog = Object.fromEntries(fs.readdirSync(CATALOG)
  .flatMap((f) => JSON.parse(fs.readFileSync(path.join(CATALOG, f), 'utf8')))
  .map((c) => [c.id, c]));
fs.rmSync(CATALOG, { recursive: true, force: true });

// ---------- 2. Browser (end-to-end) checks ----------
console.log('Running browser checks...');
const uiJson = path.join(RAW, 'browser-check-results.json');
const ui = spawnSync(process.execPath, ['scripts/ui-check.js', '--json', uiJson, '--shots', SHOTS], { cwd: ROOT, encoding: 'utf8' });
fs.writeFileSync(path.join(RAW, 'browser-check-output.txt'), `${ui.stdout || ''}${ui.stderr || ''}`);
const uiData = fs.existsSync(uiJson) ? JSON.parse(fs.readFileSync(uiJson, 'utf8')) : { results: [], skipped: 'Browser checks did not run' };

const finished = new Date();

// ---------- 3. Build the report ----------
// Test files that failed outside any test case (for example a file that could not load).
const fileFailures = unitResults.filter((r) => r.id === 'FILE');
const apiCases = unitResults.filter((r) => r.id !== 'FILE').map((r) => {
  const c = catalog[r.id] || {};
  return {
    id: r.id,
    module: c.module || MODULES[r.id.split('-')[0]],
    title: c.title || r.name.slice(r.id.length + 1),
    steps: c.steps || [],
    expected: c.expected || '',
    status: r.status,
    duration_ms: r.duration_ms,
    error: r.error,
    file: `test/${c.file || r.file}`,
  };
});
const uiCases = uiData.results.map((r) => ({ ...r, file: 'scripts/ui-check.js' }));
const moduleNames = Object.values(MODULES);

const pad2 = (n) => String(n).padStart(2, '0');
const stamp = (d) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
const count = (list, status) => list.filter((c) => c.status === status).length;
const mark = (s) => (s === 'PASS' ? '✅ PASS' : '❌ FAIL');
const cell = (s) => String(s ?? '').replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
const fileName = (i, name) => `${pad2(i + 1)}_${name.replace(/&/g, 'and').replace(/[^A-Za-z0-9]+/g, '_').replace(/_+$/, '')}.md`;

const totals = {
  api: { total: apiCases.length, pass: count(apiCases, 'PASS'), fail: count(apiCases, 'FAIL') },
  ui: { total: uiCases.length, pass: count(uiCases, 'PASS'), fail: count(uiCases, 'FAIL') },
};
const allPass = unit.status === 0 && !fileFailures.length && totals.api.fail === 0 && totals.ui.fail === 0 && totals.ui.total > 0 && totals.api.total > 0;

// Per-module files
const moduleRows = [];
moduleNames.forEach((name, i) => {
  const api = apiCases.filter((c) => c.module === name).sort((a, b) => a.id.localeCompare(b.id, 'en', { numeric: true }));
  const br = uiCases.filter((c) => c.module === name);
  if (!api.length && !br.length) return;
  const file = fileName(i, name);
  const failed = count(api, 'FAIL') + count(br, 'FAIL');
  moduleRows.push({ name, file, api, br, failed });

  const lines = [
    `# Module ${pad2(i + 1)}: ${name}`,
    '',
    `Run on ${stamp(started)} · Result: **${failed ? `${failed} FAILED` : 'ALL PASSED'}**`,
    '',
    '| Type | Executed | Passed | Failed |',
    '|---|---:|---:|---:|',
    `| Automated test cases | ${api.length} | ${count(api, 'PASS')} | ${count(api, 'FAIL')} |`,
    `| Browser checks | ${br.length} | ${count(br, 'PASS')} | ${count(br, 'FAIL')} |`,
    '',
  ];
  if (api.length) {
    lines.push('## Automated test cases', '', 'Each test runs against the real application on a fresh copy of the sample data.', '');
    for (const c of api) {
      lines.push(`### ${c.id} — ${c.title}`, '');
      if (c.steps.length) {
        lines.push('**Steps**', '');
        c.steps.forEach((s, n) => lines.push(`${n + 1}. ${s}`));
        lines.push('');
      }
      if (c.expected) lines.push(`**Expected result:** ${c.expected}`, '');
      lines.push(`**Actual result:** ${mark(c.status)} (${c.duration_ms} ms)${c.error ? ` — ${c.error}` : ''}`, '');
      lines.push(`*Test file: \`${c.file}\`*`, '');
    }
  }
  if (br.length) {
    lines.push('## Browser checks (end-to-end in a real browser)', '',
      'Performed by clicking through the actual web pages in headless Microsoft Edge.', '',
      '| ID | Check | Result |', '|---|---|---|');
    for (const c of br) lines.push(`| ${c.id} | ${cell(c.title)}${c.detail ? ` — ${cell(c.detail)}` : ''} | ${mark(c.status)} |`);
    lines.push('');
  }
  fs.writeFileSync(path.join(OUT, file), `${lines.join('\n')}\n`);
});

// Summary
const failures = [...apiCases, ...uiCases].filter((c) => c.status === 'FAIL');
const summary = [
  '# Society Maintenance Application — Test Summary',
  '',
  `**Overall result: ${allPass ? '✅ ALL TESTS PASSED' : '❌ SOME TESTS FAILED'}**`,
  '',
  '| | |',
  '|---|---|',
  `| Run started | ${stamp(started)} |`,
  `| Run finished | ${stamp(finished)} |`,
  `| Node.js | ${process.version} |`,
  `| Operating system | ${os.type()} ${os.release()} |`,
  `| Browser for browser checks | ${uiData.browser || uiData.skipped || '-'} |`,
  '| Test data | Fresh copy of the sample data for every run (your Backend\\data\\society.db is not touched) |',
  '',
  '## Totals',
  '',
  '| Type | Executed | Passed | Failed |',
  '|---|---:|---:|---:|',
  `| Automated test cases | ${totals.api.total} | ${totals.api.pass} | ${totals.api.fail} |`,
  `| Browser checks | ${totals.ui.total} | ${totals.ui.pass} | ${totals.ui.fail} |`,
  `| **Total** | **${totals.api.total + totals.ui.total}** | **${totals.api.pass + totals.ui.pass}** | **${totals.api.fail + totals.ui.fail}** |`,
  '',
  ...(fileFailures.length ? [`**${fileFailures.length} test file(s) failed to run — their test cases are missing from the totals above.**`, ''] : []),
  '## Results by module',
  '',
  '| # | Module | Automated (pass/total) | Browser (pass/total) | Result | Details |',
  '|---|---|---:|---:|---|---|',
  ...moduleRows.map((m, i) => `| ${pad2(i + 1)} | ${m.name} | ${count(m.api, 'PASS')}/${m.api.length} | ${count(m.br, 'PASS')}/${m.br.length} | ${m.failed ? '❌ FAIL' : '✅ PASS'} | [${m.file}](${m.file}) |`),
  '',
  '## Failures',
  '',
  ...fileFailures.map((f) => `- **Test file ${f.file} failed to run** — ${f.error || 'see raw/automated-test-output.txt'}`),
  ...failures.map((f) => `- **${f.id}** ${f.title} — ${f.error || f.detail || 'failed'}`),
  ...(failures.length || fileFailures.length ? [] : ['None.']),
  '',
  '## Files in this folder',
  '',
  '- `00_Test_Summary.md` — this summary',
  '- `NN_<Module>.md` — test cases of each module with steps, expected and actual results',
  '- `All_Test_Cases.csv` — all test cases in one sheet (opens in Excel)',
  '- `raw/` — full console output and JSON results of both runs',
  '- `screenshots/` — screens captured during the browser checks',
  '',
  '## How to run again',
  '',
  '```',
  'npm run test:report',
  '```',
  '',
];
fs.writeFileSync(path.join(OUT, '00_Test_Summary.md'), summary.join('\n'));

// CSV (UTF-8 with BOM so Excel shows ₹ and dashes correctly)
const csvCell = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
const csvRows = [['Module', 'Test ID', 'Type', 'Test case', 'Steps', 'Expected result', 'Actual result', 'Duration (ms)', 'Error / detail', 'Source']];
for (const m of moduleRows) {
  for (const c of m.api) csvRows.push([m.name, c.id, 'Automated', c.title, c.steps.map((s, n) => `${n + 1}. ${s}`).join('\n'), c.expected, c.status, c.duration_ms, c.error || '', c.file]);
  for (const c of m.br) csvRows.push([m.name, c.id, 'Browser', c.title, '', 'Check passes', c.status, '', c.detail || '', c.file]);
}
fs.writeFileSync(path.join(OUT, 'All_Test_Cases.csv'), `﻿${csvRows.map((r) => r.map(csvCell).join(',')).join('\r\n')}\r\n`);

console.log(`\nAutomated: ${totals.api.pass}/${totals.api.total} passed · Browser: ${totals.ui.pass}/${totals.ui.total} passed`);
for (const f of fileFailures) console.log(`TEST FILE FAILED TO RUN: ${f.file} — ${f.error || ''}`);
console.log(`Report written to ${OUT}`);
if (!allPass) process.exitCode = 1;
