'use strict';
// Regenerates the diagrams used by Technical_Document.md.
//
//   node Technical_Documentation/tools/generate-diagrams.js
//
// 1. Builds the ER diagram source (diagrams/er-diagram.mmd) from the real schema: it creates a
//    temporary database with src/db.js openDb() and reads every table, column, primary key and
//    foreign key with SQLite PRAGMAs. Nothing in the ER diagram is typed by hand.
// 2. Renders er-diagram.mmd and architecture.mmd to SVG and PNG with Mermaid 10.9.1 (loaded from
//    cdn.jsdelivr.net) in headless Microsoft Edge / Google Chrome. Needs internet access.
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { openDb } = require('../../Backend/src/db');

const DOCS = path.join(__dirname, '..');
const DIAGRAMS = path.join(DOCS, 'diagrams');
const MERMAID = 'https://cdn.jsdelivr.net/npm/mermaid@10.9.1/dist/mermaid.min.js';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- 1. ER diagram source from the schema ----------
function erSource() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'society-er-'));
  const db = openDb(path.join(tmp, 'schema.db'));
  const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all().map((t) => t.name);
  const lines = ['erDiagram'];
  const rels = [];
  for (const t of tables) {
    const cols = db.prepare(`PRAGMA table_info(${t})`).all();
    const fks = db.prepare(`PRAGMA foreign_key_list(${t})`).all();
    const fkCols = new Set(fks.map((f) => f.from));
    lines.push(`  ${t} {`);
    for (const c of cols) {
      const keys = [c.pk ? 'PK' : null, fkCols.has(c.name) ? 'FK' : null].filter(Boolean).join(',');
      const type = (c.type || 'TEXT').toUpperCase();
      lines.push(`    ${type} ${c.name}${keys ? ` ${keys}` : ''}${c.notnull && !c.pk ? ' "NOT NULL"' : ''}`);
    }
    lines.push('  }');
    for (const f of fks) {
      const col = cols.find((c) => c.name === f.from);
      // Parent side: exactly one when the FK column is NOT NULL, zero-or-one when nullable.
      const parent = col.notnull ? '||' : '|o';
      rels.push(`  ${f.table} ${parent}--o{ ${t} : "${f.from}"`);
    }
  }
  db.close();
  fs.rmSync(tmp, { recursive: true, force: true });
  return [...lines, ...rels].join('\n');
}

function findBrowser() {
  return [
    process.env.BROWSER_PATH,
    `${process.env['ProgramFiles(x86)']}\\Microsoft\\Edge\\Application\\msedge.exe`,
    `${process.env.ProgramFiles}\\Microsoft\\Edge\\Application\\msedge.exe`,
    `${process.env.ProgramFiles}\\Google\\Chrome\\Application\\chrome.exe`,
  ].find((p) => p && fs.existsSync(p));
}

// ---------- 2. Render with Mermaid in a headless browser ----------
async function render(sources) {
  const browserPath = findBrowser();
  if (!browserPath) throw new Error('Edge or Chrome not found (set BROWSER_PATH)');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'society-mmd-'));
  const html = path.join(tmp, 'render.html');
  fs.writeFileSync(html, `<!doctype html><html><body style="margin:0;background:#fff"><div id="out"></div><script src="${MERMAID}"></script></body></html>`);
  const port = 9800 + Math.floor(Math.random() * 100);
  const browser = spawn(browserPath, ['--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${path.join(tmp, 'profile')}`,
    '--window-size=1600,1200', '--no-first-run', '--disable-extensions', 'about:blank'], { stdio: 'ignore' });
  try {
    for (let i = 0; i < 50; i++) { try { await fetch(`http://127.0.0.1:${port}/json/version`); break; } catch { await sleep(200); } }
    const page = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find((t) => t.type === 'page');
    const ws = new WebSocket(page.webSocketDebuggerUrl);
    await new Promise((r) => ws.addEventListener('open', r));
    let id = 0; const pending = new Map();
    ws.addEventListener('message', (e) => { const m = JSON.parse(e.data); if (pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } });
    const send = (method, params = {}) => new Promise((r) => { id += 1; pending.set(id, r); ws.send(JSON.stringify({ id, method, params })); });
    const evaluate = async (expression) => {
      const m = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
      if (m.result?.exceptionDetails) throw new Error(m.result.exceptionDetails.exception?.description || 'render failed');
      return m.result.result.value;
    };
    await send('Page.enable');
    await send('Page.navigate', { url: `file:///${html.replace(/\\/g, '/')}` });
    for (let i = 0; i < 100 && !(await evaluate('typeof mermaid !== "undefined"')); i++) await sleep(200);
    await evaluate(`mermaid.initialize({ startOnLoad: false, theme: 'default', securityLevel: 'strict',
      flowchart: { htmlLabels: false, curve: 'basis' }, er: { useMaxWidth: false }, themeVariables: { fontFamily: 'Segoe UI, Arial, sans-serif' } }); true`);
    await send('Emulation.setDeviceMetricsOverride', { width: 1600, height: 1200, deviceScaleFactor: 2, mobile: false });
    for (const [name, src] of Object.entries(sources)) {
      const svg = await evaluate(`mermaid.render('d_${name.replace(/\W/g, '_')}', ${JSON.stringify(src)}).then(r => r.svg)`);
      fs.writeFileSync(path.join(DIAGRAMS, `${name}.svg`), svg);
      // PNG: place the SVG on the page at its natural size and capture it.
      const box = await evaluate(`(() => { const o = document.getElementById('out'); o.innerHTML = ${JSON.stringify(svg)};
        const s = o.querySelector('svg'); s.style.maxWidth = 'none'; const vb = s.viewBox.baseVal;
        s.setAttribute('width', vb.width); s.setAttribute('height', vb.height);
        const r = s.getBoundingClientRect(); return { x: r.x, y: r.y, width: Math.ceil(r.width), height: Math.ceil(r.height) }; })()`);
      const shot = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true, clip: { ...box, scale: 1 } });
      fs.writeFileSync(path.join(DIAGRAMS, `${name}.png`), Buffer.from(shot.result.data, 'base64'));
      console.log(`rendered ${name}.svg / ${name}.png (${box.width}x${box.height})`);
    }
    ws.close();
  } finally {
    browser.kill();
    await sleep(500);
    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* profile may still be locked */ }
  }
}

(async () => {
  fs.mkdirSync(DIAGRAMS, { recursive: true });
  const er = erSource();
  fs.writeFileSync(path.join(DIAGRAMS, 'er-diagram.mmd'), `${er}\n`);
  const architecture = fs.readFileSync(path.join(DIAGRAMS, 'architecture.mmd'), 'utf8');
  await render({ 'er-diagram': er, architecture });
})().catch((err) => { console.error(err.message); process.exitCode = 1; });
