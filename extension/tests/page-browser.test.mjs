/**
 * What Hotaru does, and leaves alone, on ordinary pages, in a real browser. Slow, so it only runs when asked:
 *   HOTARU_BROWSER=1 node --test tests/page-browser.test.mjs
 */
import test, { after, before, describe } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { CHROMIUM, WEB, launch, mockAnki, pages, sleep } from './pages/harness.mjs';

const skip = process.env.HOTARU_BROWSER !== '1' ? 'set HOTARU_BROWSER=1' : !existsSync(CHROMIUM) ? 'Chromium not found' : false;

const html = (body) => ({ status: 200, headers: { 'content-type': 'text/html; charset=utf-8' }, body: Buffer.from(`<!doctype html><meta charset="utf-8">${body}`) });
const SITE = {
  '/hidden.html': `<p id="shown">毎朝、新聞を読む。</p>
    <p><span style="opacity:0">天気</span> <span style="visibility:hidden">手紙</span> <span style="font-size:0">電車</span>
    <span style="position:absolute;width:1px;height:1px;overflow:hidden">約束</span> <span id="later" style="opacity:0">映画</span> 図書館</p>`,
  '/english.html': '<p>Nothing Japanese here.</p><video></video><div id="more"></div>',
  '/frame.html': '<iframe src="/english-frame.html" style="width:600px;height:200px"></iframe>',
  '/english-frame.html': '<p style="margin:0;font-size:40px">Plain words</p><p id="ja" style="font-size:40px"></p>',
};

describe('pages in Chromium', { skip }, () => {
  let b;
  const files = pages();
  /** Words underlined on the page, as the page itself can read them. */
  const colored = (p) => p.eval("[...CSS.highlights].filter(([name]) => /new|tracking|covered/.test(name)).flatMap(([, h]) => [...h].map(String)).join('|')");
  const running = (p) => p.inner('Boolean(hotaruHooks.session)').catch(() => false);

  before(async () => {
    b = await launch({ anki: mockAnki(), web: (request) => { const body = SITE[new URL(request.url).pathname]; return body ? html(body) : files(request); } });
    await sleep(1500); // the welcome tab opens on top after installing
  });
  after(() => b?.close());

  test('words nobody can see are not colored, until they show', async () => {
    const page = await b.open(`${WEB}/hidden.html`);
    await page.until(`[...CSS.highlights.values()].some((h) => [...h].some((r) => String(r) === '図書館'))`, { ms: 10000, what: 'colors' });
    const words = await colored(page);
    assert.match(words, /新聞/);
    assert.doesNotMatch(words, /天気|手紙|電車|約束|映画/);
    await page.eval("document.querySelector('#later').style.opacity = 1");
    await page.click(5, 500);
    await page.until(`[...CSS.highlights.values()].some((h) => [...h].some((r) => String(r) === '映画'))`, { what: 'the word that appeared' });
    // Added text is colored without the rest being looked through again.
    await page.eval("document.body.insertAdjacentHTML('beforeend', '<p>駅で待つ。</p>'); document.querySelector('#shown').append('手紙を書いた。')");
    await page.until(`[...CSS.highlights.values()].some((h) => [...h].some((r) => String(r) === '駅'))`, { what: 'a new paragraph' });
    await page.until(`[...CSS.highlights.values()].some((h) => [...h].some((r) => String(r) === '手紙'))`, { what: 'text added to a paragraph' });
    await page.close();
  });

  test('a page with a video and no Japanese is left alone until Japanese appears', async () => {
    const page = await b.open(`${WEB}/english.html`);
    await sleep(2500);
    assert.equal(await running(page), false);
    await page.eval("document.querySelector('#more').textContent = '日本の映画を見る。'");
    await page.until(`[...CSS.highlights.values()].some((h) => h.size)`, { ms: 20000, what: 'colors once Japanese is there' });
    await page.close();
  });

  test('a frame loads only when the pointer is on Japanese or it holds some', async () => {
    const page = await b.open(`${WEB}/frame.html`);
    const frame = "document.querySelector('iframe').contentDocument";
    await page.until(`${frame}.querySelector('#ja')`);
    await sleep(300);
    const resources = () => page.eval(`document.querySelector('iframe').contentWindow.performance.getEntriesByType('resource').length`);
    await page.move(50, 30);
    await sleep(500);
    assert.doesNotMatch(await page.eval(`String(${frame}.adoptedStyleSheets.length) + [...document.querySelector('iframe').contentWindow.CSS.highlights.keys()].join()`), /hotaru/);
    await page.eval(`${frame}.querySelector('#ja').textContent = '新聞を読む。'`);
    const at = await page.eval(`(() => { const f = document.querySelector('iframe').getBoundingClientRect(); const r = ${frame}.querySelector('#ja').getBoundingClientRect(); return { x: f.x + r.x + 20, y: f.y + r.y + r.height / 2 }; })()`);
    await page.move(at.x, at.y);
    await page.until(`[...document.querySelector('iframe').contentWindow.CSS.highlights.keys()].some((k) => k.startsWith('hotaru'))`, { ms: 10000, what: 'the frame loads' });
    await page.close();
  });

  test('the welcome steps offer the daily backup, switched off', async () => {
    const page = await b.open('chrome-extension://nkjhgmmomhohlbeipbfgklblfbkigong/src/ui/settings.html#welcome');
    await page.until("document.querySelector('ol.steps input[aria-label=\"Automatic backup\"]')");
    assert.equal(await page.eval(`document.querySelector('ol.steps input[aria-label="Automatic backup"]').checked`), false);
    assert.equal(await page.eval("document.querySelectorAll('ol.steps > li').length"), 4);
    await page.eval("location.hash = 'anki'");
    await page.until("/This sends the word and its reading to JapanesePod101/.test(document.querySelector('main').textContent)");
    assert.equal(await page.eval(`document.querySelector('input[aria-label="Word recordings from JapanesePod101"]').checked`), true);
    await page.close();
  });
});
