/**
 * Ranks in the popup and the rank range for underlines, in a real browser:
 *   HOTARU_BROWSER=1 node --test tests/frequency-browser.test.mjs      (HOTARU_SHOTS=folder saves pictures)
 */
import test, { after, before, describe } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync } from 'node:fs';

import { join } from 'node:path';
import { CHROMIUM, WEB, launch, mockAnki, sleep } from './pages/harness.mjs';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { yomitanZip } from './fixtures/yomitan.mjs';

const skip = process.env.HOTARU_BROWSER !== '1' ? 'set HOTARU_BROWSER=1' : !existsSync(CHROMIUM) ? 'Chromium not found' : false;
const shots = process.env.HOTARU_SHOTS;
if (shots) mkdirSync(shots, { recursive: true });
const BASE = 'chrome-extension://nkjhgmmomhohlbeipbfgklblfbkigong/src/ui/';

describe('frequency lists in Chromium', { skip }, () => {
  let b;
  let own;
  let page;
  const shot = (p, name) => (shots ? p.shot(join(shots, `${name}.png`)) : null);
  const settings = () => own.eval(`chrome.storage.local.get('settings').then((r) => r.settings)`);
  const set = async (patch) => {
    await own.eval(`chrome.runtime.sendMessage({ type: 'settings.set', patch: ${JSON.stringify(patch)} }).then((r) => { if (!r.ok) throw new Error(r.error); })`);
    await sleep(900); // colors are painted again when the page is idle
  };
  const marked = () => page.eval(`[...(CSS.highlights.get('hotaru-new') ?? [])].map(String)`);
  /** Type into a field the way a person does. */
  const type = (p, selector, value) => p.eval(`(() => { const e = document.querySelector(${JSON.stringify(selector)}); e.value = ${JSON.stringify(value)}; e.dispatchEvent(new Event('change', { bubbles: true })); })()`);

  before(async () => {
    b = await launch({ anki: mockAnki(), scale: 2 });
    own = await b.open(`${BASE}settings.html`);
    await own.until("document.querySelector('.nav button')");
    await set({ pagePercent: false });
    page = await b.open(`${WEB}/article.html`);
    await page.size(1280, 800);
    await page.until(`CSS.highlights.get('hotaru-new')?.size > 10`);
    await sleep(500);
  });
  after(async () => {
    if (!b) return;
    const errors = b.errors.filter((e) => !/net::ERR/.test(e));
    await b.close();
    assert.deepEqual(errors, []);
  });

  test('the popup shows the ranks of the lists that are on', async () => {
    const at = await page.eval(`(() => { const n = document.querySelector('#plain').firstChild; const r = document.createRange(); const i = n.data.indexOf('取っ'); r.setStart(n, i); r.setEnd(n, i + 1); const c = r.getBoundingClientRect(); return { x: c.x + c.width / 2, y: c.y + c.height / 2 }; })()`);
    await page.move(at.x - 2, at.y);
    await page.move(at.x, at.y);
    await page.until('hotaruHooks.session.open', { inner: true });
    const ranks = () => page.inner(`[...hotaruHooks.host.shadow.querySelectorAll('.pop .rank')].map((e) => e.textContent)`);
    assert.deepEqual(await ranks(), ['Drama229', 'Anime253', 'YouTube220', 'Novels363']);
    await shot(page, 'frequency-popup');
    await page.move(3, 3);
    await page.until('!hotaruHooks.session.open', { inner: true });
    await set({ frequency: { shown: ['game', 'movie'] } });
    await page.move(at.x - 2, at.y);
    await page.move(at.x, at.y);
    await page.until('hotaruHooks.session.open', { inner: true });
    assert.match((await ranks()).join(), /^Movies194,Games385$/);
    await page.move(3, 3);
    await page.until('!hotaruHooks.session.open', { inner: true });
  });

  test('only new words inside the range are underlined on a page', async () => {
    const all = await marked();
    await shot(page, 'range-none');
    await set({ colors: { rangeTo: 1500 } });
    const common = await marked();
    await shot(page, 'range-to-1500');
    await set({ colors: { rangeFrom: 1501, rangeTo: 0 } });
    const rare = await marked();
    console.log(`  all ${all.length}; up to 1,500: ${common.join(' ')}; from 1,501: ${rare.join(' ')}`);
    assert.ok(common.length > 3 && rare.length > 3);
    assert.deepEqual([...common, ...rare].sort(), [...all].sort(), 'every new word is on one side');
    await set({ colors: { rangeFrom: 0, rangeTo: 0 } });
    assert.equal((await marked()).length, all.length);
    await set({ colors: { new: false } });
    assert.equal((await marked()).length, 0, 'the switch removes the line under every new word');
    await set({ colors: { new: true } });
  });

  test('subtitles follow the range, also with another list', async () => {
    await set({ video: { otherSites: true } });
    const v = await b.open(`${WEB}/video.html`);
    await v.size(1280, 800);
    await v.until('hotaruHooks.overlay?.status()?.lines === 6', { inner: true });
    await v.eval(`document.querySelector('#v').currentTime = 6`);
    const lined = () => v.inner(`[...hotaruHooks.overlay.shadow.querySelectorAll('.tok.new')].map((e) => e.firstChild.textContent)`);
    await v.until(`hotaruHooks.overlay.shadow.querySelectorAll('.tok.new').length > 1`, { inner: true });
    const all = await lined();
    await set({ colors: { rangeTo: 600, rangeList: 'anime' } });
    const common = await lined();
    await set({ colors: { rangeFrom: 601, rangeTo: 0 } });
    const rare = await lined();
    console.log(`  line: ${all.join(' ')}; up to 600: ${common.join(' ')}; from 601: ${rare.join(' ')}`);
    assert.ok(common.length && rare.length);
    assert.deepEqual([...common, ...rare].sort(), [...all].sort());
    await v.close();
    await set({ colors: { rangeFrom: 0, rangeTo: 0, rangeList: 'drama' }, video: { otherSites: false } });
  });

  test('a list of your own: added from Settings, shown in the popup, used for underlines, removed', async () => {
    const all = [...new Set(await marked())];
    const picked = all.filter((t) => /^[\u3400-\u9fff]{2,}$/.test(t)).slice(0, 2);
    assert.equal(picked.length, 2, `words to rank: ${all.join(' ')}`);
    const folder = mkdtempSync(join(tmpdir(), 'hotaru-freq-'));
    const file = join(folder, 'mine.zip');
    const rows = [['取る', 'freq', { reading: 'とる', frequency: 7 }], ...picked.map((t, i) => [t, 'freq', (i + 1) * 5])];
    writeFileSync(file, Buffer.from(await (await yomitanZip({ index: { title: 'My test list', format: 3, revision: '1' }, rows: null, extra: { 'term_meta_bank_1.json': JSON.stringify(rows) } })).arrayBuffer()));
    const s = await b.open(`${BASE}settings.html#dictionaries`);
    await s.size(1100, 900);
    await s.until(`document.querySelector('input[data-add=frequency]')`);
    assert.match(await s.eval(`document.body.textContent`), /Pick the \.zip file itself/);
    const { root } = await s.call('DOM.getDocument');
    const { nodeId } = await s.call('DOM.querySelector', { nodeId: root.nodeId, selector: 'input[data-add=frequency]' });
    await s.call('DOM.setFileInputFiles', { nodeId, files: [file] });
    await s.until(`[...document.querySelectorAll('.msg')].some((e) => /My test list was added: 3 words/.test(e.textContent))`, { ms: 10000 });
    const { frequency } = await settings();
    const id = frequency.added[0]?.id;
    assert.match(id, /^freq-[0-9a-f]{12}$/);
    assert.deepEqual(frequency.added, [{ id, label: 'My test list' }]);
    assert.ok(frequency.shown.includes(id), 'shown in the popup from the start');
    await s.until(`document.querySelector('[data-list=${id}]')`);
    await s.eval(`document.querySelector('[data-list=${id}]').scrollIntoView({ block: 'center' })`);
    await shot(s, 'settings-own-list');

    // In the popup, after the built-in lists.
    await set({ frequency: { shown: ['drama', id] } });
    await page.front();
    const at = await page.eval(`(() => { const n = document.querySelector('#plain').firstChild; const r = document.createRange(); const i = n.data.indexOf('取っ'); r.setStart(n, i); r.setEnd(n, i + 1); const c = r.getBoundingClientRect(); return { x: c.x + c.width / 2, y: c.y + c.height / 2 }; })()`);
    await page.move(at.x - 2, at.y);
    await page.move(at.x, at.y);
    await page.until('hotaruHooks.session.open', { inner: true });
    assert.deepEqual(await page.inner(`[...hotaruHooks.host.shadow.querySelectorAll('.pop .rank')].map((e) => e.textContent)`), ['Drama229', 'My test list7']);
    await shot(page, 'popup-own-list');
    await page.move(3, 3);
    await page.until('!hotaruHooks.session.open', { inner: true });

    // Underlines by its ranks: only the three words it ranks, all within 1 to 100.
    await set({ colors: { rangeList: id, rangeFrom: 0, rangeTo: 100 } });
    assert.deepEqual([...new Set(await marked())].sort(), [...picked, '取って'].sort());
    await shot(page, 'range-own-list');

    // Removed: press Remove, then confirm.
    await s.front();
    await s.eval(`document.querySelector('[aria-label="Remove My test list"]').click()`);
    await sleep(100);
    await s.eval(`document.querySelector('[aria-label="Remove My test list"]').click()`);
    await s.until(`[...document.querySelectorAll('.msg')].some((e) => /My test list was removed/.test(e.textContent))`);
    const after = await settings();
    assert.deepEqual([after.frequency.added, after.frequency.shown.includes(id), after.colors.rangeList], [[], false, 'drama']);
    const left = await s.eval(`new Promise((r) => { const q = indexedDB.open('miner-dictionaries'); q.onsuccess = () => { const t = q.result.transaction(['dicts', 'files']); const a = t.objectStore('dicts').getAllKeys(), f = t.objectStore('files').getAllKeys(); t.oncomplete = () => { q.result.close(); r([...a.result, ...f.result].filter((k) => k.startsWith('freq-')).length); }; }; })`);
    assert.equal(left, 0, 'its files are gone');
    await s.close();
    await set({ colors: { rangeFrom: 0, rangeTo: 0, rangeList: 'drama' }, frequency: { shown: ['drama', 'anime', 'youtube', 'novel'] } });
  });

  test('the settings page and the toolbar panel', async () => {
    const s = await b.open(`${BASE}settings.html#general`);
    await s.size(1100, 900);
    await s.until(`document.querySelector('[aria-label="From rank"]')`);
    await type(s, '[aria-label="From rank"]', '20000');
    await sleep(200);
    await type(s, '[aria-label="To rank"]', '10000');
    await sleep(300);
    const { colors } = await settings();
    assert.deepEqual([colors.rangeFrom, colors.rangeTo], [10000, 20000], 'typed the wrong way round');
    assert.equal(await s.eval(`document.querySelector('[aria-label="From rank"]').value`), '10000');
    await shot(s, 'settings-range');
    await s.eval(`location.hash = 'dictionaries'`);
    await s.until(`document.querySelector('[aria-label="Games"]')`);
    await s.eval(`document.querySelector('[aria-label="Games"]').click()`);
    await sleep(300);
    assert.ok((await settings()).frequency.shown.includes('game'));
    await s.eval(`document.querySelector('[aria-label="Games"]').scrollIntoView({ block: 'end' })`);
    await shot(s, 'settings-lists');
    await s.close();
    const tab = await own.eval(`chrome.tabs.query({}).then((t) => t.find((x) => x.url?.includes('article')).id)`);
    const panel = await b.open(`${BASE}panel.html?tab=${tab}`);
    await panel.size(320, 620);
    await panel.until(`document.querySelector('[aria-label="To rank"]')?.value === '20000'`);
    await shot(panel, 'panel-range');
    await type(panel, '[aria-label="From rank"]', '');
    await panel.until(`document.querySelector('[aria-label="From rank"]').value === ''`);
    await sleep(200);
    assert.equal((await settings()).colors.rangeFrom, 0);
    await panel.eval(`document.querySelector('[aria-label="Underline new words"]').click()`);
    await sleep(300);
    assert.equal((await settings()).colors.new, false);
    await panel.close();
  });
});
