// Manual check of the real IndexedDB adapter, which Node cannot run:
//   node tests/fixtures/idb-browser-check.mjs
// Starts headless Chrome with a throwaway profile against a local page, prints the result and exits.
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { readFile, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../..', import.meta.url));
const chrome = process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

const page = `<!doctype html><meta charset="utf-8"><script type="module">
import { createWordStore } from '/src/background/word-store.js';
import { createIdbAdapter } from '/src/background/store-adapter.js';
import { createCardService } from '/src/background/card-service.js';
import { exportFiles } from '/src/core/export.js';
import { readXlsx } from '/src/core/xlsx.js';
import { toru, getSenses, TORU } from '/tests/fixtures/senses.mjs';
const report = (body) => fetch('/result', { method: 'POST', body: JSON.stringify(body) });
const must = (ok, what) => { if (!ok) throw new Error('failed: ' + what); };
try {
  const adapter = createIdbAdapter();
  const store = createWordStore({ adapter, getSenses });
  const times = {};
  const timed = async (name, fn) => { const t = performance.now(); const r = await fn(); times[name] = Math.round(performance.now() - t); return r; };
  const rows = Array.from({ length: 14336 }, (_, i) => ({ language: 'ja', word: '語' + i, reading: 'ご', status: 'known' }));
  must((await timed('import14336', () => store.importWordSheet(rows))).added === 14336, 'import');
  must((await store.importWordSheet(rows)).unchanged === 14336, 'import twice');
  const keys = Array.from({ length: 500 }, (_, i) => 'ja:語' + i * 7 + ':ご');
  const states = await timed('read500', () => store.getStates(keys));
  must(Object.values(states).every((s) => s.status === 'known'), 'batch read');
  let offline = true;
  const anki = { addNote: async () => { if (offline) throw Object.assign(new Error('closed'), { offline: true }); return 77; },
    cardIntervals: async () => ({ 77: { exists: true, interval: 30 } }), updateDefinition: async () => true };
  const service = createCardService({ store, anki, getSettings: async () => ({ anki: {} }) });
  const made = await service.createCard({ term: '取る', reading: 'とる', sentence: '取る', senses: [toru[0]], guessed: true,
    audio: { base64: 'QUJD', ext: 'mp3' } });
  must(made.queued && (await service.queue()).length === 1, 'queued');
  offline = false;
  must((await service.flushQueue()).sent === 1, 'flush');
  must((await service.confirmGuess(made.cardId, toru[1].id)).covered === 1, 'confirm');
  must((await service.syncFromAnki()).known === 1, 'sync');
  await store.setAllSenses(TORU, 'dismissed', { onlyNew: true });
  must((await store.getState(TORU)).status === 'known', 'finish');
  await store.recordLookup(TORU);
  const strip = ({ exportedAt, ...r }) => JSON.stringify(r);
  const original = await timed('exportAll', () => store.exportAll());
  await timed('xlsx', async () => must((await readXlsx(Uint8Array.from(atob((await exportFiles(original, 'xlsx')).files[0].base64), (c) => c.charCodeAt(0))))[0].rows.length > 14000, 'xlsx'));
  await store.clearAll();
  must((await store.exportAll()).words.length === 0, 'clear');
  await timed('restore', () => store.restoreAll(JSON.stringify(original), { mode: 'replace' }));
  must(strip(await store.exportAll()) === strip(original), 'restore equals original');
  // A failed change must roll back.
  await adapter.tx(['words'], 'readwrite', async (t) => { await t.put('words', { wordKey: 'rollback' }); throw new Error('x'); }).catch(() => {});
  must(!(await adapter.tx(['words'], 'readonly', (t) => t.get('words', 'rollback'))), 'rollback');
  await report({ ok: true, times });
} catch (e) {
  await report({ ok: false, error: String(e && e.stack || e) });
}
</script>`;

let finish;
const result = new Promise((r) => { finish = r; });
const server = createServer(async (req, res) => {
  if (req.url === '/') { res.writeHead(200, { 'content-type': 'text/html' }); return res.end(page); }
  if (req.url === '/result') {
    let body = '';
    for await (const d of req) body += d;
    res.end();
    return finish(JSON.parse(body));
  }
  const file = normalize(join(root, decodeURIComponent(req.url.split('?')[0])));
  if (!file.startsWith(normalize(root + sep)) || !/\.(js|mjs)$/.test(file)) { res.writeHead(404); return res.end(); }
  try {
    const body = await readFile(file);
    res.writeHead(200, { 'content-type': 'text/javascript' });
    res.end(body);
  } catch { res.writeHead(404); res.end(); }
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const profile = await mkdtemp(join(tmpdir(), 'hotaru-chrome-'));
const child = spawn(chrome, ['--headless=new', `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check',
  '--disable-background-networking', '--disable-component-update', '--disable-sync', '--use-mock-keychain',
  `http://127.0.0.1:${server.address().port}/`], { stdio: 'ignore' });
const timer = setTimeout(() => finish({ ok: false, error: 'timed out' }), 60000);
child.on('error', (e) => finish({ ok: false, error: e.message }));
const outcome = await result;
clearTimeout(timer);
const exited = new Promise((r) => child.once('exit', r));
child.kill();
await Promise.race([exited, new Promise((r) => setTimeout(r, 5000))]);
server.closeAllConnections();
server.close();
await rm(profile, { recursive: true, force: true, maxRetries: 5 });
console.log(outcome);
process.exit(outcome.ok ? 0 : 1);
