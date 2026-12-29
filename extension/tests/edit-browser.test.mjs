/**
 * The Edit form in a real browser: HOTARU_BROWSER=1 node --test tests/edit-browser.test.mjs
 * HOTARU_SHOTS=folder saves pictures as well.
 */
import test, { after, before, describe } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { CHROMIUM, WEB, launch, mockAnki, sleep } from './pages/harness.mjs';

const skip = process.env.HOTARU_BROWSER !== '1' ? 'set HOTARU_BROWSER=1' : !existsSync(CHROMIUM) ? 'Chromium not found' : false;
const shots = process.env.HOTARU_SHOTS;
if (shots) mkdirSync(shots, { recursive: true });

describe('editing cards in Chromium', { skip }, () => {
  let anki;
  let b;
  let settingsPage;
  let page;
  const root = 'hotaruHooks.host.shadow';
  const shot = (p, name) => (shots ? p.shot(join(shots, `${name}.png`)) : null);
  const note = () => [...anki.state.notes.values()].at(-1);
  const set = async (patch) => {
    await settingsPage.eval(`chrome.runtime.sendMessage({ type: 'settings.set', patch: ${JSON.stringify(patch)} }).then((r) => { if (!r.ok) throw new Error(r.error); })`);
    await sleep(250);
  };
  const press = async (p, find) => {
    const at = await p.inner(`(() => { const e = ${find}; const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
    await p.click(at.x, at.y);
  };
  const button = (label, where = '') => `[...${root}.querySelectorAll('${where} button')].find((x) => x.textContent === ${JSON.stringify(label)})`;
  const formOpen = (p) => p.until(`${root}.querySelector('.editor')`, { inner: true, what: 'edit form' });
  const formGone = (p) => p.until(`!${root}.querySelector('.editor')`, { inner: true, what: 'form closes' });
  const field = (label) => `[...${root}.querySelectorAll('.editor .f')].find((f) => f.firstChild.textContent === '${label}').lastChild`;
  const type = (p, text) => p.call('Input.insertText', { text });
  async function hover(p, word) {
    const at = await p.eval(`(() => { const n = document.createTreeWalker(document.querySelector('#plain'), NodeFilter.SHOW_TEXT).nextNode(); const i = n.data.indexOf(${JSON.stringify(word)}); const r = document.createRange(); r.setStart(n, i); r.setEnd(n, i + 1); const q = r.getBoundingClientRect(); return { x: q.x + q.width / 2, y: q.y + q.height / 2 }; })()`);
    await p.move(at.x - 2, at.y);
    await p.move(at.x, at.y);
    await p.until('hotaruHooks.session.open', { inner: true, what: `popup for ${word}` });
  }
  const added = (p) => p.until(button('Edit'), { inner: true, what: 'Edit button' });

  before(async () => {
    anki = mockAnki();
    b = await launch({ anki });
    settingsPage = await b.open('chrome-extension://nkjhgmmomhohlbeipbfgklblfbkigong/src/ui/settings.html');
    await settingsPage.until("document.querySelector('.nav button')");
    await set({ pagePercent: false, video: { otherSites: true } });
    page = await b.open(`${WEB}/article.html`);
    await page.size(1280, 800);
    await page.until('hotaruHooks.session', { inner: true });
    await sleep(300);
  });
  after(async () => {
    if (!b) return;
    const errors = b.errors.filter((e) => !/net::ERR/.test(e));
    await b.close();
    assert.deepEqual(errors, [], 'no errors in any console');
  });

  test('Edit on "Card added": type, save, only that part changes', async () => {
    await hover(page, '取っ');
    await page.key('1');
    await added(page);
    await shot(page, 'edit-offer');
    const was = structuredClone(note().fields);
    await press(page, button('Edit'));
    await formOpen(page);
    assert.equal(await page.inner('hotaruHooks.session.open'), false, 'the popup makes room');
    await shot(page, 'edit-form');
    await press(page, field('Definition'));
    await page.key('a', { modifiers: 0, text: '' }); // a key press reaches the form, not the page
    await page.inner(`(() => { const s = ${root}.getSelection?.() ?? getSelection(); const e = ${field('Definition')}; e.focus(); s.selectAllChildren(e.querySelector('[data-c~=gloss]')); })()`);
    await type(page, 'to pick up [x]');
    await press(page, field('Notes'));
    await type(page, 'mine');
    await press(page, button('Save'));
    await formGone(page);
    const now = note().fields;
    assert.equal(now.Notes, 'mine');
    assert.match(now.Definition, /to pick up &#91;x\]/);
    assert.match(now.Definition, /class="dict"/, 'the look of the rest stays');
    assert.deepEqual({ ...now, Notes: '', Definition: '' }, { ...was, Notes: '', Definition: '', WordAudio: now.WordAudio });
    assert.deepEqual(await page.eval('pageKeys'), [], 'the page sees no keys');
    assert.equal(await page.eval('pageClicks'), 0);
  });

  test('look the word up again: the pencil opens its card; a new sentence gets new readings; Escape asks first', async () => {
    await page.move(3, 3);
    await sleep(400);
    await hover(page, '取っ');
    await page.until(`${root}.querySelector('.tool[title="Edit its card"]')`, { inner: true, what: 'pencil' });
    await page.inner(`${root}.querySelector('.row').dispatchEvent(new PointerEvent('pointerenter'))`);
    await shot(page, 'edit-pencil');
    await press(page, `${root}.querySelector('.tool[title="Edit its card"]')`);
    await formOpen(page);
    assert.equal(await page.inner(`${field('Notes')}.value`), 'mine');
    await page.inner(`${field('Sentence')}.select(), ${field('Sentence')}.focus()`);
    await type(page, '新聞を取って読む。');
    await page.key('Escape');
    assert.match(await page.inner(`${root}.querySelector('.editor .say').textContent`), /Escape again/);
    await page.key('Enter', { modifiers: 4 });
    await formGone(page);
    assert.equal(note().fields.Sentence, '新聞を<b>取って</b>読む。');
    assert.equal(note().fields.SentenceFurigana, '新聞[しんぶん]を 取[と]って 読[よ]む。');
  });

  test('checking before adding: nothing reaches Anki until Add card, and Cancel drops it', async () => {
    await set({ anki: { editFirst: true } });
    const count = anki.state.notes.size;
    await page.move(3, 3);
    await sleep(400);
    await hover(page, '新聞');
    await page.key('1');
    await formOpen(page);
    await shot(page, 'edit-before');
    assert.equal(anki.state.notes.size, count);
    await press(page, button('Cancel', '.editor'));
    await formGone(page);
    await sleep(300);
    assert.equal(anki.state.notes.size, count);
    await page.move(3, 3);
    await hover(page, '新聞');
    await page.key('1');
    await formOpen(page);
    await press(page, field('Notes'));
    await type(page, 'checked');
    await press(page, button('Add card'));
    await formGone(page);
    for (let i = 0; i < 100 && anki.state.notes.size === count; i++) await sleep(20);
    assert.deepEqual([anki.state.notes.size, note().fields.Word, note().fields.Notes], [count + 1, '新聞', 'checked']);
    await set({ anki: { editFirst: false } });
  });

  test('on a video: Edit stays after the popup closed, shows the picture, and holds the video', async () => {
    const v = await b.open(`${WEB}/video.html`);
    await v.size(1280, 800);
    await v.until('hotaruHooks.overlay', { inner: true });
    await v.eval(`(async () => { const v = document.querySelector('#v'); v.currentTime = 9.2; await v.play(); })()`);
    await v.until(`[...hotaruHooks.overlay.shadow.querySelectorAll('.tok')].some((x) => x.textContent.startsWith('新聞'))`, { inner: true, what: 'line' });
    const at = await v.inner(`(() => { const r = [...hotaruHooks.overlay.shadow.querySelectorAll('.tok')].find((x) => x.textContent.startsWith('新聞')).getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height * 0.6 }; })()`);
    await v.move(at.x - 3, at.y);
    await sleep(60);
    await v.move(at.x, at.y);
    await v.until('hotaruHooks.session.open', { inner: true, what: 'popup' });
    await v.key('1');
    await v.until(`${button('Add another')} || ${button('Edit')}`, { inner: true, ms: 9000, what: 'answer' });
    if (await v.inner(`Boolean(${button('Add another')})`)) { await press(v, button('Add another')); }
    await v.until(`${button('Edit', '.toast')} && !hotaruHooks.session.open`, { inner: true, ms: 9000, what: 'Edit in the notice' });
    await shot(v, 'edit-video-offer');
    assert.equal(await v.eval(`document.querySelector('#v').paused`), false);
    await press(v, button('Edit', '.toast'));
    await formOpen(v);
    await sleep(300);
    await shot(v, 'edit-video-form');
    assert.equal(await v.eval(`document.querySelector('#v').paused`), true);
    assert.ok(await v.inner(`${root}.querySelector('.editor canvas')?.width > 100`), 'picture');
    await press(v, field('Translation'));
    await v.key('d');
    await v.key('v');
    assert.equal(await v.inner(`${field('Translation')}.value`), 'dv', 'player keys are typed, not used');
    await press(v, button('Save'));
    await formGone(v);
    assert.equal(note().fields.Translation, 'dv');
    await v.until(`!document.querySelector('#v').paused`, { what: 'the video goes on' });
    assert.deepEqual(await v.eval('pageKeys'), []);
  });
});
