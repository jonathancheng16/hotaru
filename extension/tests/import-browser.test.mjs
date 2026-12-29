/**
 * Adding, using and removing a dictionary in a real browser:
 *   HOTARU_BROWSER=1 node --test tests/import-browser.test.mjs
 * HOTARU_SHOTS=folder saves pictures; HOTARU_BIG=file.zip also times a large dictionary.
 */
import test, { after, before, describe } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CHROMIUM, WEB, launch, mockAnki, sleep } from './pages/harness.mjs';
import { yomitanZip } from './fixtures/yomitan.mjs';

const skip = process.env.HOTARU_BROWSER !== '1' ? 'set HOTARU_BROWSER=1' : !existsSync(CHROMIUM) ? 'Chromium not found' : false;
const shots = process.env.HOTARU_SHOTS;
if (shots) mkdirSync(shots, { recursive: true });
const BASE = 'chrome-extension://nkjhgmmomhohlbeipbfgklblfbkigong/src/ui/';

describe('added dictionaries in Chromium', { skip }, () => {
  let b;
  let own;
  let page;
  let folder;
  const anki = mockAnki();
  const shot = (p, name) => (shots ? p.shot(join(shots, `${name}.png`)) : null);
  const ask = (type, payload = {}) => own.eval(`chrome.runtime.sendMessage(${JSON.stringify({ ...payload, type })}).then((r) => { if (!r.ok) throw new Error(r.error); return r.result; })`);
  const said = (pattern, ms = 10000) => own.until(`[...document.querySelectorAll('.msg')].map((e) => e.textContent).find((t) => ${pattern}.test(t))`, { ms });
  async function choose(file) {
    await own.front();
    const { root } = await own.call('DOM.getDocument');
    const { nodeId } = await own.call('DOM.querySelector', { nodeId: root.nodeId, selector: 'input[type=file]' });
    await own.call('DOM.setFileInputFiles', { nodeId, files: [file] });
  }
  const save = async (name, parts) => { const file = join(folder, name); writeFileSync(file, Buffer.from(await (await yomitanZip(parts)).arrayBuffer())); return file; };
  const press = (label) => own.eval(`document.querySelector('[aria-label=${JSON.stringify(label)}]').click()`);
  const stored = () => own.eval(`new Promise((r) => { const q = indexedDB.open('miner-dictionaries'); q.onsuccess = () => { const t = q.result.transaction(['dicts', 'files']); const a = t.objectStore('dicts').count(), f = t.objectStore('files').count(); t.oncomplete = () => { q.result.close(); r([a.result, f.result]); }; }; })`);
  async function lookUp() {
    await page.front();
    const at = await page.eval(`(() => { const n = document.querySelector('#plain').firstChild; const r = document.createRange(); const i = n.data.indexOf('取っ'); r.setStart(n, i); r.setEnd(n, i + 1); const c = r.getBoundingClientRect(); return { x: c.x + c.width / 2, y: c.y + c.height / 2 }; })()`);
    await page.move(at.x - 2, at.y);
    await page.move(at.x, at.y);
    await page.until('hotaruHooks.session.open', { inner: true });
    return page.inner(`[...hotaruHooks.host.shadow.querySelectorAll('.pop section.dict')].map((e) => ({ name: e.querySelector('.dictname').textContent, rows: [...e.querySelectorAll('.row .body')].map((r) => r.textContent) }))`);
  }
  const close = async () => { await page.move(3, 3); await page.until('!hotaruHooks.session.open', { inner: true }); };

  before(async () => {
    folder = mkdtempSync(join(process.env.HOTARU_WORK ?? tmpdir(), 'miner-dictionaries-'));
    b = await launch({ anki, scale: 2 });
    own = await b.open(`${BASE}settings.html#dictionaries`);
    await own.until("document.querySelector('input[type=file]')");
    page = await b.open(`${WEB}/article.html`); // open before the import, like a tab that is being read
    await page.size(1280, 800);
    await page.until(`CSS.highlights.get('hotaru-new')?.size > 10`);
  });
  after(async () => {
    if (!b) return;
    const errors = b.errors.filter((e) => !/net::ERR/.test(e));
    await b.close();
    rmSync(folder, { recursive: true, force: true });
    assert.deepEqual(errors, []);
  });

  test('add one, look a word up in a tab that was open, make a card', async () => {
    await choose(await save('chick.zip'));
    await said('/was added: 5 words/');
    await shot(own, 'import-settings');
    await sleep(600);
    const sections = await lookUp();
    const mine = sections.find((s) => s.name === 'ひよこ辞典');
    assert.equal(mine.rows.length, 2);
    await page.inner(`[...hotaruHooks.host.shadow.querySelectorAll('.pop section.dict')].find((e) => e.textContent.includes('ひよこ辞典')).scrollIntoView()`);
    await shot(page, 'import-popup');
    await page.inner(`[...hotaruHooks.host.shadow.querySelectorAll('.pop section.dict')].find((e) => e.textContent.includes('ひよこ辞典')).querySelectorAll('.def')[1].click()`);
    for (let i = 0; i < 100 && !anki.state.notes.size; i++) await sleep(50);
    const fields = JSON.stringify([...anki.state.notes.values()][0]?.fields);
    assert.match(fields, /自分のものにする。<br>例の文。/);
    assert.match(fields, /ひよこ辞典/);
    const [state] = Object.values(await ask('word.getStates', { wordKeys: ['ja:取る:とる'] }));
    assert.equal(state.covered, 0); // counted in Jitendex only
    assert.equal(state.total, 18);
    await page.front();
    await close();
  });

  test('it can come first in the popup; the word still counts against Jitendex', async () => {
    const colored = () => page.eval(`[...CSS.highlights.get('hotaru-new')].map(String)`);
    const before = await colored();
    await press('Move ひよこ辞典 [2026-12-01] up');
    await sleep(900);
    const id = (await ask('dict.list')).find((d) => d.imported).id;
    assert.deepEqual((await ask('settings.get')).dictionaryOrder, [id, 'jitendex']);
    assert.deepEqual((await lookUp()).map((s) => s.name.replace('common word', '')), ['ひよこ辞典', 'Jitendex']);
    assert.match(await page.inner(`hotaruHooks.host.shadow.querySelector('.pop').innerText`), /0 of 18/);
    await shot(page, 'import-first');
    await close();
    assert.deepEqual(await colored(), before);
    const [state] = Object.values(await ask('word.getStates', { wordKeys: ['ja:取る:とる'] }));
    assert.deepEqual([state.covered, state.total], [0, 18]);
    await press('Move ひよこ辞典 [2026-12-01] down');
    await sleep(900);
  });

  test('switch it off and on', async () => {
    const flip = async () => { await press('Use ひよこ辞典 [2026-12-01]'); await sleep(900); };
    await flip();
    assert.ok(!(await lookUp()).some((s) => s.name === 'ひよこ辞典'));
    await close();
    await flip();
    assert.ok((await lookUp()).some((s) => s.name === 'ひよこ辞典'));
    await close();
  });

  test('a newer version replaces it; a broken or wrong file leaves nothing behind', async () => {
    const before = await stored();
    await choose(await save('newer.zip', { index: { title: 'ひよこ辞典 [2027-01-01]', format: 3, revision: '2' } }));
    await said('/was updated/');
    assert.deepEqual(await stored(), before);
    await choose(await save('broken.zip', { index: { title: '別の辞典', format: 3 }, extra: { 'term_bank_2.json': '[["犬"' } }));
    await said('/Nothing was added.*term_bank_2.json is damaged/');
    assert.deepEqual(await stored(), before);
    await choose(await save('jitendex.zip', { index: { title: 'Jitendex.org [2027-01-01]', format: 3 } }));
    await said('/already built in/');
    assert.equal((await ask('dict.list')).length, 2);
  });

  test('a large dictionary', { skip: !process.env.HOTARU_BIG }, async () => {
    const start = Date.now();
    await choose(process.env.HOTARU_BIG);
    const text = await said('/Large test was added/', 280000);
    console.log(`  ${text} ${((Date.now() - start) / 1000).toFixed(1)} s`);
    await sleep(600);
    assert.ok((await lookUp()).some((s) => s.name === 'Large test'));
    console.log(await own.eval(`(async () => { const out = []; for (const text of ['走った', '食べられない', '図書館', 'きれい', '約束を守る']) { const t = performance.now(); const r = await chrome.runtime.sendMessage({ type: 'dict.lookup', text }); out.push(text + ' ' + (performance.now() - t).toFixed(0) + ' ms, ' + r.result[0].entries.map((e) => e.dict.slice(0, 5) + e.senses.length)); } return out; })()`));
    await shot(page, 'import-large');
    await close();
  });

  test('removing it asks once more and keeps the card', async () => {
    await press('Remove ひよこ辞典 [2027-01-01]');
    await own.until(`document.querySelector('.btn.danger')?.textContent === 'Remove?'`);
    await press('Remove ひよこ辞典 [2027-01-01]');
    await said('/was removed/');
    assert.ok(!(await ask('dict.list')).some((d) => /ひよこ/.test(d.title)));
    assert.ok(!(await ask('settings.get')).dictionaryOrder.some((d) => d.startsWith('user-') && !process.env.HOTARU_BIG));
    assert.equal(anki.state.notes.size, 1);
    await sleep(600);
    assert.ok(!(await lookUp()).some((s) => s.name === 'ひよこ辞典'));
    await close();
  });
});
