/**
 * "Mark the rest known" on a page, in the toolbar panel and over a video:
 *   HOTARU_BROWSER=1 node --test tests/rest-known-browser.test.mjs      (HOTARU_SHOTS=folder saves pictures)
 */
import test, { after, before, describe } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { CHROMIUM, WEB, launch, mockAnki, sleep } from './pages/harness.mjs';

const skip = process.env.HOTARU_BROWSER !== '1' ? 'set HOTARU_BROWSER=1' : !existsSync(CHROMIUM) ? 'Chromium not found' : false;
const shots = process.env.HOTARU_SHOTS;
if (shots) mkdirSync(shots, { recursive: true });
const BASE = 'chrome-extension://nkjhgmmomhohlbeipbfgklblfbkigong/src/ui/';

describe('mark the rest known, in Chromium', { skip }, () => {
  let b;
  let own;
  let page;
  const shot = (p, name, clip) => (shots ? p.shot(join(shots, `${name}.png`), clip) : null);
  const ask = (type, more = {}) => own.eval(`chrome.runtime.sendMessage(${JSON.stringify({ type, ...more })}).then((r) => { if (!r.ok) throw new Error(r.error); return r.result; })`);
  /** Middle of an element in one of our shadow roots. */
  const at = (p, root, sel) => p.inner(`(() => { const r = ${root}.querySelector(${JSON.stringify(sel)}).getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2, left: r.left, bottom: r.bottom }; })()`);
  const text = (p, root, sel) => p.inner(`${root}.querySelector(${JSON.stringify(sel)})?.textContent ?? ''`);
  const shows = (p, root, sel, re, what) => p.until(`(() => { const e = ${root}.querySelector(${JSON.stringify(sel)}); return Boolean(e && !e.closest('[hidden]') && ${re}.test(e.textContent)); })()`, { inner: true, what });
  const BADGE = 'hotaruHooks.badge.shadow';
  const BAR = 'hotaruHooks.overlay.shadow';
  const number = (s) => Number(/([\d,]+)/.exec(s)[1].replace(/,/g, ''));

  before(async () => {
    b = await launch({ anki: mockAnki(), scale: 2 });
    own = await b.open(`${BASE}settings.html`);
    await own.until("document.querySelector('.nav button')");
    await ask('settings.set', { patch: { lookupCount: { enabled: false }, video: { otherSites: true } } });
    await sleep(200);
    page = await b.open(`${WEB}/article.html`);
    await page.size(1280, 800);
    await shows(page, BADGE, '.main', /^\d+% known/, 'label');
  });
  after(async () => {
    if (!b) return;
    const errors = b.errors.filter((e) => !/net::ERR/.test(e));
    await b.close();
    assert.deepEqual(errors, []);
  });

  test('page: a looked-up word stays new, one click marks the others, Undo brings them back', async () => {
    await shows(page, BADGE, '.mark', /^Mark the other \d+ known$/, 'button');
    const all = number(await text(page, BADGE, '.mark'));
    const word = await page.eval(`(() => { const n = document.querySelector('#plain').firstChild; const r = document.createRange(); const i = n.data.indexOf('新聞'); r.setStart(n, i); r.setEnd(n, i + 1); const c = r.getBoundingClientRect(); return { x: c.x + c.width / 2, y: c.y + c.height / 2 }; })()`);
    await page.move(word.x - 2, word.y);
    await page.move(word.x, word.y);
    await page.until('hotaruHooks.session.open', { inner: true });
    await sleep(700);
    const key = await page.inner('hotaruHooks.session.first.popup.group.wordKey');
    const main = await at(page, BADGE, '.main');
    await page.move(main.x, main.y);
    await page.until(`${BADGE}.querySelector('.rest').offsetHeight > 0`, { inner: true });
    await page.until(`/other ${all - 1} known/.test(${BADGE}.querySelector('.mark').textContent)`, { inner: true, what: 'one less after the look-up' });
    const unfolded = await at(page, BADGE, '.main b');
    await shot(page, 'badge-before', { x: 0, y: 680, width: 460, height: 120 });
    const go = await at(page, BADGE, '.mark');
    await page.click(go.x, go.y);
    await page.click(go.x, go.y); // a double click must not undo
    await shows(page, BADGE, '.marked', new RegExp(`^${all - 1} marked known\\. Undo$`), 'result');
    await sleep(1200);
    assert.deepEqual((await at(page, BADGE, '.main b')).bottom, unfolded.bottom, 'the label stays put');
    assert.equal(await page.inner(`${BADGE}.querySelector('.mark').hidden`), true);
    await shot(page, 'badge-after', { x: 0, y: 680, width: 460, height: 120 });
    assert.equal((await ask('word.getStates', { wordKeys: [key] }))[key].status, 'new');
    assert.equal((await ask('word.assumedBatches'))[0].words, all - 1);
    const undo = await at(page, BADGE, '.undo');
    await page.click(undo.x, undo.y);
    await shows(page, BADGE, '.mark', new RegExp(`other ${all - 1} known`), 'back');
    assert.deepEqual(await ask('word.assumedBatches'), []);
    await page.move(700, 400);
    await page.until(`${BADGE}.querySelector('.rest').offsetHeight === 0`, { inner: true, what: 'folds again' });
  });

  test('panel: the same button, and Undo survives a recount', async () => {
    const tabId = await own.eval(`chrome.tabs.query({}).then((t) => t.find((x) => x.url?.includes('article')).id)`);
    const panel = await b.open(`${BASE}panel.html?tab=${tabId}`);
    await panel.size(320, 700);
    const press = (re) => panel.eval(`[...document.querySelectorAll('button')].find((x) => ${re}.test(x.textContent)).click()`);
    await panel.until(`/Mark the other \\d+ known/.test(document.body.innerText)`);
    await shot(panel, 'panel-before');
    await press(/Mark the other/);
    await panel.until(`/\\d+ marked known/.test(document.body.innerText) && !/Mark the/.test(document.body.innerText)`);
    await shot(panel, 'panel-after');
    await press(/^Again$/);
    await panel.until(`document.querySelector('.stats') && /\\d+ marked known/.test(document.body.innerText)`);
    // What happens after more than 1,000 words: everything has to be counted again.
    await own.eval(`chrome.tabs.sendMessage(${tabId}, { type: 'words.changed', all: true })`).catch(() => {});
    await panel.eval('location.reload()');
    await panel.until(`/marked known/.test(document.body.innerText)`);
    await panel.until(`![...document.querySelectorAll('button')].find((x) => x.textContent === 'Undo').disabled`);
    await press(/^Undo$/);
    await panel.until(`!/marked known/.test(document.body.innerText)`);
    assert.deepEqual(await ask('word.assumedBatches'), []);
    await panel.close();
  });

  test('video: only lines that were shown, not those skipped', async () => {
    const v = await b.open(`${WEB}/video.html`);
    await v.size(1280, 800);
    await v.until('hotaruHooks.overlay?.status()?.lines === 6', { inner: true, what: 'subtitles' });
    await v.eval(`document.querySelector('#v').currentTime = 5.5`);
    await v.move(600, 200);
    const chip = await at(v, BAR, '.chip');
    await v.click(chip.x, chip.y);
    await shows(v, BAR, '.mark', /^Mark the other \d+ known, in the lines so far$/, 'button');
    const early = number(await text(v, BAR, '.mark'));
    await v.eval(`document.querySelector('#v').currentTime = 22`);
    await v.until(`Number(${BAR}.querySelector('.mark').textContent.match(/\\d+/)[0]) > ${early}`, { inner: true, what: 'more lines, more words' });
    await v.eval(`document.querySelector('#v').currentTime = 5.5`);
    await v.until(`Number(${BAR}.querySelector('.mark').textContent.match(/\\d+/)[0]) > ${early}`, { inner: true, what: 'going back forgets nothing' });
    const both = number(await text(v, BAR, '.mark'));
    await shot(v, 'video-before', { x: 740, y: 0, width: 540, height: 420 });
    const go = await at(v, BAR, '.mark');
    await v.click(go.x, go.y);
    await shows(v, BAR, '.marked', new RegExp(`^${both} marked known`), 'result');
    assert.equal((await ask('word.assumedBatches'))[0].words, both);
    await v.eval(`document.querySelector('#v').currentTime = 9.5`);
    await shows(v, BAR, '.mark', /next \d+ known/, 'a line that was skipped');
    await shot(v, 'video-after', { x: 740, y: 0, width: 540, height: 420 });
    const undo = await at(v, BAR, '.undo');
    await sleep(700);
    await v.click(undo.x, undo.y);
    await v.until(`${BAR}.querySelector('.marked').hidden`, { inner: true });
    assert.deepEqual(await ask('word.assumedBatches'), []);
    // Words outside the rank range have no underline, so they are not marked behind the viewer's back.
    const before = number(await text(v, BAR, '.mark'));
    await ask('settings.set', { patch: { colors: { rangeTo: 1500 } } });
    await v.eval(`document.querySelector('#v').currentTime = 5.5`);
    await v.until(`Number(${BAR}.querySelector('.mark').textContent.match(/\\d+/)[0]) < ${before}`, { inner: true, what: 'fewer words in the range' });
    await ask('settings.set', { patch: { colors: { rangeTo: 0 } } });
  });
});
