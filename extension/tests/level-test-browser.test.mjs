/**
 * The word test in the settings page of a real browser:
 *   HOTARU_BROWSER=1 node --test tests/level-test-browser.test.mjs
 * HOTARU_SHOTS=folder saves pictures.
 */
import test, { after, before, describe } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { CHROMIUM, launch, mockAnki } from './pages/harness.mjs';

const skip = process.env.HOTARU_BROWSER !== '1' ? 'set HOTARU_BROWSER=1' : !existsSync(CHROMIUM) ? 'Chromium not found' : false;
const shots = process.env.HOTARU_SHOTS;
if (shots) mkdirSync(shots, { recursive: true });

describe('word test in Chromium', { skip }, () => {
  let b;
  let own;
  const shot = (name) => (shots ? own.shot(join(shots, `${name}.png`)) : null);
  const key = (k) => own.eval(`dispatchEvent(new KeyboardEvent('keydown', { key: ${JSON.stringify(k)}, cancelable: true })), 1`);
  const term = () => own.eval(`document.querySelector('.wt .term')?.textContent ?? ''`);
  const press = (text) => own.eval(`[...document.querySelectorAll('.wt button')].find((x) => x.textContent.includes(${JSON.stringify(text)})).click()`);
  before(async () => {
    b = await launch({ anki: mockAnki(), scale: 2 });
    own = await b.open('chrome-extension://nkjhgmmomhohlbeipbfgklblfbkigong/src/ui/settings.html#words');
    await own.until(`document.querySelector('.wt .btn.main')`);
    await own.front();
  });
  after(async () => {
    const errors = b.errors.filter((e) => !/net::ERR/.test(e));
    await b.close();
    assert.deepEqual(errors, []);
  });

  test('start, answer with the keys, go back', async (t) => {
    await shot('1-start');
    const from = Date.now();
    await press('Start the test');
    await own.until(`document.querySelector('.wt .term')`, { ms: 15000 });
    t.diagnostic(`first word after ${Date.now() - from} ms`);
    const first = await term();
    await shot('2-question');
    await key(' ');
    assert.ok(await own.eval(`document.querySelector('.wt .meaning').textContent.length`));
    await shot('3-meaning');
    await key('ArrowRight');
    assert.notEqual(await term(), first);
    await key('Backspace');
    assert.equal(await term(), first);
  });

  test('result, slider, mark, undo', async (t) => {
    // Knows everything in the first 7 bands, then every other word.
    for (let i = 0; i < 60 && await term(); i++) await key(i < 35 || i % 2 ? 'ArrowRight' : 'ArrowLeft');
    const from = Date.now();
    await own.until(`document.querySelector('.wt input[type=range]')`, { ms: 15000 });
    t.diagnostic(`result after ${Date.now() - from} ms: ${await own.eval(`document.querySelector('.wt').innerText`)}`);
    await shot('4-result');
    const label = () => own.eval(`document.querySelector('.wt .btn.main').textContent`);
    const before = await label();
    await own.eval(`(() => { const s = document.querySelector('.wt input[type=range]'); s.value = 4; s.dispatchEvent(new Event('input')); })()`);
    const after = await label();
    assert.notEqual(after, before);
    const count = Number(/[\d,]+/.exec(after)[0].replace(',', ''));
    const at = Date.now();
    await own.eval(`document.querySelector('.wt .btn.main').click()`);
    await own.until(`/now known/.test(document.querySelector('.wt .msg')?.textContent)`, { ms: 15000 });
    t.diagnostic(`marked in ${Date.now() - at} ms`);
    assert.equal(Number(/[\d,]+/.exec(await own.eval(`document.querySelector('.wt .msg').textContent`))[0].replace(',', '')), count);
    await own.until(`/up to rank 1,000/.test(document.body.textContent)`);
    await own.until(`/Take it again/.test(document.querySelector('.wt').textContent)`);
    await shot('5-done');
    await press('Undo');
    await own.until(`/Taken back/.test(document.querySelector('.wt .msg').textContent)`);
    assert.deepEqual(await own.eval(`chrome.runtime.sendMessage({ type: 'word.assumedBatches' }).then((r) => r.result)`), []);
  });

  test('stopping at once asks for nothing', async () => {
    await press('Start the test');
    await own.until(`document.querySelector('.wt .term')`, { ms: 15000 });
    await key('ArrowRight');
    await press('Stop here');
    await own.until(`document.querySelector('.wt input[type=range]')`, { ms: 15000 });
    assert.equal(await own.eval(`document.querySelector('.wt .btn.main').textContent`), 'Mark 1 word known');
    await press('Not now');
    assert.ok(await own.eval(`/Start the test/.test(document.querySelector('.wt').textContent)`));
  });
});
