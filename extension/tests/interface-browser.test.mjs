/**
 * The real extension in a real browser. Slow, so it only runs when asked:
 *   HOTARU_BROWSER=1 node --test tests/interface-browser.test.mjs
 * HOTARU_SHOTS=folder saves pictures as well.
 */
import test, { after, before, describe } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { CHROMIUM, WEB, launch, mockAnki, sleep } from './pages/harness.mjs';
import { yomitanZip } from './fixtures/yomitan.mjs';
import { tmpdir } from 'node:os';

const skip = process.env.HOTARU_BROWSER !== '1' ? 'set HOTARU_BROWSER=1' : !existsSync(CHROMIUM) ? 'Chromium not found' : false;
const shots = process.env.HOTARU_SHOTS;
if (shots) mkdirSync(shots, { recursive: true });

describe('extension in Chromium', { skip }, () => {
  let anki;
  /** words looked for on the recordings site */
  const asked = [];
  let b;
  let sw;
  let page;
  let settingsPage;
  let added; // id of the Japanese dictionary added below
  let video;
  const shot = (p, name) => (shots ? p.shot(join(shots, `${name}.png`)) : null);

  /** Middle of the first character of `text` inside an element (or its shadow root). */
  const spot = (p, selector, text) => p.eval(`(() => {
    const el = document.querySelector(${JSON.stringify(selector)});
    const walker = document.createTreeWalker(el.shadowRoot ?? el, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const i = n.data.indexOf(${JSON.stringify(text)});
      if (i < 0) continue;
      const r = document.createRange(); r.setStart(n, i); r.setEnd(n, i + 1);
      const b = r.getBoundingClientRect();
      return { x: b.x + b.width / 2, y: b.y + b.height / 2, left: b.left, top: b.top, right: b.right, bottom: b.bottom };
    }
    throw new Error('text not found');
  })()`);
  const popText = (p, sel = '.pop') => p.inner(`hotaruHooks.host.shadow.querySelector(${JSON.stringify(sel)})?.innerText ?? ''`);
  const box = (p, sel) => p.inner(`(() => { const r = hotaruHooks.host.shadow.querySelector(${JSON.stringify(sel)})?.getBoundingClientRect(); return r && { left: r.left, top: r.top, right: r.right, bottom: r.bottom, x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
  const isOpen = (p) => p.inner('hotaruHooks.session.open');
  const away = async (p) => { await p.move(3, 3); await p.until('!hotaruHooks.session.open', { inner: true, what: 'popup closes' }); };
  async function hover(p, selector, text) {
    const s = await spot(p, selector, text);
    await p.move(s.x - 2, s.y);
    await p.move(s.x, s.y);
    await p.until('hotaruHooks.session.open', { inner: true, what: `popup for ${text}` });
    return s;
  }
  const set = async (patch) => {
    await settingsPage.eval(`chrome.runtime.sendMessage({ type: 'settings.set', patch: ${JSON.stringify(patch)} }).then((r) => { if (!r.ok) throw new Error(r.error); })`);
    await sleep(250);
  };
  const ask = (type, more = {}) => settingsPage.eval(`chrome.runtime.sendMessage(${JSON.stringify({ type, ...more })}).then((r) => { if (!r.ok) throw new Error(r.error); return r.result; })`);
  const paused = (p) => p.eval(`document.querySelector('#v').paused`);
  /** A word in our subtitle line. */
  const tok = (p, text) => p.inner(`(() => { const e = [...hotaruHooks.overlay.shadow.querySelectorAll('.tok')].find((x) => x.textContent.startsWith(${JSON.stringify(text)}) || x.textContent.includes(${JSON.stringify(text)}) || [...x.querySelectorAll('ruby')].some((r) => r.firstChild.data?.includes(${JSON.stringify(text.slice(0, 1))}))); const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height * 0.6, left: r.left, top: r.top, right: r.right, bottom: r.bottom }; })()`);
  const note = () => [...anki.state.notes.values()].at(-1);

  /** A small Japanese dictionary, added the way a user does it. */
  async function addDictionary() {
    const folder = mkdtempSync(join(tmpdir(), 'hotaru-dictionary-'));
    const file = join(folder, 'chick.zip');
    const rows = [['新聞', 'しんぶん', '', '', 0, ['毎日の出来事を知らせる読みもの。'], 1, ''], ['駅', 'えき', '', '', 0, ['電車が止まる所。'], 2, ''], ['明日', 'あした', '', '', 0, ['今日の次の日。'], 3, '']];
    writeFileSync(file, Buffer.from(await (await yomitanZip({ rows })).arrayBuffer()));
    await settingsPage.eval(`location.hash = 'dictionaries'`);
    await settingsPage.until("document.querySelector('input[type=file]')");
    const { root } = await settingsPage.call('DOM.getDocument');
    const { nodeId } = await settingsPage.call('DOM.querySelector', { nodeId: root.nodeId, selector: 'input[type=file]' });
    await settingsPage.call('DOM.setFileInputFiles', { nodeId, files: [file] });
    await settingsPage.until(`[...document.querySelectorAll('.msg')].some((e) => /was added: 3 words/.test(e.textContent))`, { ms: 10000 });
    rmSync(folder, { recursive: true, force: true });
    return (await ask('dict.list')).find((d) => d.imported).id;
  }

  before(async () => {
    anki = mockAnki();
    // A pretend JapanesePod101 that only knows 取る.
    const mp3 = execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=300:duration=0.4', '-f', 'mp3', '-'], { maxBuffer: 1e7 });
    const wordAudio = ({ url }) => { asked.push(new URL(url).searchParams.get('kanji')); return asked.at(-1) === '取る' ? { status: 200, headers: { 'content-type': 'audio/mpeg' }, body: mp3 } : { status: 404, headers: {}, body: Buffer.alloc(0) }; };
    b = await launch({ anki, scale: 2, wordAudio });
    sw = await b.worker();
    assert.equal(await sw.eval('chrome.runtime.id'), 'nkjhgmmomhohlbeipbfgklblfbkigong', 'the id stays fixed');
    settingsPage = await b.open('chrome-extension://nkjhgmmomhohlbeipbfgklblfbkigong/src/ui/settings.html');
    await settingsPage.until("document.querySelector('.nav button')");
    await set({ anki: { deck: '日本語' }, pagePercent: false }); // the label has its own test
    added = await addDictionary();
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

  test('hovering shows the word, its definitions and the count', async () => {
    const s = await hover(page, '#plain', '取っ');
    const text = await popText(page);
    assert.match(text, /取る/);
    assert.match(text, /0 of 18/);
    assert.match(text, /to take; to pick up/);
    assert.match(text, /Looked up 1 time/);
    const pop = await box(page, '.pop');
    assert.ok(pop.top >= s.bottom || pop.bottom <= s.top, 'the word stays visible');
    assert.ok(pop.left >= 0 && pop.right <= 1280 && pop.top >= 0 && pop.bottom <= 800);
    await sleep(500);
    assert.equal((await ask('word.topLookups')).total, 1);
    await away(page);
  });

  test('passing over words does not count them', async () => {
    const before = (await ask('word.topLookups')).total;
    for (const w of ['毎朝', '駅', '新聞', '電車']) {
      const s = await spot(page, '#plain', w);
      await page.move(s.x, s.y);
      await sleep(40);
    }
    await hover(page, '#plain', '電車');
    await sleep(100);
    await away(page);
    await sleep(500);
    assert.equal((await ask('word.topLookups')).total, before);
  });

  test('one click on a definition makes the card', async () => {
    await hover(page, '#plain', '取っ');
    const at = await page.inner(`(() => { const r = [...hotaruHooks.host.shadow.querySelectorAll('.def')][2].getBoundingClientRect(); return { x: r.x + 90, y: r.y + 10 }; })()`);
    const started = Date.now();
    await page.click(at.x, at.y);
    assert.match(await popText(page), /Saving…|Added/);
    await page.until(`/Added/.test(hotaruHooks.host.shadow.querySelector('.pop').innerText)`, { inner: true, what: 'Added' });
    console.log(`  click to card in mock Anki: ${Date.now() - started} ms`);
    const n = note();
    assert.equal(n.deckName, '日本語');
    assert.equal(n.modelName, 'Hotaru');
    assert.equal(n.fields.Sentence, '毎朝、駅で新聞を<b>取って</b>から電車に乗る。');
    assert.equal(n.fields.Word, '取る');
    for (let i = 0; i < 100 && !n.fields.WordAudio; i++) await sleep(20);
    assert.match(n.fields.WordAudio, /-word\.mp3\]$/);
    assert.ok(anki.state.media.has(n.fields.WordAudio.slice(7, -1)));
    assert.equal(n.fields.SentenceFurigana, '毎朝[まいあさ]、 駅[えき]で 新聞[しんぶん]を 取[と]ってから 電車[でんしゃ]に 乗[の]る。');
    assert.match(n.fields.Definition, /to get; to obtain/);
    assert.doesNotMatch(n.fields.Definition, /to pick up/);
    assert.match(await popText(page), /1 of 18/);
    assert.match(await popText(page), /Learning/);
    assert.equal(await page.eval('pageClicks'), 0, 'the page does not see the click');
    await away(page);
  });

  test('the play button gets the recording, and is off when there is none', async () => {
    assert.deepEqual(asked, ['取る'], 'only the word of the card was sent, not the words looked up');
    const press = async () => { const at = await box(page, '.reading .play'); await page.click(at.x, at.y); };
    const label = (text) => page.until(`hotaruHooks.host.shadow.querySelector('.reading .play').title === ${JSON.stringify(text)} && !hotaruHooks.host.shadow.querySelector('.play.busy')`, { inner: true, what: text });
    await hover(page, '#plain', '新聞');
    await shot(page, 'play-button');
    await press();
    await label('No recording of this word');
    await shot(page, 'play-button-none');
    await away(page);
    await hover(page, '#plain', '取っ');
    await page.inner(`(() => { const start = AudioBufferSourceNode.prototype.start; window.hotaruPlayed = 0; AudioBufferSourceNode.prototype.start = function (...a) { window.hotaruPlayed += this.buffer.duration; return start.apply(this, a); }; })()`);
    await press();
    await page.until('window.hotaruPlayed > 0.3', { inner: true, what: 'sound' });
    await label('Hear this word (P)');
    await away(page);
    assert.deepEqual(asked, ['取る', '新聞'], 'a recording is fetched once');
  });

  test('a second card for the same meaning asks first', async () => {
    await hover(page, '#plain', '取っ');
    const before = anki.state.notes.size;
    await page.key('3');
    await page.until(`/already have a card/.test(hotaruHooks.host.shadow.querySelector('.foot').innerText)`, { inner: true, what: 'duplicate question' });
    assert.equal(anki.state.notes.size, before);
    await shot(page, 'popup-duplicate');
    const yes = await box(page, '.foot .main');
    await page.click(yes.x, yes.y);
    await page.until(`/Card added/.test(hotaruHooks.host.shadow.querySelector('.foot').innerText)`, { inner: true, what: 'second card' });
    assert.equal(anki.state.notes.size, before + 1);
    assert.deepEqual(await page.eval('pageKeys'), [], 'number keys stay with the popup');
    await away(page);
  });

  test('known, dismiss, undo, several at once and the rest', async () => {
    await hover(page, '#plain', '新聞');
    const pop = await box(page, '.pop');
    await page.move(pop.x, pop.bottom - 60);
    await away(page);
    await hover(page, '#plain', '取っ');
    const row = (i) => page.inner(`(() => { const d = [...hotaruHooks.host.shadow.querySelectorAll('.def')][${i}]; d.scrollIntoView({ block: 'nearest' }); const r = d.getBoundingClientRect(); return { x: r.x + 60, y: r.y + 8 }; })()`);
    let r = await row(0);
    await page.move(r.x, r.y);
    await page.key('k');
    await page.until(`/2 of 18/.test(hotaruHooks.host.shadow.querySelector('.pop').innerText)`, { inner: true });
    r = await row(1);
    await page.move(r.x, r.y);
    await page.key('d');
    await page.until(`/2 of 17/.test(hotaruHooks.host.shadow.querySelector('.pop').innerText)`, { inner: true, what: 'dismissed one is not counted' });
    await shot(page, 'popup-dark');
    await page.key('u');
    await page.until(`/2 of 18/.test(hotaruHooks.host.shadow.querySelector('.pop').innerText)`, { inner: true, what: 'undo' });
    const before = anki.state.notes.size;
    for (const i of [3, 4]) { r = await row(i); await page.click(r.x, r.y, { modifiers: 8 }); }
    assert.match(await popText(page, '.foot'), /Make one card from 2/);
    await shot(page, 'popup-selecting');
    const main = await box(page, '.foot .main');
    await page.click(main.x, main.y);
    await page.until(`/4 of 18/.test(hotaruHooks.host.shadow.querySelector('.pop').innerText)`, { inner: true, what: 'two definitions covered' });
    assert.equal(anki.state.notes.size, before + 1);
    await page.until(`/the rest known/.test(hotaruHooks.host.shadow.querySelector('.foot').innerText)`, { inner: true });
    const rest = await box(page, '.foot .act');
    await page.click(rest.x, rest.y);
    await page.until(`/All in flashcards/.test(hotaruHooks.host.shadow.querySelector('.status').innerText)`, { inner: true, what: 'word finished' });
    await away(page);
  });

  test('words with the same spelling are listed together and keep their own progress', async () => {
    await page.eval(`document.querySelector('#late').innerHTML = '<p id="same">この店は人気がない。</p>'`);
    await page.eval(`document.querySelector('#same').scrollIntoView({ block: 'center' })`);
    await hover(page, '#same', '人気');
    const text = (await popText(page)).replaceAll('\n', ''); // a reading with its accent is drawn one mora at a time
    assert.match(text, /にんき/);
    assert.match(text, /ひとけ/);
    await shot(page, 'popup-homographs');
    const at = await page.inner(`(() => { const p = hotaruHooks.session.top.popup; const r = p.rows.find((x) => x.group.reading === 'ひとけ'); r.def.scrollIntoView({ block: 'center' }); const q = r.def.getBoundingClientRect(); return { x: q.x + 60, y: q.y + 8 }; })()`);
    await page.click(at.x, at.y);
    await page.until(`/Card added/.test(hotaruHooks.host.shadow.querySelector('.foot').innerText)`, { inner: true });
    assert.equal(note().fields.Reading, 'ひとけ');
    await away(page);
    await page.eval('scrollTo(0, 0)');
  });

  test('ruby, inline tags, unselectable text, shadow roots and vertical text', async () => {
    // Without the Mac fonts, Linux may fall back to one (WenQuanYi Zen Hei) that draws some upright characters with no height.
    await page.eval(`document.querySelector('#vertical').style.fontFamily = '"Hiragino Sans", "Yu Gothic", Meiryo, IPAGothic, sans-serif'`);
    for (const [selector, at, word] of [['#ruby', '書館', '図書館'], ['#ruby', 'ず', '静か'], ['#inline', '勧', '勧める'], ['#inline', '始', '始める'], ['#fixed', '文章', '文章'], ['#shadow', '言葉', '言葉'], ['#vertical', '名前', '名前']]) {
      await page.eval(`document.querySelector('${selector}').scrollIntoView({ block: 'center' })`);
      await sleep(60);
      const s = await hover(page, selector, at);
      const term = await popText(page, '.term');
      assert.equal(term, word, `${selector} ${at}`);
      const pop = await box(page, '.pop');
      const apart = pop.left >= s.right || pop.right <= s.left || pop.top >= s.bottom || pop.bottom <= s.top;
      assert.ok(apart, `popup covers ${word}`);
      if (selector === '#vertical') await shot(page, 'popup-vertical');
      await away(page);
    }
    const sentence = await page.inner(`(async () => { const s = await import(chrome.runtime.getURL('src/content/scan.js')); const n = document.querySelector('#ruby rt').firstChild; const r = document.createRange(); r.selectNodeContents(n); document.querySelector('#ruby').scrollIntoView({ block: 'center' }); const q = r.getBoundingClientRect(); const h = s.hitTest(q.x + 3, q.y + 3); return hotaruHooks.session.pageTarget(h, { kind: 'page' }).sentence.text; })()`);
    assert.equal(sentence, 'この図書館は静かで、勉強しやすい。');
    await page.eval('scrollTo(0, 0)');
  });

  test('text without Japanese and text fields are left alone', async () => {
    await page.eval(`document.querySelector('#english').scrollIntoView({ block: 'center' })`);
    const s = await spot(page, '#english', 'paragraph');
    await page.move(s.x, s.y);
    await sleep(300);
    assert.equal(await isOpen(page), false);
    const f = await page.eval(`(() => { const r = document.querySelector('#field').getBoundingClientRect(); return { x: r.x + 20, y: r.y + r.height / 2 }; })()`);
    await page.move(f.x, f.y);
    await sleep(300);
    assert.equal(await isOpen(page), false);
    await page.eval('scrollTo(0, 0)');
  });

  test('colours follow the word status and the page is not changed', async () => {
    const count = (s) => page.eval(`CSS.highlights.get('hotaru-${s}')?.size ?? 0`);
    assert.ok(await count('new') > 10);
    assert.ok(await count('covered') >= 1, '取る is finished');
    const words = await page.eval(`[...CSS.highlights.get('hotaru-new')].map(String)`);
    assert.ok(!words.some((w) => ['は', 'を', 'が', 'です'].includes(w)), 'particles are plain');
    assert.ok(!words.some((w) => /天气|公园/.test(w)), 'Chinese stays plain');
    assert.equal(await page.eval(`document.querySelector('#plain').innerHTML.includes('<')`), false);
    await page.eval(`document.querySelector('#late').innerHTML = '<p id="added">新しい段落が追加された。</p>'; document.querySelector('#added').scrollIntoView()`);
    await page.until(`[...CSS.highlights.get('hotaru-new')].some((r) => String(r) === '段落')`, { what: 'new text is coloured' });
    await set({ colors: { enabled: false } });
    assert.equal(await page.eval(`CSS.highlights.has('hotaru-new')`), false);
    await set({ colors: { enabled: true } });
    await page.eval('scrollTo(0, 0)');
  });

  test('look-ups inside the popup, Escape, and the light theme', async () => {
    await set({ popup: { theme: 'light' }, dictionaryOrder: [added, 'jitendex'] });
    await hover(page, '#plain', '新聞');
    await shot(page, 'popup-light');
    const inside = await page.inner(`(() => { const el = [...hotaruHooks.host.shadow.querySelectorAll('.dict[data-dict="${added}"] .body')][0]; el.scrollIntoView({ block: 'center' }); const n = el.firstChild; const i = n.data.search(/[\\u4e00-\\u9fff]/); const r = document.createRange(); r.setStart(n, i); r.setEnd(n, i + 1); const q = r.getBoundingClientRect(); return { x: q.x + 6, y: q.y + 8 }; })()`);
    await page.move(inside.x, inside.y);
    await sleep(300);
    assert.equal(await page.inner(`hotaruHooks.host.shadow.querySelectorAll('.pop').length`), 1, 'nothing without Shift');
    await page.move(inside.x + 1, inside.y, { modifiers: 8 });
    await page.until(`hotaruHooks.host.shadow.querySelectorAll('.pop').length === 2`, { inner: true, what: 'inner popup' });
    await shot(page, 'popup-nested');
    await page.key('Escape');
    assert.equal(await page.inner(`hotaruHooks.host.shadow.querySelectorAll('.pop').length`), 1);
    await page.key('Escape');
    assert.equal(await isOpen(page), false);
    await set({ popup: { theme: 'dark' }, dictionaryOrder: ['jitendex', added] });
  });

  test('Shift and click triggers', async () => {
    await page.move(3, 3);
    await set({ popup: { trigger: 'shift' } });
    const s = await spot(page, '#plain', '電車');
    await page.move(s.x, s.y);
    await sleep(300);
    assert.equal(await isOpen(page), false);
    await page.move(s.x + 1, s.y, { modifiers: 8 });
    await page.until('hotaruHooks.session.open', { inner: true });
    await page.move(3, 3);
    await sleep(400);
    assert.equal(await isOpen(page), true, 'stays open');
    await page.click(3, 3);
    assert.equal(await isOpen(page), false);
    await set({ popup: { trigger: 'click' } });
    await page.move(s.x, s.y);
    await sleep(250);
    assert.equal(await isOpen(page), false);
    await page.click(s.x, s.y);
    await page.until('hotaruHooks.session.open', { inner: true });
    await page.key('Escape');
    await set({ popup: { trigger: 'hover' } });
  });

  test('switching a site off', async () => {
    await set({ sites: { off: ['127.0.0.1:8200'] } });
    const s = await spot(page, '#plain', '電車');
    await page.move(s.x, s.y);
    await sleep(350);
    assert.equal(await isOpen(page), false);
    assert.equal(await page.eval(`CSS.highlights.has('hotaru-new')`), false);
    await set({ sites: { off: [] } });
    await page.move(3, 3);
  });

  test('counting can be switched off and keeps its history', async () => {
    const before = await ask('word.topLookups');
    await set({ lookupCount: { enabled: false } });
    await hover(page, '#plain', '雨');
    await sleep(600);
    assert.equal((await ask('word.topLookups')).total, before.total);
    await away(page);
    await set({ lookupCount: { enabled: true, showInPopup: false } });
    await hover(page, '#plain', '昨日');
    assert.doesNotMatch(await popText(page), /Looked up|First look-up/);
    await away(page);
    await set({ lookupCount: { showInPopup: true } });
  });

  test('time from pointer to popup', async () => {
    await set({ popup: { delayMs: 0 } });
    await page.inner('hotaruHooks.timings.length = 0');
    for (const w of ['毎朝', '駅', '新聞', '取っ', '電車', '乗る', '彼', '明日', '朝', '言っ', '昨日', '雨']) { await hover(page, '#plain', w); await sleep(60); await away(page); }
    const times = (await page.inner('[...hotaruHooks.timings]')).sort((x, y) => x - y);
    console.log(`  pointer to popup without the wait: median ${times[times.length >> 1]} ms, slowest ${times.at(-1)} ms (${times.length} words)`);
    assert.ok(times[times.length >> 1] < 60, `median ${times}`);
    await set({ popup: { delayMs: 120 } });
  });

  const PANEL = 'chrome-extension://nkjhgmmomhohlbeipbfgklblfbkigong/src/ui/panel.html';
  const openPanel = async (part) => {
    const tabId = await sw.eval(`chrome.tabs.query({}).then((t) => t.find((x) => x.url?.includes(${JSON.stringify(part)})).id)`);
    const panel = await b.open(`${PANEL}?tab=${tabId}`);
    await panel.size(320, 620);
    return panel;
  };
  const press = (p, label) => p.eval(`[...document.querySelectorAll('button')].find((x) => x.textContent === ${JSON.stringify(label)}).click()`);

  test('"+" puts a Japanese definition under the English one on the same card', async () => {
    const plus = (i = 0) => page.inner(`(() => { const e = hotaruHooks.host.shadow.querySelectorAll('.dict[data-dict="${added}"] .plus')[${i}]; e.scrollIntoView({ block: 'center' }); const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
    const foot = (re, what) => page.until(`${re}.test(hotaruHooks.host.shadow.querySelector('.foot').innerText)`, { inner: true, what });
    await hover(page, '#plain', '駅');
    const before = anki.state.notes.size;
    // Chosen first: it waits for the main definition.
    let at = await plus();
    await page.click(at.x, at.y);
    await foot('/Now choose the main definition/', 'waiting');
    await shot(page, 'mono-waiting');
    await page.key('1');
    await foot('/Card added/', 'card');
    assert.equal(anki.state.notes.size, before + 1);
    assert.match(note().fields.Definition, /station.*class="def extra".*ひよこ辞典/s);
    await away(page);
    // Chosen after the card: one more click updates it.
    await hover(page, '#plain', '明日');
    await page.key('1');
    at = await plus();
    await page.click(at.x, at.y); // while the card may still be on its way
    await foot('/Added to your card/', 'added');
    await shot(page, 'mono-added');
    assert.equal(anki.state.notes.size, before + 2, 'no second card');
    assert.match(note().fields.Definition, /tomorrow.*class="def extra"/s);
    await page.click(at.x, at.y);
    await sleep(200);
    assert.equal(note().fields.Definition.split('def extra').length, 2, 'only once');
    await page.front();
    await away(page);
  });

  test('colors for new words, and the analysis of a page', async () => {
    await page.eval('scrollTo(0, 0)');
    for (const color of ['red', 'purple', 'pink', 'gray', 'blue']) {
      await set({ colors: { newColor: color } });
      const name = color === 'blue' ? 'hotaru-new' : `hotaru-new-${color}`;
      await page.until(`CSS.highlights.get('${name}')?.size > 10`, { what: color });
      assert.equal(await page.eval(`[...CSS.highlights.keys()].filter((k) => k.startsWith('hotaru-new')).length`), 1);
      await sleep(150);
      await shot(page, `color-${color}`);
    }
    await set({ colors: { newColor: 'red', enabled: false } });
    assert.equal(await page.eval(`CSS.highlights.has('hotaru-new-red')`), false);
    const panel = await openPanel('article');
    await panel.until(`/Japanese words on this page/.test(document.body.innerText)`);
    await press(panel, 'Analyze page');
    await panel.until(`document.querySelector('.stats')`, { what: 'numbers' });
    const cells = () => panel.eval(`Object.fromEntries([...document.querySelectorAll('.stats tr')].slice(1).map((r) => [r.cells[0].innerText.trim(), [r.cells[1].innerText, r.cells[2].innerText].map((v) => parseInt(v))]))`);
    const first = await cells();
    console.log(`  analysis: ${JSON.stringify(first)}`);
    assert.ok(first.Total[0] > 30 && first.Total[0] >= first.Total[1]);
    for (const i of [0, 1]) assert.equal(first.Known[i] + first.Learning[i] + first.New[i], first.Total[i]);
    await shot(panel, 'panel-analysis');
    await page.front();
    await page.until(`CSS.highlights.get('hotaru-new-red')?.size > 10`, { what: 'underlined although colors are off' });
    await sleep(200);
    await shot(page, 'analysis-page');
    // Marking a word known moves the numbers.
    const [m] = await ask('dict.lookup', { text: '映画' });
    await ask('word.setAll', { wordKey: `ja:${m.term}:${m.reading}`, status: 'known' });
    await panel.eval('location.reload()');
    await sleep(300);
    await panel.until(`document.querySelector('.stats')`, { what: 'numbers kept' });
    const second = await cells();
    assert.deepEqual([second.Known[1], second.New[1]], [first.Known[1] + 1, first.New[1] - 1]);
    await panel.close();
    await set({ colors: { newColor: 'blue', enabled: true } });
    await page.front();
  });

  test('the percentage in the corner of a page', async () => {
    const label = (p) => p.inner(`hotaruHooks.badge.shadow.querySelector('.main')?.textContent ?? ''`);
    const onPage = (p) => p.eval(`[...document.documentElement.children].some((e) => e.style.zIndex === '2147483646')`);
    assert.equal(await onPage(page), false, 'off');
    await set({ pagePercent: true });
    await page.until(`/^\\d+% known/.test(hotaruHooks.badge.shadow.querySelector('.main')?.textContent)`, { inner: true, what: 'label' });
    const first = await label(page);
    console.log(`  label: ${first}`);
    assert.ok(await onPage(page));
    await shot(page, 'percent-label');
    // A word marked known moves it, without counting again.
    const [m] = await ask('dict.lookup', { text: '図書館' });
    await ask('word.setAll', { wordKey: `ja:${m.term}:${m.reading}`, status: 'known' });
    await page.until(`hotaruHooks.badge.shadow.querySelector('.main').textContent !== ${JSON.stringify(first)}`, { inner: true, what: 'label follows' });
    // Hidden with its button, and back after a reload.
    const x = await page.inner(`(() => { const r = hotaruHooks.badge.shadow.querySelector('.close').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
    await page.click(x.x, x.y);
    await page.until(`![...document.documentElement.children].some((e) => e.style.zIndex === '2147483646')`, { what: 'hidden' });
    await sleep(1500);
    assert.equal(await onPage(page), false, 'stays hidden');
    await set({ pagePercent: false });
  });

  test('analysis of a very long page', async () => {
    const long = await b.open(`${WEB}/article.html?long`);
    await long.until('hotaruHooks.session', { inner: true });
    // Different text in every paragraph, from the dictionary's own examples of varied words.
    await long.eval(`(() => { const s = ['彼女は約束を守る人だ', '古い桜の木が川の近くにある', '経済の成長が続くと予想される', '新しい技術を使って問題を解決した', '子供たちは公園で楽しく遊んでいた', '会議の資料を明日までに準備する', '台風の影響で電車が止まっている', '先生に質問してから答えを書いた']; let h = ''; for (let i = 0; i < 2500; i++) h += '<p>' + [0, 1, 2, 3].map((k) => s[(i * 3 + k * (i % 7 + 1)) % s.length]).join('。') + '。' + i + '番目の段落です。</p>'; document.querySelector('#late').innerHTML = h; })()`);
    const size = await long.eval(`document.querySelector('#late').textContent.length`);
    const panel = await openPanel('article.html?long');
    await panel.until(`/Japanese words on this page/.test(document.body.innerText)`);
    await long.front();
    await long.eval(`(() => { window.gap = 0; let last = performance.now(); (function f() { const n = performance.now(); gap = Math.max(gap, n - last); last = n; window.raf = requestAnimationFrame(f); })(); })()`);
    const from = Date.now();
    await press(panel, 'Analyze page');
    await panel.until(`document.querySelector('.stats')`, { ms: 60000, what: 'numbers' });
    console.log(`  long page: ${size} characters in ${Date.now() - from} ms, longest pause of the page ${Math.round(await long.eval('gap'))} ms; ${(await panel.eval(`document.querySelector('.stats').innerText`)).replace(/\s+/g, ' ')}`);
    await panel.close();
    await long.close();
    await page.front();
  });

  test('Anki closed: the card waits, then arrives', async () => {
    anki.state.open = false;
    await hover(page, '#plain', '電車');
    await page.key('1');
    await page.until(`/Waiting/.test(hotaruHooks.host.shadow.querySelector('.pop').innerText)`, { inner: true, what: 'queued' });
    await shot(page, 'popup-queued');
    await away(page);
    assert.equal((await ask('card.queue')).length, 1);
    const tabId = await sw.eval(`chrome.tabs.query({}).then((t) => t.find((x) => x.url?.includes('article')).id)`);
    const panel = await b.open(`chrome-extension://nkjhgmmomhohlbeipbfgklblfbkigong/src/ui/panel.html?tab=${tabId}`);
    await panel.size(320, 520);
    await panel.until(`/Anki is not open/.test(document.body.innerText) && /1 card is waiting/.test(document.body.innerText)`);
    await shot(panel, 'panel');
    const before = anki.state.notes.size;
    anki.state.open = true;
    await panel.eval(`[...document.querySelectorAll('button')].find((x) => x.textContent === 'Send now').click()`);
    await panel.until(`!/waiting/.test(document.body.innerText)`);
    assert.equal(anki.state.notes.size, before + 1);
    await panel.close();
    await page.front();
  });

  test('subtitles over the video: hover pauses, a click makes a card with sound and picture, playback goes on', async () => {
    await set({ video: { otherSites: true } });
    const lookups = async () => (await ask('word.topLookups')).top.find((w) => w.term === '新聞')?.total ?? 0;
    const lookupsBefore = await lookups();
    const v = await b.open(`${WEB}/video.html`);
    video = v;
    await v.size(1280, 800);
    await v.until('hotaruHooks.overlay?.status()?.lines === 6', { inner: true, what: 'subtitles' });
    // A real click, so Chrome lets the page's sound be recorded and played.
    await v.click(20, 780);
    await v.eval(`document.querySelector('#v').volume = 0.02; document.querySelector('#v').play()`);
    await v.until(`document.querySelector('#v').currentTime > 9.6`, { ms: 15000 });
    await v.until(`/新聞/.test(hotaruHooks.overlay.shadow.querySelector('.line').textContent)`, { inner: true });
    assert.equal(await v.eval(`document.documentElement.hasAttribute('data-hotaru-subs')`), true);
    const word = await tok(v, '新聞');
    await v.move(word.x, word.y);
    await v.until('hotaruHooks.session.open', { inner: true });
    assert.equal(await paused(v), true, 'pauses while pointing');
    const pop = await box(v, '.pop');
    assert.ok(pop.bottom <= word.top || pop.top >= word.bottom, 'the word stays visible');
    await shot(v, 'overlay-popup');
    await sleep(500); // a look-up counts after 0.4 seconds
    const before = anki.state.notes.size;
    await v.key('1');
    await v.until(`!document.querySelector('#v').paused`, { what: 'playback goes on' });
    for (let i = 0; i < 100 && anki.state.notes.size === before; i++) await sleep(100);
    await sleep(200);
    assert.equal((await ask('dict.lookup', { text: '新聞' }))[0].entries[0].state.status, 'covered');
    assert.equal(await lookups(), lookupsBefore + 1);
    const n = note();
    assert.equal(n.fields.Word, '新聞');
    assert.equal(n.fields.Sentence, '毎朝、駅で<b>新聞</b>を取っている。');
    assert.match(n.fields.SentenceAudio, /\[sound:.+\]/);
    assert.match(n.fields.Picture, /<img src=/);
    const file = (re) => Buffer.from(anki.state.media.get([...anki.state.media.keys()].filter((k) => re.test(k)).at(-1)), 'base64');
    const audio = file(/\.(aac|mp4|m4a|mp3|wav|ogg|opus|webm)$/i);
    const picture = file(/\.(jpe?g|webp|png)$/i);
    assert.ok(audio.length > 3000 && picture.length > 3000, `${audio.length} ${picture.length}`);
    console.log(`  sound ${audio.length} bytes, picture ${picture.length} bytes`);
    assert.deepEqual(await v.eval('pageKeys'), []);
  });

  test('pointing away goes on only if we paused', async () => {
    const v = video;
    await v.eval(`document.querySelector('#v').currentTime = 1.5; document.querySelector('#v').play()`);
    await v.until(`/天気/.test(hotaruHooks.overlay.shadow.querySelector('.line').textContent)`, { inner: true });
    await sleep(100);
    let w = await tok(v, '天気');
    await v.move(w.x, w.y);
    await v.until(`document.querySelector('#v').paused`);
    await v.move(640, 60);
    await v.until(`!document.querySelector('#v').paused`, { what: 'plays again' });
    await v.eval(`document.querySelector('#v').pause()`);
    w = await tok(v, '天気');
    await v.move(w.x, w.y);
    await v.until('hotaruHooks.session.open', { inner: true });
    await v.move(640, 60);
    await sleep(900);
    assert.equal(await paused(v), true, 'a pause by the viewer stays');
  });

  test('keys: next, previous, repeat, off, and a guessed card', async () => {
    const v = video;
    const time = () => v.eval(`document.querySelector('#v').currentTime`);
    await v.key('d');
    await v.until(`/手紙/.test(hotaruHooks.overlay.shadow.querySelector('.line').textContent)`, { inner: true, what: 'next line' });
    assert.ok(Math.abs(await time() - 5) < 1);
    await v.key('d');
    await v.until(`/新聞/.test(hotaruHooks.overlay.shadow.querySelector('.line').textContent)`, { inner: true });
    await v.key('a');
    await v.until(`/手紙/.test(hotaruHooks.overlay.shadow.querySelector('.line').textContent)`, { inner: true, what: 'previous line' });
    await sleep(1500);
    await v.key('r');
    await sleep(150);
    assert.ok(Math.abs(await time() - 5.2) < 0.6, 'repeat');
    await v.key('v');
    assert.equal(await v.inner(`hotaruHooks.overlay.shadow.querySelector('.lines').hidden`), true);
    await v.key('v');
    const before = anki.state.notes.size;
    await v.key('e');
    await v.until(`/Guess:/.test(hotaruHooks.host.shadow.querySelector('.toast')?.innerText ?? '')`, { inner: true, ms: 15000, what: 'guess toast' });
    await shot(v, 'overlay-guess');
    assert.equal(anki.state.notes.size, before + 1);
    const n = note();
    assert.ok(n.tags.some((t) => /guess/.test(t)), n.tags.join());
    assert.deepEqual(await v.eval('pageKeys'), []);
    const yes = await v.inner(`(() => { const r = [...hotaruHooks.host.shadow.querySelectorAll('.toast button')].find((x) => /right/.test(x.textContent)).getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
    await v.click(yes.x, yes.y);
    await sleep(500);
    assert.ok(!note().tags.some((t) => /guess/.test(t)), 'confirming removes the tag');
  });

  test('controls, readings above kanji, full screen', async () => {
    const v = video;
    await set({ furigana: 'always' });
    await v.eval(`document.querySelector('#v').currentTime = 9.5; document.querySelector('#v').pause()`);
    await v.until(`/新聞/.test(hotaruHooks.overlay.shadow.querySelector('.line').textContent)`, { inner: true });
    await v.until(`hotaruHooks.overlay.shadow.querySelectorAll('rt').length >= 3`, { inner: true });
    await set({ colors: { newColor: 'red' } });
    assert.equal(await v.inner(`getComputedStyle(hotaruHooks.overlay.shadow.querySelector('.tok.new')).textDecorationColor`), 'rgb(255, 128, 128)');
    await shot(v, 'overlay-red');
    await set({ colors: { newColor: 'blue' } });
    await v.move(600, 200);
    const chip = await v.inner(`(() => { const r = hotaruHooks.overlay.shadow.querySelector('.chip').getBoundingClientRect(); return { x: r.x + 20, y: r.y + 10 }; })()`);
    await v.move(chip.x, chip.y);
    await v.click(chip.x, chip.y);
    await sleep(100);
    const percents = () => v.inner(`(hotaruHooks.overlay.shadow.querySelector('.count .main')?.textContent.match(/\\d+/g) ?? []).map(Number)`);
    await v.until(`/^Known \\d+% · Learning \\d+% · New \\d+%$/.test(hotaruHooks.overlay.shadow.querySelector('.count .main')?.textContent)`, { inner: true, what: 'percentages of the video' });
    const first = await percents();
    assert.equal(first[0] + first[1] + first[2], 100);
    assert.ok(first[1] > 0, 'words with cards are being learned');
    await set({ video: { countUnique: true } });
    await v.until(`/Each word once: known/.test(hotaruHooks.overlay.shadow.querySelector('.count').textContent)`, { inner: true, what: 'the second line' });
    await shot(v, 'overlay-menu');
    // Marking a word moves the numbers without opening the menu again.
    const paper = (await ask('dict.lookup', { text: '新聞' }))[0].entries[0].state.wordKey;
    await ask('word.setAll', { wordKey: paper, status: 'known' });
    await v.until(`Number(hotaruHooks.overlay.shadow.querySelector('.count .main').textContent.match(/\\d+/)[0]) > ${first[0]}`, { inner: true, what: 'the numbers follow' });
    console.log(`  video: ${JSON.stringify(first)} -> ${JSON.stringify(await percents())}`);
    await set({ video: { countUnique: false } });
    await v.click(600, 300);
    for (const what of ['#player']) {
      await v.call('Runtime.evaluate', { expression: `document.querySelector('${what}').requestFullscreen()`, userGesture: true, awaitPromise: true });
      await sleep(900);
      await v.move(5, 5);
      const w = await tok(v, '新聞');
      assert.ok(w.bottom <= await v.eval('innerHeight') && w.top > 0, 'on screen');
      await v.move(w.x, w.y);
      await v.until('hotaruHooks.session.open', { inner: true, what: `popup in full screen of ${what}` });
      const seen = await v.inner(`(() => { const r = hotaruHooks.host.shadow.querySelector('.pop').getBoundingClientRect(); const e = document.elementFromPoint(r.x + 30, r.y + 30); return e?.hasAttribute('data-hotaru-overlay'); })()`);
      assert.equal(seen, true, `popup is on top in full screen of ${what}`);
      if (what === '#player') await shot(v, 'overlay-fullscreen');
      await v.move(5, 5);
      await v.eval('document.exitFullscreen()');
      await sleep(400);
    }
    // A bare <video> holds no other element, so there our line is only shown, above it.
    await v.call('Runtime.evaluate', { expression: `document.querySelector('#v').requestFullscreen()`, userGesture: true, awaitPromise: true });
    await sleep(900);
    await shot(v, 'overlay-bare-fullscreen');
    assert.equal(await v.eval(`document.querySelectorAll('[data-hotaru-overlay]:popover-open').length >= 1`), true);
    await v.eval('document.exitFullscreen()');
    await sleep(500);
    await set({ furigana: 'hover', video: { otherSites: false } });
    await v.until('!hotaruHooks.overlay.status()', { inner: true, what: 'tidy when switched off' });
    assert.equal(await v.eval(`document.querySelectorAll('#player > div').length`), 0);
    assert.equal(await v.eval(`document.documentElement.hasAttribute('data-hotaru-subs')`), false);
    await v.close();
  });

  test('settings: every page draws, search works, settings save themselves', async () => {
    const s = settingsPage;
    await s.front();
    await s.size(1280, 860);
    for (const id of ['general', 'popup', 'dictionaries', 'anki', 'words', 'counter', 'video', 'shortcuts', 'welcome']) {
      await s.eval(`location.hash = '${id}'`);
      await sleep(500);
      assert.ok((await s.eval('document.querySelector("main").innerText.length')) > 100, id);
      assert.equal(await s.eval('document.documentElement.scrollWidth <= innerWidth'), true, `${id} fits`);
      await shot(s, `settings-${id}`);
    }
    await set({ popup: { theme: 'light' } });
    await s.eval(`location.hash = 'popup'`);
    await sleep(300);
    await shot(s, 'settings-popup-light');
    await set({ popup: { theme: 'dark' } });
    await s.eval(`location.hash = 'dictionaries'`);
    await s.until(`/CC BY-SA/.test(document.querySelector('main').textContent) && /UniDic/.test(document.querySelector('main').textContent)`);
    await s.eval(`(() => { const q = document.querySelector('[type=search]'); q.value = 'furigana'; q.value = 'kanji'; q.dispatchEvent(new Event('input')); })()`);
    assert.match(await s.eval(`document.querySelector('main').innerText`), /Readings above kanji/);
    await s.eval(`(() => { const q = document.querySelector('[type=search]'); q.value = 'text size'; q.dispatchEvent(new Event('input')); const r = document.querySelector('main input[type=range]'); r.value = 18; r.dispatchEvent(new Event('change')); })()`);
    await sleep(200);
    assert.equal((await ask('settings.get')).popup.fontSize, 18);
    await set({ popup: { fontSize: 15 } });
  });

  test('import, export and restore', async () => {
    const s = settingsPage;
    const file = (await import('node:fs')).readFileSync(new URL('./fixtures/word-sheet-synthetic.xlsx', import.meta.url)).toString('base64');
    const read = `(async () => { const [{ readXlsx }, { parseWordSheets }] = await Promise.all([import('/src/core/xlsx.js'), import('/src/core/import-word-sheet.js')]);
      const { rows } = parseWordSheets(await readXlsx(Uint8Array.from(atob('${file}'), (c) => c.charCodeAt(0))));
      const r = await chrome.runtime.sendMessage({ type: 'data.importWordSheet', rows }); if (!r.ok) throw new Error(r.error); return r.result; })()`;
    const c = await s.eval(read);
    console.log(`  import: ${JSON.stringify(c)}`);
    assert.ok(c.words > 0);
    assert.ok((await s.eval(read)).unchanged > 0, 'a second import changes nothing');
    for (const format of ['xlsx', 'csv', 'json']) {
      const { files } = await ask('data.export', { format });
      assert.ok(files.length && files.every((f) => f.base64.length > 100), format);
      console.log(`  export ${format}: ${files.map((f) => f.name).join(', ')}`);
      if (format !== 'json') continue;
      const bytes = Buffer.from(files[0].base64, 'base64');
      const { gunzipSync } = await import('node:zlib');
      const json = (files[0].name.endsWith('.gz') ? gunzipSync(bytes) : bytes).toString();
      const total = (await ask('word.topLookups')).total;
      assert.ok(json.includes('取る') && json.includes('新聞'), 'cards and words are in the backup');
      await ask('data.restore', { json });
      assert.equal((await ask('word.topLookups')).total, total, 'restoring does not double the counts');
      const before = (await ask('dict.lookup', { text: '取る' }))[0].entries[0].state;
      const other = await launch({ anki: mockAnki() });
      try {
        const page2 = await other.open('chrome-extension://nkjhgmmomhohlbeipbfgklblfbkigong/src/ui/settings.html');
        await page2.until("document.querySelector('.nav button')");
        const [word, sum] = await page2.eval(`(async () => {
          const ask = async (m) => { const r = await chrome.runtime.sendMessage(m); if (!r.ok) throw new Error(r.error); return r.result; };
          await ask({ type: 'data.restore', json: ${JSON.stringify(json)} });
          return [(await ask({ type: 'dict.lookup', text: '取る' }))[0].entries[0].state, (await ask({ type: 'word.topLookups' })).total];
        })()`);
        assert.deepEqual([word.status, word.covered, word.total, word.lookups], [before.status, before.covered, before.total, before.lookups], 'a new browser gets everything back');
        assert.equal(sum, total);
      } finally { await other.close(); }
    }
    await ask('word.resetLookups');
    assert.equal((await ask('word.topLookups')).total, 0);
  });

  test('connecting another app’s cards from the settings', async () => {
    const s = settingsPage;
    anki.state.models['Other App Japanese'] = ['Sentence', 'Target Word', 'Definitions'];
    const fields = { Sentence: 'x', 'Target Word': '城[しろ;h]', Definitions: '<p>城 (しろ) ★★</p><p>∙ castle</p>' };
    anki.state.notes.set(500, { modelName: 'Other App Japanese', tags: [], fields });
    await s.eval(`location.hash = 'anki'`);
    await s.until(`[...document.querySelectorAll('main button')].some((b) => b.textContent === 'Connect')`);
    await s.eval(`[...document.querySelectorAll('main button')].find((b) => b.textContent === 'Connect').click()`);
    await s.until(`/Connected 1 of 1 cards, for 1 words/.test(document.querySelector('main').innerText)`, { ms: 10000 });
    const { state } = (await ask('dict.lookup', { text: '城' }))[0].entries[0];
    assert.equal(state.covered, 1);
    assert.deepEqual(anki.state.notes.get(500).fields, fields);
    anki.state.notes.delete(500);
    await shot(s, 'settings-anki-linked');
  });

  test('web pages can’t reach settings or data', async () => {
    const answer = await page.inner(`chrome.runtime.sendMessage({ type: 'data.export', format: 'json' })`);
    assert.equal(answer.ok, false);
    assert.equal((await page.inner(`chrome.runtime.sendMessage({ type: 'settings.set', patch: {} })`)).ok, false);
    assert.equal(await page.eval(`document.querySelector('[data-hotaru-overlay]')?.shadowRoot ?? null`), null);
  });
});
