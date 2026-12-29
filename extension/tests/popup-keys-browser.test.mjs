/**
 * The popup's keys right after it opens, in a real browser. Slow, so it only runs when asked:
 *   HOTARU_BROWSER=1 node --test tests/popup-keys-browser.test.mjs
 */
import test, { after, before, describe } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { CHROMIUM, WEB, launch, mockAnki, sleep } from './pages/harness.mjs';

const skip = process.env.HOTARU_BROWSER !== '1' ? 'set HOTARU_BROWSER=1' : !existsSync(CHROMIUM) ? 'Chromium not found' : false;

describe('popup keys without pointing at a definition', { skip }, () => {
  let b;
  let page;
  const rows = () => page.inner("[...hotaruHooks.host.shadow.querySelectorAll('.row')].slice(0, 3).map((r) => r.className)");
  const first = (status, what) => page.until(`hotaruHooks.host.shadow.querySelector('.row').classList.contains('${status}')`, { inner: true, what });

  before(async () => {
    b = await launch({ anki: mockAnki() });
    page = await b.open(`${WEB}/article.html`);
    await page.size(1280, 800);
    await page.until('hotaruHooks.session', { inner: true });
    await sleep(1000); // the welcome tab opens on top after installing
    await page.front();
    await page.eval("window.seen = []; addEventListener('keydown', (e) => seen.push(e.key)); 1");
    const at = await page.eval(`(() => {
      const walk = document.createTreeWalker(document.querySelector('#plain'), NodeFilter.SHOW_TEXT);
      for (let n = walk.nextNode(); n; n = walk.nextNode()) {
        const i = n.data.indexOf('取っ');
        if (i < 0) continue;
        const r = document.createRange(); r.setStart(n, i); r.setEnd(n, i + 1);
        const box = r.getBoundingClientRect();
        return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
      }
    })()`);
    await page.move(at.x - 2, at.y);
    await page.move(at.x, at.y);
    await page.until('hotaruHooks.session.open', { inner: true, what: 'popup' });
    await sleep(200);
  });
  after(() => b?.close());

  test('the first definition is selected, and K, U and D act on it', async () => {
    assert.match((await rows())[0], /\bactive\b/);
    assert.doesNotMatch((await rows())[1], /\bactive\b/);
    await page.key('k');
    await first('known', 'K');
    await page.key('u');
    await first('new', 'U');
    await page.key('d');
    await first('dismissed', 'D');
    await page.key('u');
    await first('new', 'U again');
    assert.deepEqual(await page.eval('seen'), [], 'the page never got the keys');
  });

  test('arrows stay with the page until the pointer is on the popup, then move the selection', async () => {
    await page.key('ArrowDown');
    assert.deepEqual(await page.eval('seen'), ['ArrowDown']);
    const at = await page.inner("(() => { const r = hotaruHooks.host.shadow.querySelector('.head').getBoundingClientRect(); return { x: r.x + 20, y: r.y + 10 }; })()");
    await page.move(at.x, at.y);
    await sleep(100);
    await page.key('ArrowDown');
    assert.match((await rows())[1], /\bactive\b/);
    assert.equal((await page.eval('seen')).length, 1);
  });
});
