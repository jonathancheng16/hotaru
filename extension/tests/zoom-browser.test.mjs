/**
 * The popup on a zoomed page, in a real browser. Slow, so it only runs when asked:
 *   HOTARU_BROWSER=1 node --test tests/zoom-browser.test.mjs
 * HOTARU_SHOTS=folder saves pictures as well.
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

describe('popup on a zoomed page', { skip }, () => {
  let b;
  let sw;
  let page;

  const zoom = async (factor) => {
    await sw.eval(`chrome.tabs.query({ url: '${WEB}/*' }).then((tabs) => Promise.all(tabs.map((t) => chrome.tabs.setZoom(t.id, ${factor}))))`);
    await page.until(`Math.abs(hotaruHooks.host.scale - ${1 / factor}) < 0.001`, { inner: true, what: `zoom ${factor} reaches the page` });
    await sleep(200);
  };
  /** All in the page's own pixels, as the pointer and the word are. */
  const measure = () => page.inner(`(() => {
    const at = (el) => { const r = el.getBoundingClientRect(); return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height }; };
    const { root } = hotaruHooks.host;
    const { target, start, length } = hotaruHooks.session.first;
    return { pop: at(root.querySelector('.pop')), term: at(root.querySelector('.term')), word: at({ getBoundingClientRect: () => target.box(start, length) }), view: { width: innerWidth, height: innerHeight } };
  })()`);
  /** Bring the word into view and say where it is. */
  async function findWord() {
    const spot = `(() => {
      const n = document.createTreeWalker(document.querySelector('#plain'), NodeFilter.SHOW_TEXT);
      for (let t = n.nextNode(); t; t = n.nextNode()) {
        const i = t.data.indexOf('取っ');
        if (i < 0) continue;
        const r = document.createRange(); r.setStart(t, i); r.setEnd(t, i + 1);
        r.startContainer.parentElement.scrollIntoView({ block: 'center' });
        const b = r.getBoundingClientRect();
        return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
      }
    })()`;
    await page.eval(spot);
    await sleep(400); // scrolling closes popups
    return page.eval(spot);
  }

  /** The built-in dictionary is in English, so a Japanese definition has to be added, the way a user does it. */
  async function addJapaneseDictionary() {
    const folder = mkdtempSync(join(tmpdir(), 'hotaru-dictionary-'));
    const file = join(folder, 'chick.zip');
    const rows = [['取る', 'とる', '', '', 0, ['手に持つ。'], 1, '']];
    writeFileSync(file, Buffer.from(await (await yomitanZip({ rows })).arrayBuffer()));
    const settingsPage = await b.open('chrome-extension://nkjhgmmomhohlbeipbfgklblfbkigong/src/ui/settings.html#dictionaries');
    await settingsPage.until("document.querySelector('input[type=file]')");
    const { root } = await settingsPage.call('DOM.getDocument');
    const { nodeId } = await settingsPage.call('DOM.querySelector', { nodeId: root.nodeId, selector: 'input[type=file]' });
    await settingsPage.call('DOM.setFileInputFiles', { nodeId, files: [file] });
    await settingsPage.until(`[...document.querySelectorAll('.msg')].some((e) => /was added: 1 word/.test(e.textContent))`, { ms: 10000 });
    rmSync(folder, { recursive: true, force: true });
    await settingsPage.close();
    await page.front();
  }

  before(async () => {
    b = await launch({ anki: mockAnki(), scale: 1 });
    sw = await b.worker();
    page = await b.open(`${WEB}/article.html`);
    // The first run opens a welcome tab, sometimes only after this one, and a tab in the background gets no animation frames.
    for (let i = 0; i < 100 && !(await b.targets()).some((t) => t.url.endsWith('#welcome')); i++) await sleep(50);
    await sleep(150);
    await page.front();
    await page.until('hotaruHooks.session', { inner: true });
    await sleep(300);
  });
  after(() => b?.close());

  test('it keeps its size on screen, stays in view and off the word', async () => {
    const seen = [];
    for (const factor of [1, 1.75, 3, 0.5]) {
      await zoom(factor);
      const at = await findWord();
      // The debugger takes the pointer in screen pixels when a page is zoomed.
      const k = await pointerScale(factor);
      await page.move(3, 3);
      await page.move((at.x - 2) * k, at.y * k);
      await page.move(at.x * k, at.y * k);
      await page.until('hotaruHooks.session.open', { inner: true, what: `popup at ${factor}` });
      await sleep(200);
      const m = await measure();
      if (shots) await page.shot(join(shots, `zoom-${factor}.png`));
      const near = (a, c, what) => assert.ok(Math.abs(a - c) <= 2, `${what} at ${factor}: ${a} is not ${c}`);
      seen.push({ width: m.pop.width * factor, term: m.term.height * factor });
      near(seen.at(-1).width, Math.min(440, m.view.width * factor - 16), 'width on screen');
      near(seen.at(-1).term, seen[0].term, 'height of the word on screen');
      assert.ok(m.pop.left >= 0 && m.pop.top >= 0 && m.pop.right <= m.view.width + 1 && m.pop.bottom <= m.view.height + 1, `in view at ${factor}: ${JSON.stringify(m)}`);
      const gap = Math.max(m.word.top - m.pop.bottom, m.pop.top - m.word.bottom) * factor;
      assert.ok(gap >= 6 && gap <= 10, `beside the word at ${factor}: gap ${gap}`);
      await page.inner('hotaruHooks.session.close()');
    }
  });

  test('an open popup follows a change of zoom', async () => {
    await zoom(1);
    const at = await findWord();
    await page.move(3, 3);
    await page.move(at.x, at.y);
    await page.until('hotaruHooks.session.open', { inner: true, what: 'popup' });
    await zoom(1.5);
    if (!await page.inner('hotaruHooks.session.open')) return; // the word scrolled out of view
    const m = await measure();
    assert.ok(Math.abs(m.pop.width * 1.5 - 440) <= 2, `width ${m.pop.width}`);
  });

  test('a word inside the popup can be looked up, and the definitions stay where they were', async () => {
    await page.inner('hotaruHooks.session.close()'); // the one still open from the test before
    await addJapaneseDictionary();
    await zoom(1.75);
    const at = await findWord();
    const k = await pointerScale();
    await page.move(3, 3);
    await page.move(at.x * k, at.y * k);
    await page.until('hotaruHooks.session.open', { inner: true, what: 'popup' });
    const inside = () => page.inner(`(() => {
      const el = [...hotaruHooks.host.root.querySelectorAll('.list .body[data-ja]')].find((e) => /[一-龯]/.test(e.firstChild.data));
      if (!hotaruHooks.host.root.querySelector('.pop + .pop')) el.scrollIntoView({ block: 'center' });
      const r = document.createRange();
      const i = el.firstChild.data.search(/[一-龯]/);
      r.setStart(el.firstChild, i); r.setEnd(el.firstChild, i + 1);
      const b = r.getBoundingClientRect();
      return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
    })()`);
    const kanji = await inside();
    await page.move(kanji.x * k, kanji.y * k);
    await sleep(200);
    await page.move((kanji.x + 1) * k, kanji.y * k, { modifiers: 8 });
    await page.until(`hotaruHooks.host.root.querySelectorAll('.pop').length === 2`, { inner: true, what: 'inner popup' });
    await sleep(600);
    assert.equal(await page.inner(`hotaruHooks.host.root.querySelectorAll('.pop').length`), 2, 'it stays open');
    assert.ok(Math.abs((await inside()).y - kanji.y) < 1, 'nothing moved under the pointer');
  });

  /** Where does a move to 100,100 arrive? Differs between Chromium versions. */
  async function pointerScale() {
    await page.eval(`addEventListener('pointermove', (e) => { window.arrived = e.clientX; }, { once: true, capture: true })`);
    await page.move(100, 100);
    const x = await page.eval('window.arrived');
    return x ? 100 / x : 1;
  }
});
